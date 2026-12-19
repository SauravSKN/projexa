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

async function loginAgent(app, email, password) {
  const agent = request.agent(app);
  await agent.post('/api/v1/auth/login').send({ email, password }).expect(200);
  return agent;
}

const COMPLETE_PROPOSAL = {
  title: 'Milestones & Planning Verification Project',
  domain: 'Software Engineering',
  abstract: 'Option C combined milestone planning and execution ecosystem.',
  problem: 'Teams need structured milestones linked to certified tasks.',
  objectives: 'Support proposals, mentor creation, dependencies, progress, and completion.',
  solution: 'PostgreSQL immutable milestone versions and weighted task point progress.',
  technology: 'React, TypeScript, Node.js, PostgreSQL',
  scope: 'Phase 03.7',
  outcomes: 'Verified milestone roadmap and completion snapshots.',
};

async function setupMilestoneScenario() {
  const pool = await createPglitePool();
  await applyMigrations(pool);
  await ensureDevSeed(pool);
  const storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'projexa-ms-test-'));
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
      .send({ sessionId, name: 'Milestone Alpha', studentIds: [s1Id, s2Id, s3Id] })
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

  const createOfficialTask = async (title, points, owners = [{ id: s1Id, share: 60 }, { id: s2Id, share: 40 }]) => {
    const tRes = await s2
      .post(`/api/v1/tasks/${projectId}/actions`)
      .send({
        action: 'create',
        body: {
          title,
          description: `Execute ${title}`,
          owners,
        },
      })
      .expect(200);
    const proposalId = tRes.body.data.id;
    await s2
      .post(`/api/v1/tasks/${projectId}/actions`)
      .send({ action: 'submit', id: proposalId, revision: 1 })
      .expect(200);
    const tWs = await s2.get(`/api/v1/tasks/${projectId}`).expect(200);
    const versionId = tWs.body.data.versions.find((v) => v.proposal_id === proposalId).id;
    const appTask = await m1
      .post(`/api/v1/tasks/${projectId}/actions`)
      .send({
        action: 'review',
        id: proposalId,
        revision: 2,
        versionId,
        decision: 'approve',
        reason: 'Task approved.',
        points,
        owners,
      })
      .expect(200);
    return appTask.body.data.id;
  };

  const taskAId = await createOfficialTask('Design Database Schema', 40);
  const taskBId = await createOfficialTask('Build Milestone APIs', 60);

  return {
    pool,
    app,
    storageDir,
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
    projectId,
    taskAId,
    taskBId,
    createOfficialTask,
  };
}

async function cleanupScenario(ctx) {
  await fs.rm(ctx.storageDir, { recursive: true, force: true }).catch(() => {});
  await ctx.pool.end().catch(() => {});
}

test('Milestones retirement: mutation endpoints return 410 while historical read-only GET endpoints remain preserved', async () => {
  const ctx = await setupMilestoneScenario();
  try {
    // Student proposal creation, mentor direct creation, and admin mutations are all retired (410)
    await ctx.s2
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({ action: 'createProposal', body: { title: 'Retired Proposal' } })
      .expect(410);

    await ctx.m1
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({ action: 'mentorCreate', body: { title: 'Retired Mentor Milestone' } })
      .expect(410);

    await ctx.admin
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({ action: 'mentorCreate', body: { title: 'Retired Admin Attempt' } })
      .expect(410);

    // Historical read-only GET endpoints remain intact
    await ctx.s1.get('/api/v1/milestones').expect(200);
    await ctx.s1.get(`/api/v1/milestones/${ctx.projectId}`).expect(200);
    await ctx.admin.get('/api/v1/admin/milestones').expect(200);
  } finally {
    await cleanupScenario(ctx);
  }
});

test('Phase 03.6 Evidence Regression (§45): evidence verified before task certification becomes eligible on certification and invalidates on task reopen', async () => {
  const ctx = await setupMilestoneScenario();
  try {
    // 1-3: Student uploads and submits evidence during task execution, Mentor verifies BEFORE task completion
    const ws = await ctx.s1.get(`/api/v1/tasks/${ctx.projectId}`).expect(200);
    const task = ws.body.data.tasks.find((t) => t.id === ctx.taskAId);
    await ctx.s1
      .post(`/api/v1/tasks/${ctx.projectId}/actions`)
      .send({ action: 'move', id: ctx.taskAId, revision: task.revision, state: 'in_progress' })
      .expect(200);

    const evDraft = await ctx.s1
      .post(`/api/v1/tasks/${ctx.taskAId}/evidence`)
      .send({
        title: 'Early Architecture Diagram',
        category: 'Documentation',
        description: 'Uploaded while working on task.',
        kind: 'individual',
        links: ['https://github.com/example/projexa/blob/main/ARCH.md'],
      })
      .expect(201);
    const evId = evDraft.body.data.id;

    // Attach PNG file to draft
    await ctx.s1
      .put(`/api/v1/evidence/${evId}/files`)
      .set('Content-Type', 'application/octet-stream')
      .set('X-Draft-Revision', '1')
      .set('X-Document-Name', 'arch.png')
      .send(PNG_BYTES)
      .expect(201);

    const evSub = await ctx.s1
      .post(`/api/v1/evidence/${evId}/submit`)
      .send({ revision: 2 })
      .expect(200);

    // Mentor verifies evidence BEFORE task completion
    await ctx.m1
      .post(`/api/v1/evidence/${evId}/review`)
      .send({ revision: 3, versionId: evSub.body.data.versionId, decision: 'verified', feedback: 'Diagram verified.' })
      .expect(200);

    // Before task certification: verified=true, currentlyEligible=true for current task certification
    let evWs = await ctx.s1.get(`/api/v1/evidence?projectId=${ctx.projectId}`).expect(200);
    let ev = evWs.body.data.items.find((i) => i.id === evId);
    assert.equal(ev.state, 'verified');
    assert.equal(ev.currentlyEligible, true);

    // 4-5: Student attaches verified evidence to task completion submission & Mentor certifies task
    const ws2 = await ctx.s1.get(`/api/v1/tasks/${ctx.projectId}`).expect(200);
    const task2 = ws2.body.data.tasks.find((t) => t.id === ctx.taskAId);
    await ctx.s1
      .post(`/api/v1/tasks/${ctx.projectId}/actions`)
      .send({
        action: 'submitCompletion',
        id: ctx.taskAId,
        revision: task2.revision,
        summary: 'Task done with verified evidence.',
        evidenceVersionIds: [evSub.body.data.versionId],
      })
      .expect(200);

    const wsM = await ctx.m1.get(`/api/v1/tasks/${ctx.projectId}`).expect(200);
    const taskM = wsM.body.data.tasks.find((t) => t.id === ctx.taskAId);
    await ctx.m1
      .post(`/api/v1/tasks/${ctx.projectId}/actions`)
      .send({ action: 'reviewCompletion', id: ctx.taskAId, revision: taskM.revision, decision: 'certify', feedback: 'Task certified.' })
      .expect(200);

    // Now verified evidence becomes currentlyEligible: true!
    evWs = await ctx.s1.get(`/api/v1/evidence?projectId=${ctx.projectId}`).expect(200);
    ev = evWs.body.data.items.find((i) => i.id === evId);
    assert.equal(ev.state, 'verified');
    assert.equal(ev.currentlyEligible, true);

    // 6: Mentor reopens task -> prior verified evidence is preserved historically, but currentlyEligible=false & requiresReverification=true!
    const wsM2 = await ctx.m1.get(`/api/v1/tasks/${ctx.projectId}`).expect(200);
    const taskM2 = wsM2.body.data.tasks.find((t) => t.id === ctx.taskAId);
    await ctx.m1
      .post(`/api/v1/tasks/${ctx.projectId}/actions`)
      .send({ action: 'reopen', id: ctx.taskAId, revision: taskM2.revision, reason: 'Needs updated diagram.' })
      .expect(200);

    evWs = await ctx.s1.get(`/api/v1/evidence?projectId=${ctx.projectId}`).expect(200);
    ev = evWs.body.data.items.find((i) => i.id === evId);
    assert.equal(ev.state, 'verified');
    assert.equal(ev.currentlyEligible, false);
    assert.equal(ev.requiresReverification, true);
  } finally {
    await cleanupScenario(ctx);
  }
});
