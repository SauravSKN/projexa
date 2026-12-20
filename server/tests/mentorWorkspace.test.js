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

const PNG_BYTES = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);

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

async function setupMentorScenario() {
  const storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'projexa-phase04-'));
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
  const s3 = await login(app, 'student3@projexa.local', 'StudentDev!2026#Change');

  const dir = (await m1.get('/api/v1/mentor/directory').expect(200)).body.data;
  const sessionId = dir.sessions[0].id;
  const idOf = (email) => dir.items.find((i) => i.email === email).id;
  const s1Id = idOf('student1@projexa.local');
  const s2Id = idOf('student2@projexa.local');
  const s3Id = idOf('student3@projexa.local');

  return { app, pool, storageDir, admin, m1, m2, s1, s2, s3, s1Id, s2Id, s3Id, sessionId };
}

test('Phase 04: Mentor profile management, authorization, optional photo, and assigned student visibility', async () => {
  const { app, pool, storageDir, m1, m2, s1, s3 } = await setupMentorScenario();
  try {
    const m1Prof = (await m1.get('/api/v1/mentor/profile').expect(200)).body.data;
    assert.equal(m1Prof.profile.role, 'mentor');

    // Reject official institutional field edits
    await m1.patch('/api/v1/mentor/profile').send({ fullName: 'Changed Name' }).expect(403);
    await m1.patch('/api/v1/mentor/profile').send({ email: 'hacker@projexa.local' }).expect(403);
    await m1.patch('/api/v1/mentor/profile').send({ role: 'admin' }).expect(403);

    // Reject unsafe URL
    await m1.patch('/api/v1/mentor/profile').send({ githubUrl: 'javascript:alert(1)' }).expect(400);

    // Update permitted professional fields
    const updated = (
      await m1
        .patch('/api/v1/mentor/profile')
        .send({
          designation: 'Associate Professor',
          qualifications: 'Ph.D. Computer Science',
          technicalExpertise: ['Distributed Systems', 'PostgreSQL', 'distributed systems'],
          specialization: 'Cloud & Systems Engineering',
          teachingExperience: '10 years teaching OS and DBMS',
          industryExperience: '4 years backend engineering',
          bio: 'Faculty advisor for distributed systems.',
          contactDetails: 'Room 402 · Mon 3-4 PM',
          githubUrl: 'https://github.com/mentor1',
          linkedinUrl: 'https://linkedin.com/in/mentor1',
        })
        .expect(200)
    ).body.data;

    assert.equal(updated.mentorProfile.designation, 'Associate Professor');
    assert.deepEqual(updated.mentorProfile.technicalExpertise, ['Distributed Systems', 'PostgreSQL']);

    // Optional photo upload, fetch, and removal
    const withPhoto = (
      await m1
        .put('/api/v1/mentor/profile/avatar')
        .set('Content-Type', 'image/png')
        .send(PNG_BYTES)
        .expect(200)
    ).body.data;
    assert.equal(withPhoto.mentorProfile.hasAvatar, true);
    await m1.get('/api/v1/mentor/profile/avatar').expect(200);

    // Student cannot edit mentor profile or access unassigned mentor
    await s1.patch('/api/v1/mentor/profile').send({ designation: 'Student' }).expect(403);
    await s1.get('/api/v1/student/team/mentor/profile').expect(404);

    // Form team for s1 and s2 under mentor1
    const dir = (await m1.get('/api/v1/mentor/directory').expect(200)).body.data;
    const sessionId = dir.sessions[0].id;
    const s1Id = dir.items.find((i) => i.email === 'student1@projexa.local').id;
    const s2Id = dir.items.find((i) => i.email === 'student2@projexa.local').id;
    const team = (await m1.post('/api/v1/mentor/teams').send({ sessionId, name: 'Mentor Prof Team', studentIds: [s1Id, s2Id] }).expect(201)).body.data;
    const s1Inv = (await s1.get('/api/v1/student/team').expect(200)).body.data.invitations[0];
    await s1.post(`/api/v1/student/invitations/${s1Inv.id}/respond`).send({ decision: 'accepted', leadershipWillingness: 'yes' }).expect(200);

    // Assigned student s1 can view mentor1 profile without private metadata; s3 (unassigned) cannot
    const publicProf = (await s1.get('/api/v1/student/team/mentor/profile').expect(200)).body.data;
    assert.equal(publicProf.designation, 'Associate Professor');
    assert.equal(publicProf.status, undefined);
    assert.equal(publicProf.mustChangePassword, undefined);

    const m2Id = (await m2.get('/api/v1/mentor/profile').expect(200)).body.data.profile.id;
    await s1.get(`/api/v1/mentors/${m2Id}/profile`).expect(403);
    await s3.get(`/api/v1/mentors/${updated.profile.id}/profile`).expect(403);
    await m2.get(`/api/v1/mentors/${updated.profile.id}/profile`).expect(403);

    // Remove photo cleanly
    const removed = (await m1.delete('/api/v1/mentor/profile/avatar').expect(200)).body.data;
    assert.equal(removed.mentorProfile.hasAvatar, false);
    await request(app).get('/api/v1/mentor/profile').expect(401);
  } finally {
    await pool.end();
    await fs.rm(storageDir, { recursive: true, force: true });
  }
});

test('Phase 04: Student directory eligibility reasons, search, and combined filters', async () => {
  const { pool, storageDir, m1, s1, s1Id, s2Id, sessionId } = await setupMentorScenario();
  try {
    // Give student1 an ineligible batch and student2 an ineligible department directly in DB for deterministic test
    await pool.query(`update projexa.student_academics set batch = '2099-Z' where profile_id = $1`, [s1Id]);
    await pool.query(`update projexa.student_academics set department = 'Mechanical Engineering' where profile_id = $1`, [s2Id]);

    const dir1 = (await m1.get('/api/v1/mentor/directory').expect(200)).body.data;
    const stu1 = dir1.items.find((i) => i.id === s1Id);
    const stu2 = dir1.items.find((i) => i.id === s2Id);
    assert.equal(stu1.availability, 'ineligible');
    assert.equal(stu1.ineligibilityReason, 'Batch not eligible for this session');
    assert.equal(stu2.availability, 'ineligible');
    assert.equal(stu2.ineligibilityReason, 'Department not eligible for this session');

    // Restore s1 & s2 to eligible and verify profile completion does not block eligibility
    await pool.query(`update projexa.student_academics set batch = '2026-A', department = 'Computer Science' where profile_id in ($1, $2)`, [s1Id, s2Id]);
    const dir2 = (await m1.get('/api/v1/mentor/directory?availability=available').expect(200)).body.data;
    const eligibleS1 = dir2.items.find((i) => i.id === s1Id);
    assert.equal(eligibleS1.eligibilityLabel, 'Eligible');
    assert.equal(eligibleS1.ineligibilityReason, null);

    // Pending invite & active team membership reasons
    const team = (await m1.post('/api/v1/mentor/teams').send({ sessionId, name: 'Eligibility Team', studentIds: [s1Id, s2Id] }).expect(201)).body.data;
    const dir3 = (await m1.get('/api/v1/mentor/directory').expect(200)).body.data;
    assert.equal(dir3.items.find((i) => i.id === s1Id).ineligibilityReason, 'Invitation pending');

    const s1Inv = (await s1.get('/api/v1/student/team').expect(200)).body.data.invitations[0];
    await s1.post(`/api/v1/student/invitations/${s1Inv.id}/respond`).send({ decision: 'accepted', leadershipWillingness: 'yes' }).expect(200);
    const dir4 = (await m1.get('/api/v1/mentor/directory').expect(200)).body.data;
    assert.equal(dir4.items.find((i) => i.id === s1Id).ineligibilityReason, 'Accepted a draft team invitation');

    // Combined search + filter
    const filtered = (await m1.get('/api/v1/mentor/directory?search=student1&availability=accepted_invite').expect(200)).body.data;
    assert.equal(filtered.items.length, 1);
    assert.equal(filtered.items[0].id, s1Id);
    assert.ok(team.id);
  } finally {
    await pool.end();
    await fs.rm(storageDir, { recursive: true, force: true });
  }
});

test('Phase 04: Dashboard review queue, detailed team monitoring, and valid PDF/XLSX report exports', async () => {
  const { app, pool, storageDir, admin, m1, m2, s1, s2, s1Id, s2Id, sessionId } = await setupMentorScenario();
  try {
    // Form and finalize team under m1
    const team = (await m1.post('/api/v1/mentor/teams').send({ sessionId, name: 'Report Alpha', studentIds: [s1Id, s2Id] }).expect(201)).body.data;
    for (const st of [s1, s2]) {
      const inv = (await st.get('/api/v1/student/team').expect(200)).body.data.invitations[0];
      await st.post(`/api/v1/student/invitations/${inv.id}/respond`).send({ decision: 'accepted', leadershipWillingness: 'yes' }).expect(200);
    }
    await m1.post(`/api/v1/mentor/teams/${team.id}/leader`).send({ studentId: s1Id }).expect(200);
    await m1.post(`/api/v1/mentor/teams/${team.id}/finalize`).expect(200);

    // Create & submit project proposal with formula-injection attempt in title
    const projId = (
      await s1
        .put('/api/v1/student/project/draft')
        .send({
          proposal: {
            title: '=SUM(1,2) Smart Grid Monitor',
            domain: 'Energy Systems',
            abstract: 'Real-time grid telemetry and anomaly alerting.',
            problem: 'Delayed feeder fault detection.',
            objectives: 'Reduce outage detection latency.',
            solution: 'Streaming sensor dashboard.',
            technology: 'Node.js, PostgreSQL, React',
            scope: 'Campus substation pilot',
            outcomes: 'Live monitoring portal',
          },
        })
        .expect(200)
    ).body.data.id;

    // Draft should NOT count as pending review on mentor dashboard
    const dashDraft = (await m1.get('/api/v1/mentor/dashboard').expect(200)).body.data;
    assert.equal(dashDraft.pendingProjectProposalReviews, 0);

    // Submit proposal -> pending count becomes 1
    await s1.post(`/api/v1/student/project/${projId}/submit`).send({ revision: 1 }).expect(200);
    const dashPending = (await m1.get('/api/v1/mentor/dashboard').expect(200)).body.data;
    assert.equal(dashPending.pendingProjectProposalReviews, 1);

    // Unassigned mentor m2 sees 0 pending
    const m2Dash = (await m2.get('/api/v1/mentor/dashboard').expect(200)).body.data;
    assert.equal(m2Dash.pendingProjectProposalReviews, 0);

    // Approve proposal -> pending count returns to 0
    const projList = (await m1.get('/api/v1/mentor/projects').expect(200)).body.data;
    const proj = projList.items.find((p) => p.teamId === team.id);
    await m1
      .post(`/api/v1/mentor/projects/${proj.id}/review`)
      .send({ versionId: proj.pendingVersion.id, decision: 'approved', feedback: 'Approved' })
      .expect(200);

    const dashApproved = (await m1.get('/api/v1/mentor/dashboard').expect(200)).body.data;
    assert.equal(dashApproved.pendingProjectProposalReviews, 0);

    // Detailed team monitoring for assigned mentor vs unauthorized mentor
    const mon = (await m1.get(`/api/v1/mentor/teams/${team.id}/monitoring`).expect(200)).body.data;
    assert.equal(mon.team.id, team.id);
    assert.equal(mon.members.length, 2);
    assert.equal(mon.summary.projectStatus, 'approved');
    await m2.get(`/api/v1/mentor/teams/${team.id}/monitoring`).expect(403);
    await s1.get(`/api/v1/mentor/teams/${team.id}/monitoring`).expect(403);

    // Authorization checks for report exports
    await m2.get(`/api/v1/mentor/reports/team/${team.id}?format=pdf`).expect(403);
    await s1.get(`/api/v1/mentor/reports/team/${team.id}?format=pdf`).expect(403);
    await admin.get(`/api/v1/mentor/reports/team/${team.id}?format=pdf`).expect(403);
    await request(app).get(`/api/v1/mentor/reports/team/${team.id}?format=pdf`).expect(401);

    // Generate all 4 report types in PDF and XLSX
    for (const url of [
      `/api/v1/mentor/reports/student/${team.id}/${s1Id}`,
      `/api/v1/mentor/reports/team/${team.id}`,
      `/api/v1/mentor/reports/attendance/${team.id}`,
      `/api/v1/mentor/reports/project/${team.id}`,
    ]) {
      const pdfRes = await m1.get(`${url}?format=pdf`).buffer(true).parse(binaryParser).expect(200);
      assert.equal(pdfRes.headers['content-type'], 'application/pdf');
      assert.ok(pdfRes.body.subarray(0, 5).toString('ascii') === '%PDF-', `Expected PDF header for ${url}`);

      const xlsxRes = await m1.get(`${url}?format=xlsx`).buffer(true).parse(binaryParser).expect(200);
      assert.ok(
        xlsxRes.headers['content-type'].includes('spreadsheetml.sheet'),
        `Expected XLSX content-type for ${url}`,
      );
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(xlsxRes.body);
      assert.ok(wb.worksheets.length >= 2, `Expected at least 2 sheets for ${url}`);

      // Verify N/A preserved and formula injection neutralized on Summary sheet
      const sumSheet = wb.getWorksheet('Summary');
      const allCellValues = [];
      sumSheet.eachRow((row) => {
        row.eachCell((cell) => allCellValues.push(String(cell.value ?? '')));
      });
      assert.ok(allCellValues.some((v) => v === 'N/A' || v.includes('N/A')));
      if (url.includes('/project/') || url.includes('/team/')) {
        assert.ok(
          allCellValues.some((v) => v.startsWith("'=SUM(1,2)")),
          `Expected formula-injection quote prefix in ${url}`,
        );
      }
    }
  } finally {
    await pool.end();
    await fs.rm(storageDir, { recursive: true, force: true });
  }
});
