import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { ensureDevSeed } from '../src/devSeed.js';
import { loadConfig } from '../src/infrastructure/config.js';
import { applyMigrations, createPglitePool } from '../src/infrastructure/db.js';
import { createLocalStorage } from '../src/infrastructure/storage.js';
import { createLocalIdentity } from '../src/infrastructure/supabase.js';

const PDF_BYTES = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');
const PDF_BYTES_2 = Buffer.from('%PDF-1.4\n% Updated\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');
const PNG_BYTES = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);

async function login(app, email, password) {
  const agent = request.agent(app);
  await agent.post('/api/v1/auth/login').send({ email, password }).expect(200);
  return agent;
}

async function setupFinalSubScenario() {
  const storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'projexa-finalsub-'));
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
  const s4 = await login(app, 'student4@projexa.local', 'StudentDev!2026#Change');

  const dir = (await m1.get('/api/v1/mentor/directory').expect(200)).body.data;
  const sessionId = dir.sessions[0].id;
  const idOf = (email) => dir.items.find((i) => i.email === email).id;
  const s1Id = idOf('student1@projexa.local');
  const s2Id = idOf('student2@projexa.local');
  const s3Id = idOf('student3@projexa.local');
  const s4Id = idOf('student4@projexa.local');

  // Team Alpha (s1 leader, s2 regular member) under mentor1
  const teamId = (
    await m1
      .post('/api/v1/mentor/teams')
      .send({ sessionId, name: 'Final Alpha', studentIds: [s1Id, s2Id] })
      .expect(201)
  ).body.data.id;
  for (const ag of [s1, s2]) {
    const t = await ag.get('/api/v1/student/team').expect(200);
    const invId = t.body.data.invitations.find((i) => i.state === 'pending').id;
    await ag
      .post(`/api/v1/student/invitations/${invId}/respond`)
      .send({ decision: 'accepted', leadershipWillingness: 'yes', preferredResponsibilities: ['Backend Development'] })
      .expect(200);
  }
  await m1.post(`/api/v1/mentor/teams/${teamId}/leader`).send({ studentId: s1Id }).expect(200);
  await m1.post(`/api/v1/mentor/teams/${teamId}/finalize`).expect(200);

  const projId = (
    await s1
      .put('/api/v1/student/project/draft')
      .send({
        proposal: {
          title: 'Final Submission Test Project',
          domain: 'Software Engineering',
          abstract: 'Testing complete final submission workflow and post-approval editing.',
          problem: 'Need reliable final project submission.',
          objectives: 'Support any-member submission and mentor review.',
          solution: 'PostgreSQL immutable snapshots and private storage.',
          technology: 'React, TypeScript, Node.js, PostgreSQL',
          scope: 'Phase 03.10',
          outcomes: 'Verified final submission ecosystem.',
        },
      })
      .expect(200)
  ).body.data.id;
  const verId = (await s1.post(`/api/v1/student/project/${projId}/submit`).send({ revision: 1 }).expect(200)).body.data.versionId;
  await m1.post(`/api/v1/mentor/projects/${projId}/review`).send({ versionId: verId, decision: 'approved', feedback: 'Approved' }).expect(200);

  // Create one unfinished official task (so progress is 0%, NOT 100%)
  const tProp = (
    await s2.post(`/api/v1/tasks/${projId}/actions`).send({ action: 'create', body: { title: 'Open Task', description: 'Still in progress', owners: [s1Id, s2Id] } }).expect(200)
  ).body.data.id;
  await s2.post(`/api/v1/tasks/${projId}/actions`).send({ action: 'submit', id: tProp, revision: 1 }).expect(200);
  const tWs = (await m1.get(`/api/v1/tasks/${projId}`).expect(200)).body.data;
  const tVerId = tWs.versions.find((v) => v.proposal_id === tProp).id;
  await m1.post(`/api/v1/tasks/${projId}/actions`).send({ action: 'review', id: tProp, revision: 2, versionId: tVerId, decision: 'approve', points: 50 }).expect(200);

  return {
    pool,
    storageDir,
    app,
    admin,
    m1,
    m2,
    s1,
    s2,
    s3,
    s4,
    s1Id,
    s2Id,
    s3Id,
    s4Id,
    teamId,
    projId,
    async cleanup() {
      await fs.rm(storageDir, { recursive: true, force: true }).catch(() => {});
      await pool.end().catch(() => {});
    },
  };
}

test('Final Submission: eligibility, 3 defaults, custom requirements, document security, and cross-team isolation', async () => {
  const ctx = await setupFinalSubScenario();
  try {
    // Unassigned s3 & s4 cannot access Team Alpha final submission (403); unrelated mentor m2 gets 403
    await ctx.s3.get(`/api/v1/final-submissions/${ctx.projId}`).expect(403);
    await ctx.m2.get(`/api/v1/final-submissions/${ctx.projId}`).expect(403);

    // Idempotent initialization of 3 default requirements
    let ws = (await ctx.s2.get(`/api/v1/final-submissions/${ctx.projId}`).expect(200)).body.data;
    assert.equal(ws.requirements.length, 3);
    ws = (await ctx.s1.get(`/api/v1/final-submissions/${ctx.projId}`).expect(200)).body.data;
    assert.equal(ws.requirements.length, 3);

    const reportReq = ws.requirements.find((r) => r.reqKey === 'final_report');
    const presReq = ws.requirements.find((r) => r.reqKey === 'final_presentation');

    // Default requirements cannot be edited/retired by mentor or student
    await ctx.m1.patch(`/api/v1/final-submissions/${ctx.projId}/requirements/${reportReq.id}`).send({ retire: true }).expect(403);
    await ctx.s1.post(`/api/v1/final-submissions/${ctx.projId}/requirements`).send({ name: 'Unauthorized' }).expect(403);
    await ctx.admin.post(`/api/v1/final-submissions/${ctx.projId}/requirements`).send({ name: 'Unauthorized' }).expect(403);

    // Submitting without mandatory items fails (400)
    await ctx.s2.post(`/api/v1/final-submissions/${ctx.projId}/submit`).send({ revision: ws.draft.revision }).expect(400);

    // Invalid file formats & invalid URLs rejected
    await ctx.s2
      .put(`/api/v1/final-submissions/${ctx.projId}/files`)
      .set('Content-Type', 'application/octet-stream')
      .set('X-Document-Name', 'malware.exe')
      .set('X-Requirement-Id', reportReq.id)
      .send(Buffer.from('MZ'))
      .expect(400);

    await ctx.s2
      .put(`/api/v1/final-submissions/${ctx.projId}/draft`)
      .send({ revision: ws.draft.revision, summary: 'Summary', repositoryUrl: 'http://insecure.example.com/repo', demoUrl: '', videoUrl: '' })
      .expect(400);

    // Upload valid report PDF, presentation PDF, and HTTPS repo link (even though progress is 0%!)
    ws = (
      await ctx.s2
        .put(`/api/v1/final-submissions/${ctx.projId}/files`)
        .set('Content-Type', 'application/octet-stream')
        .set('X-Document-Name', 'final-report.pdf')
        .set('X-Requirement-Id', reportReq.id)
        .send(PDF_BYTES)
        .expect(201)
    ).body.data;
    const reportFileId = ws.draft.files[0].id;

    ws = (
      await ctx.s1
        .put(`/api/v1/final-submissions/${ctx.projId}/files`)
        .set('Content-Type', 'application/octet-stream')
        .set('X-Document-Name', 'slides.pdf')
        .set('X-Requirement-Id', presReq.id)
        .send(PDF_BYTES)
        .expect(201)
    ).body.data;

    // Stale draft revision rejected with 409
    await ctx.s2
      .put(`/api/v1/final-submissions/${ctx.projId}/draft`)
      .send({ revision: 1, summary: 'Stale', repositoryUrl: 'https://gitlab.com/team/projexa', demoUrl: '', videoUrl: '' })
      .expect(409);

    ws = (
      await ctx.s2
        .put(`/api/v1/final-submissions/${ctx.projId}/draft`)
        .send({ revision: ws.draft.revision, summary: 'Final summary v1', repositoryUrl: 'https://gitlab.com/team/projexa', demoUrl: '', videoUrl: '' })
        .expect(200)
    ).body.data;

    // Mentor adds custom required Testing Report & optional Architecture Diagram
    ws = (
      await ctx.m1
        .post(`/api/v1/final-submissions/${ctx.projId}/requirements`)
        .send({ name: 'Testing Report', instructions: 'Include test summary.', isRequired: true })
        .expect(201)
    ).body.data;
    const testReq = ws.requirements.find((r) => r.name === 'Testing Report');

    ws = (
      await ctx.m1
        .post(`/api/v1/final-submissions/${ctx.projId}/requirements`)
        .send({ name: 'Architecture Diagram', isRequired: false })
        .expect(201)
    ).body.data;

    // Missing custom required Testing Report blocks submission; missing optional Architecture Diagram does NOT
    await ctx.s2.post(`/api/v1/final-submissions/${ctx.projId}/submit`).send({ revision: ws.draft.revision }).expect(400);

    ws = (
      await ctx.s2
        .put(`/api/v1/final-submissions/${ctx.projId}/files`)
        .set('Content-Type', 'application/octet-stream')
        .set('X-Document-Name', 'testing-report.pdf')
        .set('X-Requirement-Id', testReq.id)
        .send(PDF_BYTES)
        .expect(201)
    ).body.data;

    // Regular member s2 submits despite 0% progress, 0 attendance, 0 verified evidence!
    ws = (await ctx.s2.post(`/api/v1/final-submissions/${ctx.projId}/submit`).send({ revision: ws.draft.revision }).expect(200)).body.data;
    assert.equal(ws.submission.state, 'submitted');
    assert.equal(ws.versions.length, 1);
    assert.equal(ws.versions[0].submittedBy, ctx.s2Id);

    // Concurrent/duplicate submission blocked while pending (409)
    await ctx.s1.post(`/api/v1/final-submissions/${ctx.projId}/submit`).send({ revision: ws.draft.revision }).expect(409);

    // File authorization: s3 & m2 get 403; m1 & admin get 200
    await ctx.s3.get(`/api/v1/final-submissions/${ctx.projId}/files/${reportFileId}`).expect(403);
    await ctx.m2.get(`/api/v1/final-submissions/${ctx.projId}/files/${reportFileId}`).expect(403);
    await ctx.m1.get(`/api/v1/final-submissions/${ctx.projId}/files/${reportFileId}`).expect(200);
    await ctx.admin.get(`/api/v1/final-submissions/${ctx.projId}/files/${reportFileId}`).expect(200);

    // Replacing draft report file preserves historical v1 file!
    ws = (
      await ctx.s1
        .put(`/api/v1/final-submissions/${ctx.projId}/files`)
        .set('Content-Type', 'application/octet-stream')
        .set('X-Document-Name', 'final-report-v2.pdf')
        .set('X-Requirement-Id', reportReq.id)
        .send(PDF_BYTES_2)
        .expect(201)
    ).body.data;
    assert.equal(ws.versions[0].files.some((f) => f.id === reportFileId), true);
    await ctx.m1.get(`/api/v1/final-submissions/${ctx.projId}/files/${reportFileId}`).expect(200);
  } finally {
    await ctx.cleanup();
  }
});

test('Final Submission: mentor review, corrections, post-approval editing, progress isolation, dashboards, and membership revocation', async () => {
  const ctx = await setupFinalSubScenario();
  try {
    let ws = (await ctx.s1.get(`/api/v1/final-submissions/${ctx.projId}`).expect(200)).body.data;
    const reportReq = ws.requirements.find((r) => r.reqKey === 'final_report');
    const presReq = ws.requirements.find((r) => r.reqKey === 'final_presentation');

    ws = (
      await ctx.s1
        .put(`/api/v1/final-submissions/${ctx.projId}/files`)
        .set('Content-Type', 'application/octet-stream')
        .set('X-Document-Name', 'report.pdf')
        .set('X-Requirement-Id', reportReq.id)
        .send(PDF_BYTES)
        .expect(201)
    ).body.data;
    ws = (
      await ctx.s1
        .put(`/api/v1/final-submissions/${ctx.projId}/files`)
        .set('Content-Type', 'application/octet-stream')
        .set('X-Document-Name', 'deck.pdf')
        .set('X-Requirement-Id', presReq.id)
        .send(PDF_BYTES)
        .expect(201)
    ).body.data;
    ws = (
      await ctx.s1
        .put(`/api/v1/final-submissions/${ctx.projId}/draft`)
        .send({ revision: ws.draft.revision, summary: 'Initial summary', repositoryUrl: 'https://github.com/team/repo', demoUrl: '', videoUrl: '' })
        .expect(200)
    ).body.data;

    // Submit v1
    ws = (await ctx.s1.post(`/api/v1/final-submissions/${ctx.projId}/submit`).send({ revision: ws.draft.revision }).expect(200)).body.data;
    const v1Id = ws.versions[0].id;

    // Student, admin, unrelated mentor cannot review
    await ctx.s1.post(`/api/v1/final-submissions/${ctx.projId}/review`).send({ versionId: v1Id, decision: 'approved' }).expect(403);
    await ctx.admin.post(`/api/v1/final-submissions/${ctx.projId}/review`).send({ versionId: v1Id, decision: 'approved' }).expect(403);
    await ctx.m2.post(`/api/v1/final-submissions/${ctx.projId}/review`).send({ versionId: v1Id, decision: 'approved' }).expect(403);

    // Mentor requests corrections (feedback required)
    await ctx.m1.post(`/api/v1/final-submissions/${ctx.projId}/review`).send({ versionId: v1Id, decision: 'corrections', feedback: '' }).expect(400);
    ws = (await ctx.m1.post(`/api/v1/final-submissions/${ctx.projId}/review`).send({ versionId: v1Id, decision: 'corrections', feedback: 'Add architecture diagram.' }).expect(200)).body.data;
    assert.equal(ws.submission.state, 'corrections');

    // Duplicate review rejected (409)
    await ctx.m1.post(`/api/v1/final-submissions/${ctx.projId}/review`).send({ versionId: v1Id, decision: 'approved' }).expect(409);

    // Unchanged resubmission rejected (409)
    await ctx.s2.post(`/api/v1/final-submissions/${ctx.projId}/submit`).send({ revision: ws.draft.revision }).expect(409);

    // Regular member s2 attaches supporting PNG and resubmits v2
    ws = (
      await ctx.s2
        .put(`/api/v1/final-submissions/${ctx.projId}/files`)
        .set('Content-Type', 'application/octet-stream')
        .set('X-Document-Name', 'arch.png')
        .send(PNG_BYTES)
        .expect(201)
    ).body.data;
    ws = (await ctx.s2.post(`/api/v1/final-submissions/${ctx.projId}/submit`).send({ revision: ws.draft.revision }).expect(200)).body.data;
    assert.equal(ws.versions.length, 2);
    const v2Id = ws.versions[0].id;

    // Progress BEFORE approval
    const progBefore = (await ctx.s1.get('/api/v1/progress').expect(200)).body.data;

    // Mentor approves v2
    ws = (await ctx.m1.post(`/api/v1/final-submissions/${ctx.projId}/review`).send({ versionId: v2Id, decision: 'approved', feedback: 'Well done.' }).expect(200)).body.data;
    assert.equal(ws.submission.state, 'approved');
    assert.equal(ws.submission.approvedVersionId, v2Id);

    // Progress AFTER approval is unchanged (no evidence credit, no 100%, no task certification)
    const progAfter = (await ctx.s1.get('/api/v1/progress').expect(200)).body.data;
    assert.equal(progAfter.individual.overallPercent, progBefore.individual.overallPercent);
    assert.equal(progAfter.individual.components.evidence.earned, progBefore.individual.components.evidence.earned);

    // Post-approval: project activities remain unlocked (students can still propose tasks!)
    await ctx.s2.post(`/api/v1/tasks/${ctx.projId}/actions`).send({ action: 'create', body: { title: 'Post-approval polish', description: 'Docs cleanup', owners: [ctx.s2Id] } }).expect(200);

    // Post-approval: students can edit draft & submit v3; v2 stays approved while v3 is pending or in corrections
    ws = (
      await ctx.s1
        .put(`/api/v1/final-submissions/${ctx.projId}/draft`)
        .send({ revision: ws.draft.revision, summary: 'Improved v3 summary', repositoryUrl: 'https://github.com/team/repo', demoUrl: 'https://demo.example.com', videoUrl: '' })
        .expect(200)
    ).body.data;
    ws = (await ctx.s1.post(`/api/v1/final-submissions/${ctx.projId}/submit`).send({ revision: ws.draft.revision }).expect(200)).body.data;
    assert.equal(ws.submission.approvedVersionId, v2Id);
    assert.equal(ws.submission.approvedVersionNumber, 2);

    // Dashboards & Admin monitoring reflect actual state
    const sDash = (await ctx.s1.get('/api/v1/student/dashboard').expect(200)).body.data;
    assert.equal(sDash.finalSubmission.available, true);
    assert.equal(sDash.finalSubmission.approvedVersionNumber, 2);

    const mDash = (await ctx.m1.get('/api/v1/mentor/dashboard').expect(200)).body.data;
    assert.equal(mDash.finalSubmissionsPending, 1);

    const adminMon = (await ctx.admin.get('/api/v1/admin/final-submissions').expect(200)).body.data;
    assert.equal(adminMon.items.length, 1);
    assert.equal(adminMon.items[0].versionCount, 3);

    // Notifications & audit recorded
    const notifs = (await ctx.s2.get('/api/v1/notifications').expect(200)).body.data.items;
    assert.ok(notifs.some((n) => n.category === 'final_submission'));
    const audit = (await ctx.admin.get('/api/v1/admin/audit/history').expect(200)).body.data.items;
    assert.ok(audit.some((a) => a.action === 'FINAL_SUBMISSION_APPROVED'));

    // Removing s2 revokes final submission access immediately while preserving s2 as v2 submitter
    await ctx.m1.post(`/api/v1/mentor/teams/${ctx.teamId}/members/${ctx.s2Id}/remove`).send({ reason: 'Team change' }).expect(200);
    await ctx.s2.get(`/api/v1/final-submissions/${ctx.projId}`).expect(403);
    ws = (await ctx.s1.get(`/api/v1/final-submissions/${ctx.projId}`).expect(200)).body.data;
    assert.equal(ws.versions.find((v) => v.id === v2Id).submittedBy, ctx.s2Id);
  } finally {
    await ctx.cleanup();
  }
});
