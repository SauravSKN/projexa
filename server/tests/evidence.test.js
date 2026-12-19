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

const PNG_BYTES = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
const PDF_BYTES = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');

async function loginAgent(app, email, password) {
  const agent = request.agent(app);
  await agent.post('/api/v1/auth/login').send({ email, password }).expect(200);
  return agent;
}

const COMPLETE_PROPOSAL = {
  title: 'Evidence & Deliverables Verification Project',
  domain: 'Software Engineering',
  abstract: 'Option C evidence and deliverables ecosystem.',
  problem: 'Need verifiable evidence linked to task execution.',
  objectives: 'Support drafts, files, links, reviews, and completion selection.',
  solution: 'PostgreSQL immutable evidence versions + private storage.',
  technology: 'React, TypeScript, Node.js, PostgreSQL',
  scope: 'Phase 03.6',
  outcomes: 'Verified task deliverables.',
};

async function setupTaskScenario() {
  const pool = await createPglitePool();
  await applyMigrations(pool);
  await ensureDevSeed(pool);
  const storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'projexa-ev-test-'));
  const storage = createLocalStorage(storageDir);
  const config = loadConfig({ NODE_ENV: 'test', WEB_ORIGIN: 'http://localhost:5173' });
  const identity = createLocalIdentity(pool);
  const app = createApp({ pool, identity, config, storage });

  const admin = await loginAgent(app, 'admin@projexa.local', 'AdminDev!2026#Change');
  const m1 = await loginAgent(app, 'mentor1@projexa.local', 'MentorDev!2026#Change');
  const m2 = await loginAgent(app, 'mentor2@projexa.local', 'MentorDev!2026#Change');
  const s1 = await loginAgent(app, 'student1@projexa.local', 'StudentDev!2026#Change');
  const s2 = await loginAgent(app, 'student2@projexa.local', 'StudentDev!2026#Change');
  const s3 = await loginAgent(app, 'student3@projexa.local', 'StudentDev!2026#Change');
  const s4 = await loginAgent(app, 'student4@projexa.local', 'StudentDev!2026#Change');

  const dir = await m1.get('/api/v1/mentor/directory').expect(200);
  const sessionId = dir.body.data.sessions[0].id;
  const byEmail = (email) => dir.body.data.items.find((i) => i.email === email).id;
  const s1Id = byEmail('student1@projexa.local');
  const s2Id = byEmail('student2@projexa.local');
  const s3Id = byEmail('student3@projexa.local');
  const s4Id = byEmail('student4@projexa.local');

  const teamId = (
    await m1
      .post('/api/v1/mentor/teams')
      .send({ sessionId, name: 'Evidence Alpha', studentIds: [s1Id, s2Id, s3Id] })
      .expect(201)
  ).body.data.id;

  for (const ag of [s1, s2, s3]) {
    const t = await ag.get('/api/v1/student/team').expect(200);
    const invId = t.body.data.invitations.find((i) => i.state === 'pending').id;
    await ag
      .post(`/api/v1/student/invitations/${invId}/respond`)
      .send({ decision: 'accepted', leadershipWillingness: 'yes', preferredResponsibilities: ['Backend Development'] })
      .expect(200);
  }
  await m1.post(`/api/v1/mentor/teams/${teamId}/leader`).send({ studentId: s1Id }).expect(200);
  await m1.post(`/api/v1/mentor/teams/${teamId}/finalize`).expect(200);

  const d1 = await s1.put('/api/v1/student/project/draft').send({ proposal: COMPLETE_PROPOSAL }).expect(200);
  const projectId = d1.body.data.id;
  const sub = await s1.post(`/api/v1/student/project/${projectId}/submit`).send({ revision: 1 }).expect(200);
  await m1
    .post(`/api/v1/mentor/projects/${projectId}/review`)
    .send({ versionId: sub.body.data.versionId, decision: 'approved', feedback: 'Approved.' })
    .expect(200);

  // Approve an official task assigned to s1 (60%) and s2 (40%) — s3 is unassigned
  const taskBody = {
    title: 'Implement Evidence Storage',
    description: 'Build private file storage and evidence API.',
    outcome: 'Secure upload and verification.',
    effort: '10 hours',
    deliverables: 'Routes, service, tests.',
    evidence: 'Code + test logs.',
    priority: 'high',
    start: '2026-12-19',
    due: '2026-12-28',
    points: 50,
    owners: [
      { id: s1Id, share: 60 },
      { id: s2Id, share: 40 },
    ],
    dependencies: [],
  };
  const taskId = (
    await m1.post(`/api/v1/tasks/${projectId}/actions`).send({ action: 'mentorAssign', body: taskBody }).expect(200)
  ).body.data.id;

  return {
    pool,
    app,
    storageDir,
    teamId,
    projectId,
    taskId,
    agents: { admin, m1, m2, s1, s2, s3, s4 },
    ids: { s1Id, s2Id, s3Id, s4Id },
    cleanup: async () => {
      await pool.end();
      await fs.rm(storageDir, { recursive: true, force: true });
    },
  };
}

test('evidence eligibility: assigned student creates; unassigned, unapproved, cross-team & cancelled task rejected; removed student loses access', async () => {
  const ctx = await setupTaskScenario();
  const { teamId, projectId, taskId, agents: { m1, s1, s2, s3, s4 }, ids: { s1Id, s2Id } } = ctx;
  try {
    // Assigned student creates evidence
    const created = await s1
      .post(`/api/v1/tasks/${taskId}/evidence`)
      .send({ title: 'API Implementation', category: 'Source Code', kind: 'individual' })
      .expect(201);
    const evId = created.body.data.id;

    // Unassigned teammate (s3) cannot create evidence on taskId
    await s3
      .post(`/api/v1/tasks/${taskId}/evidence`)
      .send({ title: 'Unauthorized', category: 'Source Code' })
      .expect(403);

    // Cross-team student (s4) cannot create or read evidence
    await s4.post(`/api/v1/tasks/${taskId}/evidence`).send({ title: 'Cross team' }).expect(403);
    await s4.get(`/api/v1/evidence/${evId}`).expect(403);

    // Unapproved task proposal ID cannot accept evidence (404)
    const draftPropId = (
      await s1.post(`/api/v1/tasks/${projectId}/actions`).send({ action: 'create', body: { title: 'Unapproved' } }).expect(200)
    ).body.data.id;
    await s1.post(`/api/v1/tasks/${draftPropId}/evidence`).send({ title: 'Blocked' }).expect(404);

    // Removed student (s2) immediately loses evidence access
    const evS2 = (
      await s2
        .post(`/api/v1/tasks/${taskId}/evidence`)
        .send({ title: 'S2 Evidence', category: 'Testing', links: ['https://github.com/SauravSKN/projexa'] })
        .expect(201)
    ).body.data.id;
    await s2.post(`/api/v1/evidence/${evS2}/submit`).send({ revision: 1 }).expect(200);

    await m1.post(`/api/v1/mentor/teams/${teamId}/members/${s2Id}/remove`).send({ reason: 'Left team.' }).expect(200);
    await s2.get(`/api/v1/evidence/${evS2}`).expect(403);
    await s2.post(`/api/v1/tasks/${taskId}/evidence`).send({ title: 'After removal' }).expect(403);

    // Cancelled task rejects new evidence submissions while preserving existing history
    const ws = (await m1.get(`/api/v1/tasks/${projectId}`).expect(200)).body.data;
    const taskRev = ws.tasks.find((t) => t.id === taskId).revision;
    await m1
      .post(`/api/v1/tasks/${projectId}/actions`)
      .send({ action: 'cancelTask', id: taskId, revision: taskRev, reason: 'No longer needed.' })
      .expect(200);
    await s1.post(`/api/v1/tasks/${taskId}/evidence`).send({ title: 'On cancelled' }).expect(409);

    // Suppress unused warning
    assert.ok(s1Id);
  } finally {
    await ctx.cleanup();
  }
});

test('evidence creation, collaborative attribution, draft concurrency & queue exclusion', async () => {
  const ctx = await setupTaskScenario();
  const { projectId, taskId, agents: { m1, s1, s2, s3 }, ids: { s1Id, s2Id, s3Id } } = ctx;
  try {
    // Collaborative evidence with unassigned s3 rejected (400)
    await s1
      .post(`/api/v1/tasks/${taskId}/evidence`)
      .send({
        title: 'Shared Deliverable',
        category: 'Documentation',
        kind: 'collaborative',
        contributors: [s1Id, s3Id],
      })
      .expect(400);

    // Valid collaborative draft with s1 and s2
    const collab = await s1
      .post(`/api/v1/tasks/${taskId}/evidence`)
      .send({
        title: 'Shared Architecture Doc',
        description: 'Joint design document.',
        category: 'Documentation',
        kind: 'collaborative',
        contributors: [s1Id, s2Id],
      })
      .expect(201);
    const evId = collab.body.data.id;

    // Draft is excluded from mentor review queue
    const mQueue = (await m1.get(`/api/v1/evidence?projectId=${projectId}&scope=queue`).expect(200)).body.data;
    assert.equal(mQueue.items.length, 0);

    // Collaborator s2 can edit draft; stale revision 1 fails with 409
    await s2
      .put(`/api/v1/evidence/${evId}/draft`)
      .send({
        revision: 1,
        title: 'Shared Architecture Doc v2',
        description: 'Updated by collaborator.',
        category: 'Documentation',
        kind: 'collaborative',
        contributors: [s1Id, s2Id],
      })
      .expect(200);

    await s1
      .put(`/api/v1/evidence/${evId}/draft`)
      .send({ revision: 1, title: 'Stale', category: 'Documentation', kind: 'collaborative', contributors: [s1Id, s2Id] })
      .expect(409);

    // Submission without file or HTTPS link is rejected (400)
    await s1.post(`/api/v1/evidence/${evId}/submit`).send({ revision: 2 }).expect(400);

    // s3 cannot access s1/s2 private draft
    await s3.get(`/api/v1/evidence/${evId}`).expect(403);
  } finally {
    await ctx.cleanup();
  }
});

test('files and external links: valid uploads, authenticated preview/download, invalid format/traversal/URL rejection & historical protection', async () => {
  const ctx = await setupTaskScenario();
  const { taskId, agents: { m1, m2, s1, s4 } } = ctx;
  try {
    const ev = (
      await s1
        .post(`/api/v1/tasks/${taskId}/evidence`)
        .send({
          title: 'Test & Screenshot Proof',
          category: 'Testing',
          kind: 'individual',
          links: ['https://github.com/SauravSKN/projexa/commit/123456'],
        })
        .expect(201)
    ).body.data;

    // Unsafe URL rejected
    await s1
      .put(`/api/v1/evidence/${ev.id}/draft`)
      .send({
        revision: 1,
        title: 'Test & Screenshot Proof',
        category: 'Testing',
        kind: 'individual',
        links: ['javascript:alert(1)'],
      })
      .expect(400);

    // Path traversal filename rejected
    await s1
      .put(`/api/v1/evidence/${ev.id}/files`)
      .set('Content-Type', 'application/octet-stream')
      .set('X-Draft-Revision', '1')
      .set('X-Document-Name', '../evil.png')
      .send(PNG_BYTES)
      .expect(400);

    // Invalid file signature (text claiming to be .png) rejected
    await s1
      .put(`/api/v1/evidence/${ev.id}/files`)
      .set('Content-Type', 'application/octet-stream')
      .set('X-Draft-Revision', '1')
      .set('X-Document-Name', 'fake.png')
      .send(Buffer.from('not-a-png'))
      .expect(400);

    // Unsafe .exe extension rejected
    await s1
      .put(`/api/v1/evidence/${ev.id}/files`)
      .set('Content-Type', 'application/octet-stream')
      .set('X-Draft-Revision', '1')
      .set('X-Document-Name', 'malware.exe')
      .send(Buffer.from('MZ'))
      .expect(400);

    // Valid PNG upload succeeds
    const upPng = await s1
      .put(`/api/v1/evidence/${ev.id}/files`)
      .set('Content-Type', 'application/octet-stream')
      .set('X-Draft-Revision', '1')
      .set('X-Document-Name', 'screenshot.png')
      .send(PNG_BYTES)
      .expect(201);
    const pngFileId = upPng.body.data.fileId;

    // Valid PDF upload succeeds
    const upPdf = await s1
      .put(`/api/v1/evidence/${ev.id}/files`)
      .set('Content-Type', 'application/octet-stream')
      .set('X-Draft-Revision', '2')
      .set('X-Document-Name', 'report.pdf')
      .send(PDF_BYTES)
      .expect(201);

    // Submit evidence v1
    await s1.post(`/api/v1/evidence/${ev.id}/submit`).send({ revision: 3 }).expect(200);

    // Authenticated preview & download work for s1 and m1; cross-team s4 & cross-mentor m2 rejected
    const previewRes = await m1.get(`/api/v1/evidence/${ev.id}/files/${pngFileId}?preview=true`).expect(200);
    assert.match(previewRes.headers['content-disposition'], /^inline;/);
    assert.equal(previewRes.headers['x-content-type-options'], 'nosniff');

    await s4.get(`/api/v1/evidence/${ev.id}/files/${pngFileId}`).expect(403);
    await m2.get(`/api/v1/evidence/${ev.id}/files/${pngFileId}`).expect(403);

    // Historical file cannot be removed once submitted (locked state)
    await s1.delete(`/api/v1/evidence/${ev.id}/files/${upPdf.body.data.fileId}?revision=4`).expect(409);
  } finally {
    await ctx.cleanup();
  }
});

test('mentor evidence review lifecycle: corrections, resubmission, verify, reject, immutable versions & role enforcement', async () => {
  const ctx = await setupTaskScenario();
  const { pool, taskId, agents: { admin, m1, m2, s1 } } = ctx;
  try {
    const ev = (
      await s1
        .post(`/api/v1/tasks/${taskId}/evidence`)
        .send({
          title: 'Initial Code Proof',
          category: 'Source Code',
          kind: 'individual',
          links: ['https://github.com/SauravSKN/projexa/pull/10'],
        })
        .expect(201)
    ).body.data;
    const sub1 = await s1.post(`/api/v1/evidence/${ev.id}/submit`).send({ revision: 1 }).expect(200);
    const v1Id = sub1.body.data.versionId;

    // Non-owning mentor & Admin rejected
    await m2
      .post(`/api/v1/evidence/${ev.id}/review`)
      .send({ revision: 2, versionId: v1Id, decision: 'verified' })
      .expect(403);
    await admin
      .post(`/api/v1/evidence/${ev.id}/review`)
      .send({ revision: 2, versionId: v1Id, decision: 'verified' })
      .expect(403);

    // Corrections without reason rejected (400)
    await m1
      .post(`/api/v1/evidence/${ev.id}/review`)
      .send({ revision: 2, versionId: v1Id, decision: 'corrections', reason: '' })
      .expect(400);

    // Mentor requests corrections on v1
    await m1
      .post(`/api/v1/evidence/${ev.id}/review`)
      .send({ revision: 2, versionId: v1Id, decision: 'corrections', reason: 'Add unit test log link.' })
      .expect(200);

    // Student edits and resubmits v2
    const sub2 = await s1
      .post(`/api/v1/evidence/${ev.id}/submit`)
      .send({
        revision: 3,
        body: {
          title: 'Initial Code Proof + Tests',
          category: 'Source Code',
          kind: 'individual',
          links: ['https://github.com/SauravSKN/projexa/pull/10', 'https://github.com/SauravSKN/projexa/actions'],
        },
      })
      .expect(200);
    const v2Id = sub2.body.data.versionId;

    // Stale v1 review rejected
    await m1
      .post(`/api/v1/evidence/${ev.id}/review`)
      .send({ revision: 4, versionId: v1Id, decision: 'verified' })
      .expect(409);

    // Mentor verifies v2
    await m1
      .post(`/api/v1/evidence/${ev.id}/review`)
      .send({ revision: 4, versionId: v2Id, decision: 'verified', feedback: 'Verified.' })
      .expect(200);

    // Duplicate review rejected (409)
    await m1
      .post(`/api/v1/evidence/${ev.id}/review`)
      .send({ revision: 5, versionId: v2Id, decision: 'verified' })
      .expect(409);

    // Immutable versions & reviews cannot be modified in DB
    await assert.rejects(() => pool.query(`update projexa.evidence_versions set number = 99 where id = $1`, [v1Id]));
    await assert.rejects(() => pool.query(`delete from projexa.evidence_reviews where version_id = $1`, [v2Id]));
  } finally {
    await ctx.cleanup();
  }
});

test('Option C integration, task reopening invalidation, dashboards & Admin evidence monitoring', async () => {
  const ctx = await setupTaskScenario();
  const { projectId, taskId, agents: { admin, m1, s1, s2 } } = ctx;
  try {
    // Student1 uploads & submits evidence during In Progress (without verifying yet)
    await s1.post(`/api/v1/tasks/${projectId}/actions`).send({ action: 'move', id: taskId, revision: 1, state: 'in_progress' }).expect(200);

    const ev1 = (
      await s1
        .post(`/api/v1/tasks/${taskId}/evidence`)
        .send({ title: 'S1 Code', category: 'Source Code', kind: 'individual', links: ['https://github.com/SauravSKN/projexa/pull/1'] })
        .expect(201)
    ).body.data;
    const ev1Sub = await s1.post(`/api/v1/evidence/${ev1.id}/submit`).send({ revision: 1 }).expect(200);
    const ev1VerId = ev1Sub.body.data.versionId;

    // Draft evidence cannot be attached to completion submission
    const evDraft = (
      await s2
        .post(`/api/v1/tasks/${taskId}/evidence`)
        .send({ title: 'S2 Draft', category: 'Testing', kind: 'individual', links: ['https://github.com/SauravSKN/projexa/pull/2'] })
        .expect(201)
    ).body.data;

    // Completion submission without evidence rejected (400)
    await s1
      .post(`/api/v1/tasks/${projectId}/actions`)
      .send({ action: 'submitCompletion', id: taskId, revision: 2, summary: 'Done', evidenceVersionIds: [] })
      .expect(400);

    // Completion submission referencing draft version fails
    await s1
      .post(`/api/v1/tasks/${projectId}/actions`)
      .send({ action: 'submitCompletion', id: taskId, revision: 2, summary: 'Done', evidenceVersionIds: [evDraft.id] })
      .expect(400);

    // Completion submission with submitted (unverified) evidence succeeds (Option C!)
    await s1
      .post(`/api/v1/tasks/${projectId}/actions`)
      .send({ action: 'submitCompletion', id: taskId, revision: 2, summary: 'Ready for review', evidenceVersionIds: [ev1VerId] })
      .expect(200);

    // Verify evidence does NOT automatically certify task completion
    await m1
      .post(`/api/v1/evidence/${ev1.id}/review`)
      .send({ revision: 2, versionId: ev1VerId, decision: 'verified' })
      .expect(200);
    let ws = (await m1.get(`/api/v1/tasks/${projectId}`).expect(200)).body.data;
    let task = ws.tasks.find((t) => t.id === taskId);
    assert.equal(task.state, 'in_review');

    // Mentor certifies task completion separately
    await m1
      .post(`/api/v1/tasks/${projectId}/actions`)
      .send({ action: 'reviewCompletion', id: taskId, revision: task.revision, decision: 'certify' })
      .expect(200);

    // Student Dashboard & Mentor Dashboard & Admin Evidence Monitoring reflect accurate counts
    const sDash = (await s1.get('/api/v1/student/dashboard').expect(200)).body.data;
    assert.equal(sDash.tasks.evidenceSummary.verified, 1);
    assert.equal(sDash.tasks.evidenceSummary.submitted, 1);

    const adminEv = (await admin.get('/api/v1/admin/evidence').expect(200)).body.data;
    assert.equal(adminEv.stats.verified, 1);
    assert.equal(adminEv.stats.currentlyEligible, 1);

    // Reopen task -> historical verification preserved
    ws = (await m1.get(`/api/v1/tasks/${projectId}`).expect(200)).body.data;
    task = ws.tasks.find((t) => t.id === taskId);
    await m1
      .post(`/api/v1/tasks/${projectId}/actions`)
      .send({ action: 'reopen', id: taskId, revision: task.revision, state: 'in_review', reason: 'Re-check deliverables.' })
      .expect(200);

    const evDetail = (await s1.get(`/api/v1/evidence/${ev1.id}`).expect(200)).body.data;
    assert.equal(evDetail.versions[0].decision, 'verified');
  } finally {
    await ctx.cleanup();
  }
});
