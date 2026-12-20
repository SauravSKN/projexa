import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';
import ExcelJS from 'exceljs';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { ensureDevSeed } from '../src/devSeed.js';
import { createAccountRepository } from '../src/modules/accounts/accountRepository.js';
import { createAccountService } from '../src/modules/accounts/accountService.js';
import { loadConfig } from '../src/infrastructure/config.js';
import { applyMigrations, createPglitePool } from '../src/infrastructure/db.js';
import { createLocalStorage } from '../src/infrastructure/storage.js';
import { createLocalIdentity } from '../src/infrastructure/supabase.js';

function binaryParser(res, cb) {
  const chunks = [];
  res.on('data', (c) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
}

function extractPdfStrings(pdfBuffer) {
  const raw = pdfBuffer.toString('latin1');
  const chunks = [];
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match;
  while ((match = streamRegex.exec(raw)) !== null) {
    let text = '';
    try {
      const buf = Buffer.from(match[1], 'latin1');
      text = zlib.inflateSync(buf).toString('latin1');
    } catch {
      text = match[1];
    }
    const mergedHex = text.replace(/>\s*-?\d+(?:\.\d+)?\s*</g, '');
    const decodedHex = mergedHex
      .replace(/<([0-9a-fA-F]{2,})>/g, (_, hex) => Buffer.from(hex, 'hex').toString('latin1'))
      .replace(/\)\s*-?\d+(?:\.\d+)?\s*\(/g, '');
    chunks.push(decodedHex);
  }
  return chunks.join('\n');
}

async function login(app, email, password) {
  const agent = request.agent(app);
  await agent.post('/api/v1/auth/login').send({ email, password }).expect(200);
  return agent;
}

async function setupPhase06() {
  const storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'projexa-phase06-'));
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
  const students = Object.fromEntries(dir.items.map((s) => [s.email, s]));
  const mentorsBody = (await admin.get('/api/v1/admin/users?role=mentor').expect(200)).body.data;
  const mentorsList = mentorsBody.items ?? mentorsBody.users ?? [];
  const mentor1 = mentorsList.find((m) => m.email === 'mentor1@projexa.local');
  const mentor2 = mentorsList.find((m) => m.email === 'mentor2@projexa.local');

  return { storageDir, pool, app, identity, admin, m1, m2, s1, s2, s3, sessionId, students, mentor1, mentor2 };
}

test('Phase 06: Password reset failure rollback, multi-session isolation, and archived session mutation denial', async () => {
  const ctx = await setupPhase06();
  try {
    const { pool, app, admin, m1, s1, s2, sessionId, students } = ctx;

    // 1. Password reset failure consistency (simulated identity provider failure)
    const targetId = students['student1@projexa.local'].id;
    const repo = createAccountRepository(pool);
    const failingIdentity = {
      ...ctx.identity,
      async setPassword() {
        throw new Error('Simulated identity provider outage');
      },
    };
    const failingService = createAccountService(repo, failingIdentity);
    const adminRow = (await pool.query(`select id, role, full_name as "fullName" from projexa.profiles where email = 'admin@projexa.local'`)).rows[0];

    await assert.rejects(() => failingService.adminResetPassword(adminRow, targetId), /Simulated identity provider outage/);
    const afterFailProfile = (await pool.query(`select must_change_password, temporary_until from projexa.profiles where id = $1`, [targetId])).rows[0];
    assert.equal(afterFailProfile.must_change_password, false, 'DB must roll back must_change_password when identity.setPassword fails');
    assert.equal(afterFailProfile.temporary_until, null);
    const failAudit = (await pool.query(`select count(*)::int as c from projexa.audit_events where target_id = $1 and action = 'ADMIN_PASSWORD_RESET'`, [targetId])).rows[0].c;
    assert.equal(failAudit, 0, 'Failed reset must not record ADMIN_PASSWORD_RESET audit event');

    // Existing s1 session must still work after failed reset
    await s1.get('/api/v1/me').expect(200);

    // 2. Create a second concurrent active session (2026-C) and verify session isolation
    await admin.post('/api/v1/admin/classifications/batches').send({ code: '2026-C', label: '2026-C' }).expect(201);
    const sess2Res = await admin.post('/api/v1/admin/academic-sessions').send({
      code: '2026-P6-C',
      label: '2026 Odd Phase 6',
      academicYear: '2026-27',
      eligibleDepartments: ['Computer Science'],
      eligibleBatches: ['2026-C'],
      eligibleSemesters: ['7'],
      startsOn: '2026-07-01',
      endsOn: '2026-12-20',
    }).expect(201);
    const session2Id = sess2Res.body.data.id;
    await admin.post(`/api/v1/admin/academic-sessions/${session2Id}/activate`).send({}).expect(200);

    // Form & finalize team in session 1
    const teamRes = await m1.post('/api/v1/mentor/teams').send({
      sessionId,
      name: 'P6 Archive Team',
      studentIds: [students['student1@projexa.local'].id, students['student2@projexa.local'].id],
    }).expect(201);
    const teamId = teamRes.body.data.id;

    const invs1 = (await s1.get('/api/v1/student/team').expect(200)).body.data.invitations;
    const invs2 = (await s2.get('/api/v1/student/team').expect(200)).body.data.invitations;
    await s1.post(`/api/v1/student/invitations/${invs1[0].id}/respond`).send({ decision: 'accepted', leadershipWillingness: 'yes', preferredResponsibilities: ['Backend Development'] }).expect(200);
    await s2.post(`/api/v1/student/invitations/${invs2[0].id}/respond`).send({ decision: 'accepted', leadershipWillingness: 'no', preferredResponsibilities: ['Testing and QA'] }).expect(200);
    await m1.post(`/api/v1/mentor/teams/${teamId}/leader`).send({ studentId: students['student1@projexa.local'].id }).expect(200);
    await m1.post(`/api/v1/mentor/teams/${teamId}/finalize`).send({}).expect(200);

    // Archive session 1 (has no pending proposals/reviews)
    await admin.post(`/api/v1/admin/academic-sessions/${sessionId}/archive`).send({ reason: 'End of term archival' }).expect(200);

    // Mutations on archived session 1 must be denied
    const archTeamRes = await m1.post(`/api/v1/mentor/teams/${teamId}/members/${students['student2@projexa.local'].id}/remove`).send({ reason: 'Blocked' });
    assert.ok([403, 409].includes(archTeamRes.status), `Expected archived session team mutation denial, got ${archTeamRes.status}`);

    const archProjRes = await s1.put('/api/v1/student/project/draft').send({ proposal: { title: 'Should Fail', domain: 'AI', abstract: 'Archived' } });
    assert.ok([403, 409].includes(archProjRes.status), `Expected archived session project mutation denial, got ${archProjRes.status}`);

    // Session 2 remains active and readable/mutable
    const sessBody = (await admin.get('/api/v1/admin/academic-sessions').expect(200)).body.data;
    const sessionsList = Array.isArray(sessBody) ? sessBody : (sessBody.sessions ?? sessBody.items ?? []);
    const s2Obj = sessionsList.find((x) => x.id === session2Id);
    assert.equal(s2Obj.state, 'active');

    // Archived session 1 remains readable to authorized users
    await m1.get(`/api/v1/mentor/teams/${teamId}/monitoring`).expect(200);
  } finally {
    await ctx.pool.end();
    await fs.rm(ctx.storageDir, { recursive: true, force: true });
  }
});

test('Phase 06: Event-driven progress history, immutable evidence attribution, and mentor reassignment', async () => {
  const ctx = await setupPhase06();
  try {
    const { pool, admin, m1, m2, s1, s2, sessionId, students, mentor1, mentor2 } = ctx;
    const s1Id = students['student1@projexa.local'].id;
    const s2Id = students['student2@projexa.local'].id;

    const teamId = (await m1.post('/api/v1/mentor/teams').send({
      sessionId,
      name: 'P6 Progress Team',
      studentIds: [s1Id, s2Id],
    }).expect(201)).body.data.id;

    const i1 = (await s1.get('/api/v1/student/team').expect(200)).body.data.invitations[0].id;
    const i2 = (await s2.get('/api/v1/student/team').expect(200)).body.data.invitations[0].id;
    await s1.post(`/api/v1/student/invitations/${i1}/respond`).send({ decision: 'accepted', leadershipWillingness: 'yes', preferredResponsibilities: ['Backend Development'] }).expect(200);
    await s2.post(`/api/v1/student/invitations/${i2}/respond`).send({ decision: 'accepted', leadershipWillingness: 'no', preferredResponsibilities: ['Testing and QA'] }).expect(200);
    await m1.post(`/api/v1/mentor/teams/${teamId}/leader`).send({ studentId: s1Id }).expect(200);
    await m1.post(`/api/v1/mentor/teams/${teamId}/finalize`).send({}).expect(200);

    // Approve project
    const draftProj = (await s1.put('/api/v1/student/project/draft').send({
      proposal: {
        title: 'P6 Integrated System',
        domain: 'Systems Engineering',
        abstract: 'Comprehensive integration verification project for Phase 06 covering end-to-end progress, evidence, and permissions.',
        problem: 'Verify end-to-end progress calculation, immutable evidence attribution, and event-driven history.',
        objectives: 'Maintain immutable verified evidence versions, event-driven snapshots, and clean role boundaries.',
        solution: 'Deterministic progress-v1 engine with post-commit snapshot generation.',
        technology: 'Node.js, PostgreSQL, React',
        scope: 'Full academic project lifecycle across student, mentor, and admin workspaces.',
        outcomes: 'Verified academic workflow with zero data corruption or authorization leaks.',
      },
    }).expect(200)).body.data;
    const projId = draftProj.id;
    const subProj = (await s1.post(`/api/v1/student/project/${projId}/submit`).send({ revision: draftProj.revision ?? 1 }).expect(200)).body.data;
    await m1.post(`/api/v1/mentor/projects/${projId}/review`).send({ versionId: subProj.versionId, decision: 'approved', feedback: 'Approved' }).expect(200);

    // Student proposes task -> Mentor approves with 100 pts (50/50 split)
    const propRes = await s1.post(`/api/v1/tasks/${projId}/actions`).send({
      action: 'create',
      body: { title: 'Core API Integration' },
    }).expect(200);
    await s1.post(`/api/v1/tasks/${projId}/actions`).send({
      action: 'submit',
      id: propRes.body.data.id,
      revision: 1,
      body: {
        title: 'Core API Integration',
        description: 'Build and verify API endpoints end-to-end.',
        owners: [{ id: s1Id, share: 50 }, { id: s2Id, share: 50 }],
      },
    }).expect(200);
    const wsM1 = (await m1.get(`/api/v1/tasks/${projId}`).expect(200)).body.data;
    const propVerId = wsM1.versions.find((v) => v.proposal_id === propRes.body.data.id).id;
    const revRes = await m1.post(`/api/v1/tasks/${projId}/actions`).send({
      action: 'review',
      id: propRes.body.data.id,
      versionId: propVerId,
      decision: 'approve',
      revision: 2,
      points: 100,
    });
    assert.equal(revRes.status, 200, `Task review failed (${revRes.status}): ${JSON.stringify(revRes.body)}`);
    const appTask = revRes.body.data;

    // Collaborative evidence with [s1Id, s2Id] -> verified by Mentor 1
    const evCreate = (await s1.post(`/api/v1/tasks/${appTask.id}/evidence`).send({
      kind: 'collaborative',
      category: 'Source Code',
      title: 'API PR Evidence',
      description: 'Implemented and tested API routes.',
      contributors: [s1Id, s2Id],
      links: ['https://github.com/example/projexa/pull/6'],
    }).expect(201)).body.data;
    const evSub = (await s1.post(`/api/v1/evidence/${evCreate.id}/submit`).send({ revision: evCreate.revision }).expect(200)).body.data;
    await m1.post(`/api/v1/evidence/${evCreate.id}/review`).send({
      decision: 'verified',
      revision: evSub.revision,
      versionId: evSub.versionId,
      feedback: 'Verified evidence',
    }).expect(200);

    // Move task through execution and certify completion
    await s1.post(`/api/v1/tasks/${projId}/actions`).send({ action: 'move', id: appTask.id, state: 'in_progress', revision: 1 }).expect(200);
    await s1.post(`/api/v1/tasks/${projId}/actions`).send({
      action: 'submitCompletion',
      id: appTask.id,
      revision: 2,
      summary: 'Ready for mentor completion certification',
      evidenceVersionIds: [evSub.versionId],
    }).expect(200);
    await m1.post(`/api/v1/tasks/${projId}/actions`).send({
      action: 'reviewCompletion',
      id: appTask.id,
      decision: 'certify',
      revision: 3,
      feedback: 'Certified',
    }).expect(200);

    // Verify event-driven progress_snapshots were recorded WITHOUT opening /progress or /dashboard!
    const snapCount = (await pool.query(
      `select count(*)::int as c from projexa.progress_snapshots where team_id = $1 and scope = 'team'`,
      [teamId],
    )).rows[0].c;
    assert.ok(snapCount >= 2, `Expected event-driven team snapshots (>=2) without dashboard request, got ${snapCount}`);

    // Mutate mutable evidence_items.contributors in DB to [s1Id] only -> progress-v1 must STILL credit s2Id from immutable evidence_versions.body->'contributors'!
    await pool.query(`update projexa.evidence_items set contributors = $2::jsonb where id = $1`, [evCreate.id, JSON.stringify([s1Id])]);
    const s2Prog = (await s2.get('/api/v1/progress').expect(200)).body.data.individual;
    assert.equal(s2Prog.components.evidence.earned, 50, 'Verified evidence credit must use immutable evidence_versions contributors, not mutable evidence_items.contributors');

    // Reassign mentor from Mentor 1 -> Mentor 2 via Admin
    await admin.post(`/api/v1/admin/teams/${teamId}/mentor`).send({
      mentorId: mentor2.id,
      reason: 'Sabbatical coverage reassignment',
    }).expect(200);

    // Mentor 1 loses access; Mentor 2 gains access; historical reviewer identity preserved
    await m1.get(`/api/v1/mentor/teams/${teamId}/monitoring`).expect(403);
    const m2Mon = (await m2.get(`/api/v1/mentor/teams/${teamId}/monitoring`).expect(200)).body.data;
    assert.equal(m2Mon.team.mentorId, mentor2.id);

    const revHist = (await pool.query(`select actor from projexa.task_decisions where version_id = $1`, [appTask.versionId])).rows[0];
    assert.equal(revHist.actor, mentor1.id, 'Historical reviewer identity must remain Mentor 1');
  } finally {
    await ctx.pool.end();
    await fs.rm(ctx.storageDir, { recursive: true, force: true });
  }
});

test('Phase 06: Parsed report content accuracy, unauthorized file access, and cross-role isolation', async () => {
  const ctx = await setupPhase06();
  try {
    const { admin, m1, m2, s1, s2, s3, sessionId, students } = ctx;
    const s1Id = students['student1@projexa.local'].id;
    const s2Id = students['student2@projexa.local'].id;

    const teamId = (await m1.post('/api/v1/mentor/teams').send({
      sessionId,
      name: 'P6 Report Team',
      studentIds: [s1Id, s2Id],
    }).expect(201)).body.data.id;
    const i1 = (await s1.get('/api/v1/student/team').expect(200)).body.data.invitations[0].id;
    const i2 = (await s2.get('/api/v1/student/team').expect(200)).body.data.invitations[0].id;
    await s1.post(`/api/v1/student/invitations/${i1}/respond`).send({ decision: 'accepted', leadershipWillingness: 'yes', preferredResponsibilities: ['Backend Development'] }).expect(200);
    await s2.post(`/api/v1/student/invitations/${i2}/respond`).send({ decision: 'accepted', leadershipWillingness: 'no', preferredResponsibilities: ['Testing and QA'] }).expect(200);
    await m1.post(`/api/v1/mentor/teams/${teamId}/leader`).send({ studentId: s1Id }).expect(200);
    await m1.post(`/api/v1/mentor/teams/${teamId}/finalize`).send({}).expect(200);

    // Create draft & upload a private proposal file, then verify cross-team student (s3) and unassigned mentor (m2) are blocked
    const draftRes = (await s1.put('/api/v1/student/project/draft').send({
      proposal: {
        title: 'P6 Report Accuracy Project',
        domain: 'Data Engineering',
        abstract: 'Testing actual parsed PDF and XLSX report contents against authoritative database records.',
        problem: 'Ensure report text matches database records and never exposes sensitive credentials.',
        objectives: 'Parse PDF streams and ExcelJS sheets to verify exact content accuracy.',
        solution: 'Automated content assertions on rendered PDF and Excel exports.',
        technology: 'Node.js, ExcelJS, PDFKit',
        scope: 'Institutional and mentor reports across teams and sessions.',
        outcomes: 'Verified PDF and XLSX exports with strict private file access.',
      },
    }).expect(200)).body.data;
    const projId = draftRes.id;
    const draftRev = draftRes.revision ?? 1;

    const pdfPayload = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');
    const upRes = await s1.post(`/api/v1/projects/${projId}/documents?filename=proposal.pdf&revision=${draftRev}`)
      .set('Content-Type', 'application/pdf')
      .send(pdfPayload)
      .expect(201);
    const docId = upRes.body.data.id;
    await s3.get(`/api/v1/projects/${projId}/documents/${docId}`).expect(403);
    await m2.get(`/api/v1/projects/${projId}/documents/${docId}`).expect(403);

    // Submit & approve project
    const subRepProj = (await s1.post(`/api/v1/student/project/${projId}/submit`).send({ revision: draftRev + 1 }).expect(200)).body.data;

    // Admin must NOT be able to approve a project (read-only academic authority)
    await admin.post(`/api/v1/mentor/projects/${projId}/review`).send({ versionId: subRepProj.versionId, decision: 'approved', feedback: 'Admin blocked' }).expect(403);
    await m1.post(`/api/v1/mentor/projects/${projId}/review`).send({ versionId: subRepProj.versionId, decision: 'approved', feedback: 'Approved' }).expect(200);

    // Download & parse Team XLSX and PDF reports
    const xlsxRes = await m1.get(`/api/v1/mentor/reports/team/${teamId}?format=xlsx`).buffer(true).parse(binaryParser).expect(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsxRes.body);
    const sheetText = wb.worksheets
      .map((ws) => ws.getSheetValues().flat().filter(Boolean).join(' '))
      .join('\n');
    assert.ok(sheetText.includes('P6 Report Team'), 'XLSX must contain actual team name');
    assert.ok(sheetText.includes('P6 Report Accuracy Project'), 'XLSX must contain approved project title');
    assert.ok(!sheetText.includes('AdminDev!2026#Change'), 'XLSX must never leak credentials');

    const pdfRes = await m1.get(`/api/v1/mentor/reports/team/${teamId}?format=pdf`).buffer(true).parse(binaryParser).expect(200);
    const pdfText = extractPdfStrings(pdfRes.body);
    assert.ok(pdfText.includes('P6 Report Team'), `PDF stream must contain actual team name; sample: ${pdfText.slice(0, 300)}`);
    assert.ok(pdfText.includes('P6 Report Accuracy Project'), `PDF stream must contain approved project title; sample: ${pdfText.slice(0, 300)}`);

    // Cross-mentor & student report denial
    await m2.get(`/api/v1/mentor/reports/team/${teamId}?format=pdf`).expect(403);
    await s1.get(`/api/v1/mentor/reports/team/${teamId}?format=pdf`).expect(403);

    // Admin institutional report XLSX content check
    const instXlsx = await admin.get('/api/v1/admin/reports/institutional?format=xlsx').buffer(true).parse(binaryParser).expect(200);
    const instWb = new ExcelJS.Workbook();
    await instWb.xlsx.load(instXlsx.body);
    const instText = instWb.worksheets
      .map((ws) => ws.getSheetValues().flat().filter(Boolean).join(' '))
      .join('\n');
    assert.ok(instText.includes('PROJEXA'), `Institutional XLSX must include PROJEXA; got: ${instText.slice(0, 200)}`);
    assert.ok(instText.includes('Active Finalized Teams'), `Institutional XLSX must include Active Finalized Teams; got: ${instText.slice(0, 200)}`);
  } finally {
    await ctx.pool.end();
    await fs.rm(ctx.storageDir, { recursive: true, force: true });
  }
});
