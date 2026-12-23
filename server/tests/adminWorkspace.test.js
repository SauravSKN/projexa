import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import ExcelJS from 'exceljs';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { ensureDevSeed } from '../src/devSeed.js';
import { loadConfig } from '../src/infrastructure/config.js';
import { applyMigrations, createPglitePool } from '../src/infrastructure/db.js';
import { createLocalStorage } from '../src/infrastructure/storage.js';
import { createLocalIdentity } from '../src/infrastructure/supabase.js';

function binaryParser(res, cb) {
  const chunks = [];
  res.on('data', (c) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
}

async function login(app, email, password) {
  const agent = request.agent(app);
  await agent.post('/api/v1/auth/login').send({ email, password }).expect(200);
  return agent;
}

async function setupAdminScenario() {
  const storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'projexa-phase05-'));
  const pool = await createPglitePool(path.join(storageDir, 'pgdata'));
  await applyMigrations(pool);
  await ensureDevSeed(pool, path.join(storageDir, 'creds.json'));

  const storage = createLocalStorage(path.join(storageDir, 'files'));
  const config = loadConfig({ NODE_ENV: 'test', WEB_ORIGIN: 'http://localhost:5173' });
  const identity = createLocalIdentity(pool, { outboxFile: path.join(storageDir, 'outbox.json'), webOrigin: config.webOrigin });
  const app = createApp({ pool, identity, config, storage });

  const admin = await login(app, 'admin@projexa.local', 'AdminDev!2026#Change');
  const m1 = await login(app, 'mentor1@projexa.local', 'MentorDev!2026#Change');
  const m2 = await login(app, 'mentor2@projexa.local', 'MentorDev!2026#Change');
  const s1 = await login(app, 'student1@projexa.local', 'StudentDev!2026#Change');
  const s2 = await login(app, 'student2@projexa.local', 'StudentDev!2026#Change');

  const dir = (await m1.get('/api/v1/mentor/directory').expect(200)).body.data;
  const sessionId = dir.sessions[0].id;
  const idOf = (email) => dir.items.find((i) => i.email === email).id;
  const s1Id = idOf('student1@projexa.local');
  const s2Id = idOf('student2@projexa.local');

  return { app, pool, storageDir, admin, m1, m2, s1, s2, s1Id, s2Id, sessionId };
}

test('Phase 05: Institutional classifications, multiple active sessions, conflict detection, and eligibility preview', async () => {
  const { pool, storageDir, admin, m1, s1 } = await setupAdminScenario();
  try {
    // Non-admin cannot manage classifications or sessions
    await m1.post('/api/v1/admin/classifications/departments').send({ name: 'Physics' }).expect(403);
    await s1.post('/api/v1/admin/academic-sessions').send({ code: 'X', label: 'X', academicYear: '2026-27', eligibleDepartments: ['Computer Science'], eligibleBatches: ['2026-A'], eligibleSemesters: ['7'], startsOn: '2026-07-01', endsOn: '2026-12-31' }).expect(403);

    // Create department, batch, semester & reject duplicates
    const dept = (await admin.post('/api/v1/admin/classifications/departments').send({ code: 'EE', name: 'Electrical Engineering' }).expect(201)).body.data;
    await admin.post('/api/v1/admin/classifications/departments').send({ code: 'EE', name: 'Electrical Engineering' }).expect(409);

    const batch = (await admin.post('/api/v1/admin/classifications/batches').send({ code: '2027-E', label: '2027-E' }).expect(201)).body.data;
    const sem = (await admin.post('/api/v1/admin/classifications/semesters').send({ code: 'SEM_8', label: '8' }).expect(201)).body.data;
    assert.equal(batch.code, '2027-E');
    assert.equal(sem.label, '8');

    // Create non-overlapping session and activate it alongside existing active CS session (multiple active sessions)
    const eeSession = (
      await admin
        .post('/api/v1/admin/academic-sessions')
        .send({
          code: 'EE-2027-S8',
          label: 'EE 2027 Sem 8',
          academicYear: '2026-27',
          eligibleDepartments: ['Electrical Engineering'],
          eligibleBatches: ['2027-E'],
          eligibleSemesters: ['8'],
          startsOn: '2026-07-01',
          endsOn: '2026-12-31',
        })
        .expect(201)
    ).body.data;
    await admin.post(`/api/v1/admin/academic-sessions/${eeSession.id}/activate`).send({}).expect(200);

    // Conflicting active session covering overlapping CS + 2026-A + 7 must be rejected
    const conflictSession = (
      await admin
        .post('/api/v1/admin/academic-sessions')
        .send({
          code: 'CS-DUP-S7',
          label: 'CS Duplicate S7',
          academicYear: '2026-27',
          eligibleDepartments: ['Computer Science'],
          eligibleBatches: ['2026-A'],
          eligibleSemesters: ['7'],
          startsOn: '2026-07-01',
          endsOn: '2026-12-31',
        })
        .expect(201)
    ).body.data;
    await admin.post(`/api/v1/admin/academic-sessions/${conflictSession.id}/activate`).send({}).expect(409);

    // Cannot deactivate department while active session uses it
    await admin.patch(`/api/v1/admin/classifications/departments/${dept.id}`).send({ isActive: false }).expect(409);

    // Eligibility preview works
    const sessions = (await admin.get('/api/v1/admin/academic-sessions').expect(200)).body.data;
    const csSession = sessions.find((s) => s.department === 'Computer Science');
    const preview = (await admin.post(`/api/v1/admin/academic-sessions/${csSession.id}/eligibility-preview`).send({}).expect(200)).body.data;
    assert.ok(preview.totalMatching >= 1);
  } finally {
    await pool.end();
    await fs.rm(storageDir, { recursive: true, force: true });
  }
});

test('Phase 05: Account administration — bulk mentor CSV, password reset, official info edit, and last-admin guard', async () => {
  const { app, pool, storageDir, admin } = await setupAdminScenario();
  try {
    // Bulk mentor CSV preview + commit
    const csv = 'fullName,email,department\nDr. Bulk Mentor,bulk.mentor@projexa.local,Computer Science\n';
    const preview = (await admin.post('/api/v1/admin/mentor-import/preview').send({ csv }).expect(200)).body.data;
    assert.equal(preview.length, 1);
    assert.equal(preview[0].errors.length, 0);

    const commit = (await admin.post('/api/v1/admin/mentor-import/commit').send({ csv }).expect(200)).body.data;
    assert.equal(commit.created, 1);

    const mentorId = commit.results[0].user.id;
    await admin.patch(`/api/v1/admin/users/${mentorId}/official`).send({ fullName: 'Dr. Bulk Mentor Updated', department: 'Computer Science' }).expect(200);

    // Admin password reset revokes old password and issues new temporary password
    const reset = (await admin.post(`/api/v1/admin/users/${mentorId}/reset-password`).send({}).expect(200)).body.data;
    assert.ok(reset.temporaryPassword.length >= 12);
    await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'bulk.mentor@projexa.local', password: reset.temporaryPassword })
      .expect(200);

    // Last usable admin cannot be deactivated (self-deactivation blocked too)
    const adminList = (await admin.get('/api/v1/admin/users?role=admin').expect(200)).body.data;
    await admin.patch(`/api/v1/admin/users/${adminList.users[0].id}/status`).send({ status: 'disabled', reason: 'Test block' }).expect(400);
  } finally {
    await pool.end();
    await fs.rm(storageDir, { recursive: true, force: true });
  }
});

test('Phase 05: Admin-assisted team formation, mentor reassignment, workload, dashboard, 6 reports, audit & archival', async () => {
  const { app, pool, storageDir, admin, m1, m2, s1, s2, s1Id, s2Id, sessionId } = await setupAdminScenario();
  try {
    const m1Id = (await m1.get('/api/v1/mentor/profile').expect(200)).body.data.profile.id;
    const m2Id = (await m2.get('/api/v1/mentor/profile').expect(200)).body.data.profile.id;

    // Admin-assisted draft team formation (preserves student consent!)
    const team = (
      await admin
        .post('/api/v1/admin/teams')
        .send({ sessionId, mentorId: m1Id, name: 'Admin Formed Alpha', studentIds: [s1Id, s2Id] })
        .expect(201)
    ).body.data;

    // Students accept invitations voluntarily
    for (const st of [s1, s2]) {
      const inv = (await st.get('/api/v1/student/team').expect(200)).body.data.invitations[0];
      await st.post(`/api/v1/student/invitations/${inv.id}/respond`).send({ decision: 'accepted', leadershipWillingness: 'yes' }).expect(200);
    }
    await m1.post(`/api/v1/mentor/teams/${team.id}/leader`).send({ studentId: s1Id }).expect(200);
    await m1.post(`/api/v1/mentor/teams/${team.id}/finalize`).expect(200);

    // Mentor reassignment from m1 to m2
    await admin
      .post(`/api/v1/admin/teams/${team.id}/mentor`)
      .send({ mentorId: m2Id, reason: 'Faculty workload balancing' })
      .expect(200);

    const history = (await admin.get(`/api/v1/admin/teams/${team.id}/mentor-history`).expect(200)).body.data;
    assert.equal(history.length, 2);
    assert.equal(history[0].reason, 'Faculty workload balancing');

    // Old mentor m1 lost mutation access; new mentor m2 has access
    await m1.patch(`/api/v1/mentor/teams/${team.id}`).send({ name: 'Should Fail' }).expect(403);
    await m2.patch(`/api/v1/mentor/teams/${team.id}`).send({ name: 'Renamed By New Mentor' }).expect(200);

    // Mentor workload & Institutional Dashboard
    const workload = (await admin.get('/api/v1/admin/mentors/workload').expect(200)).body.data;
    const m2Workload = workload.find((w) => w.id === m2Id);
    assert.equal(m2Workload.assignedTeamsCount, 1);
    assert.equal(m2Workload.assignedStudentsCount, 2);

    const dash = (await admin.get(`/api/v1/admin/dashboard?sessionId=${sessionId}`).expect(200)).body.data;
    assert.equal(dash.academic.activeTeams, 1);

    // Submit a proposal under m2 so closure preview detects unresolved review blocker
    const projId = (
      await s1
        .put('/api/v1/student/project/draft')
        .send({
          proposal: {
            title: 'Phase 05 Archival Test Project',
            domain: 'Software Engineering',
            abstract: 'Testing complete session archival blockers, historical record preservation, and read-only enforcement.',
            problem: 'Academic sessions need safe archival without losing immutable historical versions.',
            objectives: 'Verify archival blocks unresolved reviews and prevents post-archival mutations.',
            solution: 'Server-side session state guard across all academic workflow services.',
            technology: 'Node.js, PostgreSQL, React, TypeScript',
            scope: 'Phase 05 Institutional Governance',
            outcomes: 'Verified archival and historical report access.',
          },
        })
        .expect(200)
    ).body.data.id;
    const verId = (await s1.post(`/api/v1/student/project/${projId}/submit`).send({ revision: 1 }).expect(200)).body.data.versionId;

    // Closure preview blocks archival while proposal review is pending
    const blockedClosure = (await admin.get(`/api/v1/admin/academic-sessions/${sessionId}/closure-preview`).expect(200)).body.data;
    assert.equal(blockedClosure.canArchive, false);
    await admin.post(`/api/v1/admin/academic-sessions/${sessionId}/archive`).send({ reason: 'Early archive' }).expect(409);

    // Mentor m2 approves proposal -> blockers cleared -> archival succeeds
    await m2.post(`/api/v1/mentor/projects/${projId}/review`).send({ versionId: verId, decision: 'approved', feedback: 'Approved' }).expect(200);
    const readyClosure = (await admin.get(`/api/v1/admin/academic-sessions/${sessionId}/closure-preview`).expect(200)).body.data;
    assert.equal(readyClosure.canArchive, true);

    // All 6 Admin report types in PDF and XLSX (plus audit export)
    for (const url of [
      `/api/v1/admin/reports/institutional?sessionId=${sessionId}`,
      `/api/v1/admin/reports/mentor-workload?sessionId=${sessionId}`,
      `/api/v1/admin/reports/student/${team.id}/${s1Id}`,
      `/api/v1/admin/reports/team/${team.id}`,
      `/api/v1/admin/reports/attendance/${team.id}`,
      `/api/v1/admin/reports/project/${team.id}`,
      `/api/v1/admin/audit/export?action=ADMIN_MENTOR_REASSIGNED`,
    ]) {
      const sep = url.includes('?') ? '&' : '?';
      const pdfRes = await admin.get(`${url}${sep}format=pdf`).buffer(true).parse(binaryParser);
      assert.equal(pdfRes.status, 200, `${url} PDF failed (${pdfRes.status}): ${pdfRes.body.toString('utf8')}`);
      assert.equal(pdfRes.body.subarray(0, 5).toString('ascii'), '%PDF-');

      const xlsxRes = await admin.get(`${url}${sep}format=xlsx`).buffer(true).parse(binaryParser);
      assert.equal(xlsxRes.status, 200, `${url} XLSX failed (${xlsxRes.status}): ${xlsxRes.body.toString('utf8')}`);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(xlsxRes.body);
      assert.ok(wb.worksheets.length >= 2);
    }

    // Non-admin denied Admin reports & audit
    await m2.get('/api/v1/admin/reports/institutional?format=pdf').expect(403);
    await s1.get('/api/v1/admin/audit/logs').expect(403);

    // Archive session atomically
    await admin.post(`/api/v1/admin/academic-sessions/${sessionId}/archive`).send({ reason: 'Cycle completed' }).expect(200);

    // Archived session blocks new academic mutations, while historical reads & reports still work
    await s1.post(`/api/v1/tasks/${projId}/actions`).send({ action: 'create', body: { title: 'Blocked Task', description: 'Should fail', owners: [s1Id] } }).expect(409);
    await m2.patch(`/api/v1/mentor/teams/${team.id}`).send({ name: 'Blocked Rename' }).expect(409);
    await admin.get(`/api/v1/admin/reports/project/${team.id}?format=pdf`).buffer(true).parse(binaryParser).expect(200);

    // Audit logs recorded archival and exports
    const auditLogs = (await admin.get('/api/v1/admin/audit/logs?action=ADMIN_SESSION_ARCHIVED').expect(200)).body.data;
    assert.equal(auditLogs.items.length, 1);
    await request(app).get('/api/v1/admin/dashboard').expect(401);
  } finally {
    await pool.end();
    await fs.rm(storageDir, { recursive: true, force: true });
  }
});

test('Academic eligibility consistency: Admin sessions, Mentor directory, team invitations, and duplicate batch labels', async () => {
  const { pool, storageDir, admin, m1: mentor } = await setupAdminScenario();
  try {

    // Prevent duplicate batch labels across distinct codes
    await admin.post('/api/v1/admin/classifications/batches').send({ code: '2026-27', label: '2026-C' }).expect(201);
    await admin.post('/api/v1/admin/classifications/batches').send({ code: '2026', label: '2026-C' }).expect(409);

    const dipSession = (await admin.post('/api/v1/admin/academic-sessions').send({
      code: 'DIP-TY-2026-27',
      label: 'Diploma Third Year 2026-27',
      academicYear: '2026-C',
      eligibleDepartments: ['Computer Science'],
      eligibleBatches: ['2026-27'],
      eligibleSemesters: ['6'],
      startsOn: '2026-07-01',
      endsOn: '2027-06-30',
      state: 'active',
    }).expect(201)).body.data;

    // Create 3 students with mismatched batch '2026-2027' (production mismatch case) + wrong sem/dept/inactive
    const mkStudent = async (email, fullName, enrollment, rollNumber, { dept = 'Computer Science', sem = '6', batch = '2026-2027', sessionId = dipSession.id } = {}) => {
      const res = (await admin.post('/api/v1/admin/users').send({
        email,
        fullName,
        role: 'student',
        enrollment,
        rollNumber,
        department: dept,
        semester: sem,
        batch,
        academicSessionId: sessionId,
      }).expect(201)).body.data;
      return res.user.id;
    };

    const s1 = await mkStudent('amith.elig@projexa.local', 'Amith Test', 'EN101', 'R101');
    const s2 = await mkStudent('rohit.elig@projexa.local', 'Rohit Test', 'EN102', 'R102');
    const s3 = await mkStudent('ronak.elig@projexa.local', 'Ronak Test', 'EN103', 'R103');
    const wrongSem = await mkStudent('sem5@projexa.local', 'Wrong Sem', 'EN104', 'R104', { sem: '5', batch: '2026-27' });
    const wrongDept = await mkStudent('mech@projexa.local', 'Wrong Dept', 'EN105', 'R105', { dept: 'Mechanical', batch: '2026-27' });
    const disabledStu = await mkStudent('off@projexa.local', 'Disabled Stu', 'EN106', 'R106', { batch: '2026-27' });
    await admin.patch(`/api/v1/admin/users/${disabledStu}/status`).send({ status: 'disabled', reason: 'Inactive test' }).expect(200);

    // Before batch correction: Admin session count and Mentor directory MUST agree (0 eligible)
    const sessionsBefore = (await admin.get('/api/v1/admin/academic-sessions').expect(200)).body.data;
    const dipBefore = sessionsBefore.find((x) => x.id === dipSession.id);
    assert.equal(dipBefore.eligibleStudents, 0);
    assert.equal(dipBefore.unassignedStudents, 0);

    const dirBefore = (await mentor.get(`/api/v1/mentor/directory?sessionId=${dipSession.id}`).expect(200)).body.data.items;
    const amithBefore = dirBefore.find((x) => x.id === s1);
    assert.equal(amithBefore.availability, 'ineligible');
    assert.equal(amithBefore.ineligibilityReason, 'Batch not eligible for this session');

    const team = (await mentor.post('/api/v1/mentor/teams').send({ sessionId: dipSession.id, name: 'DIP Team Alpha' }).expect(201)).body.data;
    await mentor.post(`/api/v1/mentor/teams/${team.id}/invitations`).send({ studentId: s1 }).expect(409);

    // Correct batch code to '2026-27' for Amith, Rohit, Ronak
    for (const [idx, sid] of [s1, s2, s3].entries()) {
      await admin.patch(`/api/v1/admin/users/${sid}/academics`).send({
        enrollment: `EN10${idx + 1}`,
        rollNumber: `R10${idx + 1}`,
        department: 'Computer Science',
        semester: '6',
        batch: '2026-27',
        academicSessionId: dipSession.id,
      }).expect(200);
    }

    // After correction: Admin and Mentor agree (3 eligible), invitations succeed, ineligible remain blocked
    const sessionsAfter = (await admin.get('/api/v1/admin/academic-sessions').expect(200)).body.data;
    const dipAfter = sessionsAfter.find((x) => x.id === dipSession.id);
    assert.equal(dipAfter.eligibleStudents, 3);
    assert.equal(dipAfter.unassignedStudents, 3);

    const dirAfter = (await mentor.get(`/api/v1/mentor/directory?sessionId=${dipSession.id}`).expect(200)).body.data.items;
    for (const sid of [s1, s2, s3]) {
      const item = dirAfter.find((x) => x.id === sid);
      assert.equal(item.availability, 'available');
      assert.equal(item.eligibilityLabel, 'Eligible');
    }
    assert.equal(dirAfter.find((x) => x.id === wrongSem).ineligibilityReason, 'Semester not eligible for this session');
    assert.equal(dirAfter.find((x) => x.id === wrongDept).ineligibilityReason, 'Department not eligible for this session');
    assert.equal(dirAfter.find((x) => x.id === disabledStu), undefined);

    for (const sid of [s1, s2, s3]) {
      await mentor.post(`/api/v1/mentor/teams/${team.id}/invitations`).send({ studentId: sid }).expect(201);
    }
    await mentor.post(`/api/v1/mentor/teams/${team.id}/invitations`).send({ studentId: wrongSem }).expect(409);
    await mentor.post(`/api/v1/mentor/teams/${team.id}/invitations`).send({ studentId: wrongDept }).expect(409);
    await mentor.post(`/api/v1/mentor/teams/${team.id}/invitations`).send({ studentId: disabledStu }).expect(409);
  } finally {
    await pool.end();
    await fs.rm(storageDir, { recursive: true, force: true });
  }
});
