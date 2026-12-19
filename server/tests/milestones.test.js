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
          outcome: `${title} verified`,
          effort: '8 hours',
          deliverables: 'Code and tests',
          evidence: 'Pull request and test log',
          priority: 'high',
          start: '2026-12-19',
          due: '2026-12-28',
          points,
          owners,
        },
      })
      .expect(200);
    const proposalId = tRes.body.data.id;
    const subTask = await s2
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

async function certifyOfficialTask(ctx, taskId, studentAgent, mentorAgent) {
  const ws = await studentAgent.get(`/api/v1/tasks/${ctx.projectId}`).expect(200);
  let task = ws.body.data.tasks.find((t) => t.id === taskId);
  if (task.state === 'todo') {
    await studentAgent
      .post(`/api/v1/tasks/${ctx.projectId}/actions`)
      .send({ action: 'move', id: taskId, revision: task.revision, state: 'in_progress' })
      .expect(200);
    const ws2 = await studentAgent.get(`/api/v1/tasks/${ctx.projectId}`).expect(200);
    task = ws2.body.data.tasks.find((t) => t.id === taskId);
  }
  const evDraft = await studentAgent
    .post(`/api/v1/tasks/${taskId}/evidence`)
    .send({
      title: `Evidence for ${task.title}`,
      category: 'Source Code',
      description: 'Implemented and verified.',
      kind: 'individual',
      links: ['https://github.com/example/projexa/pull/1'],
    })
    .expect(201);
  const evSubmit = await studentAgent
    .post(`/api/v1/evidence/${evDraft.body.data.id}/submit`)
    .send({ revision: 1 })
    .expect(200);

  await studentAgent
    .post(`/api/v1/tasks/${ctx.projectId}/actions`)
    .send({
      action: 'submitCompletion',
      id: taskId,
      revision: task.revision,
      summary: 'Completed all task requirements.',
      evidenceVersionIds: [evSubmit.body.data.versionId],
    })
    .expect(200);

  const wsM = await mentorAgent.get(`/api/v1/tasks/${ctx.projectId}`).expect(200);
  const taskM = wsM.body.data.tasks.find((t) => t.id === taskId);
  await mentorAgent
    .post(`/api/v1/tasks/${ctx.projectId}/actions`)
    .send({
      action: 'reviewCompletion',
      id: taskId,
      revision: taskM.revision,
      decision: 'certify',
      feedback: 'Certified.',
    })
    .expect(200);

  return { evidenceId: evDraft.body.data.id, evidenceVersionId: evSubmit.body.data.versionId };
}

test('Milestones: ordinary student and Team Leader can propose, save, submit, and receive corrections/rejection without leader gate', async () => {
  const ctx = await setupMilestoneScenario();
  try {
    // Ordinary student s2 creates draft milestone proposal
    const draftRes = await ctx.s2
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({
        action: 'createProposal',
        body: {
          title: 'Phase 1 Architecture',
          description: 'Core schema and API contracts',
          outcomes: 'Schema migrated and documented',
          startsOn: '2026-12-19',
          dueOn: '2026-12-30',
          position: 1,
          taskIds: [ctx.taskAId],
          dependencyIds: [],
        },
      })
      .expect(200);
    const propId = draftRes.body.data.id;

    // Unapproved proposal is NOT in official milestones
    let ws = await ctx.s2.get(`/api/v1/milestones/${ctx.projectId}`).expect(200);
    assert.equal(ws.body.data.milestones.length, 0);
    assert.equal(ws.body.data.proposals.length, 1);
    assert.equal(ws.body.data.proposals[0].state, 'draft');

    // Ordinary student submits directly to mentor (no leader gate)
    await ctx.s2
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({ action: 'submitProposal', id: propId, revision: 1 })
      .expect(200);
    ws = await ctx.m1.get(`/api/v1/milestones/${ctx.projectId}`).expect(200);
    const v1Id = ws.body.data.proposals.find((p) => p.id === propId).versions[0].id;

    // Student cannot approve own proposal; non-owning mentor m2 cannot approve; admin cannot approve
    await ctx.s1
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({ action: 'reviewProposal', id: propId, revision: 2, versionId: v1Id, decision: 'approve' })
      .expect(403);
    await ctx.m2
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({ action: 'reviewProposal', id: propId, revision: 2, versionId: v1Id, decision: 'approve' })
      .expect(403);
    await ctx.admin
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({ action: 'reviewProposal', id: propId, revision: 2, versionId: v1Id, decision: 'approve' })
      .expect(403);

    // Owning mentor requests changes (requires feedback)
    await ctx.m1
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({ action: 'reviewProposal', id: propId, revision: 2, versionId: v1Id, decision: 'corrections', reason: '' })
      .expect(400);
    await ctx.m1
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({
        action: 'reviewProposal',
        id: propId,
        revision: 2,
        versionId: v1Id,
        decision: 'corrections',
        reason: 'Include Task B in Phase 1.',
      })
      .expect(200);

    // Team Leader s1 edits & resubmits
    await ctx.s1
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({
        action: 'saveProposal',
        id: propId,
        revision: 3,
        body: {
          title: 'Phase 1 Architecture & APIs',
          description: 'Core schema and API contracts',
          outcomes: 'Schema and APIs verified',
          startsOn: '2026-12-19',
          dueOn: '2026-12-31',
          position: 1,
          taskIds: [ctx.taskAId, ctx.taskBId],
          dependencyIds: [],
        },
      })
      .expect(200);
    await ctx.s1
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({ action: 'submitProposal', id: propId, revision: 4 })
      .expect(200);
    ws = await ctx.m1.get(`/api/v1/milestones/${ctx.projectId}`).expect(200);
    const v2Id = ws.body.data.proposals.find((p) => p.id === propId).versions[0].id;

    // Mentor rejects a separate proposal
    const rejDraft = await ctx.s1
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({
        action: 'createProposal',
        body: { title: 'Duplicate Scope', description: 'Redundant', outcomes: 'None', startsOn: '2026-12-19', dueOn: '2026-12-25', position: 2, taskIds: [], dependencyIds: [] },
      })
      .expect(200);
    await ctx.s1
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({ action: 'submitProposal', id: rejDraft.body.data.id, revision: 1 })
      .expect(200);
    ws = await ctx.m1.get(`/api/v1/milestones/${ctx.projectId}`).expect(200);
    const rejVerId = ws.body.data.proposals.find((p) => p.id === rejDraft.body.data.id).versions[0].id;
    await ctx.m1
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({
        action: 'reviewProposal',
        id: rejDraft.body.data.id,
        revision: 2,
        versionId: rejVerId,
        decision: 'rejected',
        reason: 'Duplicates Phase 1.',
      })
      .expect(200);

    // Mentor approves resubmitted proposal
    const appRes = await ctx.m1
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({
        action: 'reviewProposal',
        id: propId,
        revision: 5,
        versionId: v2Id,
        decision: 'approve',
        reason: 'Looks good.',
      })
      .expect(200);
    assert.ok(appRes.body.data.id);

    // Duplicate approval fails (stale / already approved)
    await ctx.m1
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({
        action: 'reviewProposal',
        id: propId,
        revision: 5,
        versionId: v2Id,
        decision: 'approve',
      })
      .expect(409);

    ws = await ctx.s2.get(`/api/v1/milestones/${ctx.projectId}`).expect(200);
    assert.equal(ws.body.data.milestones.length, 1);
    assert.equal(ws.body.data.milestones[0].title, 'Phase 1 Architecture & APIs');
    assert.equal(ws.body.data.milestones[0].origin, 'student_proposal');
    assert.equal(ws.body.data.milestones[0].tasks.length, 2);
  } finally {
    await cleanupScenario(ctx);
  }
});

test('Milestones: Mentor Modify & Approve preserves student version and Mentor direct creation creates official milestone', async () => {
  const ctx = await setupMilestoneScenario();
  try {
    const draft = await ctx.s2
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({
        action: 'createProposal',
        body: {
          title: 'Initial Draft Milestone',
          description: 'Original student description',
          outcomes: 'Original outcomes',
          startsOn: '2026-12-19',
          dueOn: '2026-12-27',
          position: 1,
          taskIds: [ctx.taskAId],
          dependencyIds: [],
        },
      })
      .expect(200);
    await ctx.s2
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({ action: 'submitProposal', id: draft.body.data.id, revision: 1 })
      .expect(200);
    let wsPre = await ctx.m1.get(`/api/v1/milestones/${ctx.projectId}`).expect(200);
    const verId = wsPre.body.data.proposals.find((p) => p.id === draft.body.data.id).versions[0].id;

    // Modify & Approve requires meaningful reason
    await ctx.m1
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({
        action: 'reviewProposal',
        id: draft.body.data.id,
        revision: 2,
        versionId: verId,
        decision: 'modify_approve',
        reason: '',
        body: { title: 'Mentor Refined Milestone', description: 'Refined', outcomes: 'Refined', startsOn: '2026-12-19', dueOn: '2026-12-29', position: 1, taskIds: [ctx.taskAId], dependencyIds: [] },
      })
      .expect(400);

    const modRes = await ctx.m1
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({
        action: 'reviewProposal',
        id: draft.body.data.id,
        revision: 2,
        versionId: verId,
        decision: 'modify_approve',
        reason: 'Adjusted deadline and clarified scope.',
        body: {
          title: 'Mentor Refined Milestone',
          description: 'Mentor updated description',
          outcomes: 'Mentor updated outcomes',
          startsOn: '2026-12-19',
          dueOn: '2026-12-29',
          position: 1,
          taskIds: [ctx.taskAId],
          dependencyIds: [],
        },
      })
      .expect(200);
    const m1Id = modRes.body.data.id;

    // Mentor direct creation
    const directRes = await ctx.m1
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({
        action: 'mentorCreate',
        body: {
          title: 'Phase 2 Integration',
          description: 'Mentor-initiated milestone',
          outcomes: 'End-to-end integration verified',
          startsOn: '2026-12-30',
          dueOn: '2027-01-10',
          position: 2,
          taskIds: [ctx.taskBId],
          dependencyIds: [m1Id],
        },
      })
      .expect(200);
    assert.ok(directRes.body.data.id);

    const ws = await ctx.m1.get(`/api/v1/milestones/${ctx.projectId}`).expect(200);
    assert.equal(ws.body.data.milestones.length, 2);
    const prop = ws.body.data.proposals.find((p) => p.id === draft.body.data.id);
    assert.equal(prop.versions.length, 2);
    assert.equal(prop.versions[1].body.title, 'Initial Draft Milestone');
    assert.equal(prop.versions[0].body.title, 'Mentor Refined Milestone');
    assert.equal(prop.versions[0].isMentorModified, true);

    const directMs = ws.body.data.milestones.find((m) => m.id === directRes.body.data.id);
    assert.equal(directMs.origin, 'mentor_created');
    assert.equal(directMs.prerequisites.length, 1);
  } finally {
    await cleanupScenario(ctx);
  }
});

test('Milestones: task linking, task proposal milestoneId survival, dependency cycle prevention, and roadmap reordering', async () => {
  const ctx = await setupMilestoneScenario();
  try {
    const mARes = await ctx.m1
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({
        action: 'mentorCreate',
        body: { title: 'M1 Foundation', description: 'Base', outcomes: 'Base ready', startsOn: '2026-12-19', dueOn: '2026-12-26', position: 1, taskIds: [ctx.taskAId], dependencyIds: [] },
      })
      .expect(200);
    const mAId = mARes.body.data.id;

    const mBRes = await ctx.m1
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({
        action: 'mentorCreate',
        body: { title: 'M2 Build', description: 'Build', outcomes: 'Build ready', startsOn: '2026-12-27', dueOn: '2027-01-05', position: 2, taskIds: [], dependencyIds: [mAId] },
      })
      .expect(200);
    const mBId = mBRes.body.data.id;

    // Duplicate task link (taskAId already linked to M1) must fail
    await ctx.m1
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({ action: 'linkTask', id: mBId, revision: 1, taskId: ctx.taskAId })
      .expect(409);

    // Self-dependency rejected
    await ctx.m1
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({ action: 'setDependencies', id: mAId, revision: 1, dependencyIds: [mAId] })
      .expect(400);

    // Circular dependency (M1 -> M2 when M2 -> M1) rejected
    await ctx.m1
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({ action: 'setDependencies', id: mAId, revision: 1, dependencyIds: [mBId] })
      .expect(409);

    // Task proposal carrying milestoneId survives mentor approval and links transactionally
    const tProp = await ctx.s1
      .post(`/api/v1/tasks/${ctx.projectId}/actions`)
      .send({
        action: 'create',
        body: {
          title: 'Integration Test Suite',
          description: 'Write E2E tests',
          outcome: 'Tests pass',
          effort: '4 hours',
          deliverables: 'Test file',
          evidence: 'CI output',
          priority: 'normal',
          start: '2026-12-20',
          due: '2027-01-02',
          points: 20,
          milestoneId: mBId,
          owners: [{ id: ctx.s1Id, share: 100 }],
        },
      })
      .expect(200);
    const tSub = await ctx.s1
      .post(`/api/v1/tasks/${ctx.projectId}/actions`)
      .send({ action: 'submit', id: tProp.body.data.id, revision: 1 })
      .expect(200);
    // Pending task proposal is NOT counted in milestone progress
    let ws = await ctx.m1.get(`/api/v1/milestones/${ctx.projectId}`).expect(200);
    let mB = ws.body.data.milestones.find((m) => m.id === mBId);
    assert.equal(mB.progressPercent, null);

    const tWs = await ctx.m1.get(`/api/v1/tasks/${ctx.projectId}`).expect(200);
    const tVerId = tWs.body.data.versions.find((v) => v.proposal_id === tProp.body.data.id).id;
    const tApp = await ctx.m1
      .post(`/api/v1/tasks/${ctx.projectId}/actions`)
      .send({ action: 'review', id: tProp.body.data.id, revision: 2, versionId: tVerId, decision: 'approve', reason: 'Approved.' })
      .expect(200);

    ws = await ctx.m1.get(`/api/v1/milestones/${ctx.projectId}`).expect(200);
    mB = ws.body.data.milestones.find((m) => m.id === mBId);
    assert.equal(mB.tasks.length, 1);
    assert.equal(mB.tasks[0].id, tApp.body.data.id);
    assert.equal(mB.progressPercent, 0);

    // Unlinking task preserves underlying official task and requires reason
    await ctx.m1
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({ action: 'unlinkTask', id: mBId, revision: mB.revision, taskId: tApp.body.data.id, reason: 'x' })
      .expect(400);
    await ctx.m1
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({ action: 'unlinkTask', id: mBId, revision: mB.revision, taskId: tApp.body.data.id, reason: 'Moved to later phase.' })
      .expect(200);

    const taskWs = await ctx.m1.get(`/api/v1/tasks/${ctx.projectId}`).expect(200);
    assert.ok(taskWs.body.data.tasks.some((t) => t.id === tApp.body.data.id));

    // Reorder without altering dependencies
    await ctx.m1
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({ action: 'reorder', id: mBId, revision: mB.revision + 1, position: 1 })
      .expect(200);
  } finally {
    await cleanupScenario(ctx);
  }
});

test('Milestones: automatic progress, completion eligibility, Team Leader submission, mentor review, and reopening', async () => {
  const ctx = await setupMilestoneScenario();
  try {
    // Empty milestone cannot be submitted and has progressPercent === null
    const emptyRes = await ctx.m1
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({
        action: 'mentorCreate',
        body: { title: 'Empty Milestone', description: 'No tasks yet', outcomes: 'None', startsOn: '2026-12-19', dueOn: '2026-12-30', position: 1, taskIds: [], dependencyIds: [] },
      })
      .expect(200);
    const emptyId = emptyRes.body.data.id;

    await ctx.s1
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({ action: 'submitCompletion', id: emptyId, revision: 1, summary: 'Trying empty submit' })
      .expect(409);

    // Link Task A (40 pts) and Task B (60 pts) to M1
    const m1Res = await ctx.m1
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({
        action: 'mentorCreate',
        body: { title: 'Core Delivery', description: 'Tasks A and B', outcomes: 'Both certified', startsOn: '2026-12-19', dueOn: '2026-12-30', position: 2, taskIds: [ctx.taskAId, ctx.taskBId], dependencyIds: [] },
      })
      .expect(200);
    const m1Id = m1Res.body.data.id;

    // Certify Task A (40 / 100 = 40%)
    const evA = await certifyOfficialTask(ctx, ctx.taskAId, ctx.s1, ctx.m1);
    let ws = await ctx.s1.get(`/api/v1/milestones/${ctx.projectId}`).expect(200);
    let m1 = ws.body.data.milestones.find((m) => m.id === m1Id);
    assert.equal(m1.progressPercent, 40);

    // Unfinished task B prevents completion submission
    await ctx.s1
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({ action: 'submitCompletion', id: m1Id, revision: m1.revision, summary: 'Incomplete submit' })
      .expect(409);

    // Certify Task B (100%) -> readyForCompletion=true, NOT completed
    await certifyOfficialTask(ctx, ctx.taskBId, ctx.s1, ctx.m1);
    ws = await ctx.s1.get(`/api/v1/milestones/${ctx.projectId}`).expect(200);
    m1 = ws.body.data.milestones.find((m) => m.id === m1Id);
    assert.equal(m1.progressPercent, 100);
    assert.equal(m1.readyForCompletion, true);
    assert.notEqual(m1.state, 'completed');

    // Non-leader s2 cannot submit milestone completion
    await ctx.s2
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({ action: 'submitCompletion', id: m1Id, revision: m1.revision, summary: 'Non-leader submit' })
      .expect(403);

    // Team Leader s1 submits completion
    await ctx.s1
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({
        action: 'submitCompletion',
        id: m1Id,
        revision: m1.revision,
        summary: 'All deliverables complete.',
        outcomesAchieved: 'Schema and APIs live.',
        evidenceVersionIds: [evA.evidenceVersionId],
      })
      .expect(200);

    ws = await ctx.m1.get(`/api/v1/milestones/${ctx.projectId}`).expect(200);
    m1 = ws.body.data.milestones.find((m) => m.id === m1Id);
    assert.equal(m1.state, 'in_review');

    // Mentor requests completion corrections
    await ctx.m1
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({ action: 'reviewCompletion', id: m1Id, revision: m1.revision, decision: 'corrections', feedback: 'Add summary of limitations.' })
      .expect(200);

    ws = await ctx.s1.get(`/api/v1/milestones/${ctx.projectId}`).expect(200);
    m1 = ws.body.data.milestones.find((m) => m.id === m1Id);
    assert.equal(m1.state, 'corrections');

    // Resubmit and approve
    await ctx.s1
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({
        action: 'submitCompletion',
        id: m1Id,
        revision: m1.revision,
        summary: 'Updated completion summary with limitations.',
        limitations: 'Load testing deferred to next phase.',
        evidenceVersionIds: [evA.evidenceVersionId],
      })
      .expect(200);

    ws = await ctx.m1.get(`/api/v1/milestones/${ctx.projectId}`).expect(200);
    m1 = ws.body.data.milestones.find((m) => m.id === m1Id);
    await ctx.m1
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({ action: 'reviewCompletion', id: m1Id, revision: m1.revision, decision: 'approved', feedback: 'Milestone completed.' })
      .expect(200);

    ws = await ctx.m1.get(`/api/v1/milestones/${ctx.projectId}`).expect(200);
    m1 = ws.body.data.milestones.find((m) => m.id === m1Id);
    assert.equal(m1.state, 'completed');
    assert.equal(m1.completions.length, 2);

    // Reopening a linked certified task flags the completed milestone for reassessment
    const tWs = await ctx.m1.get(`/api/v1/tasks/${ctx.projectId}`).expect(200);
    const taskA = tWs.body.data.tasks.find((t) => t.id === ctx.taskAId);
    await ctx.m1
      .post(`/api/v1/tasks/${ctx.projectId}/actions`)
      .send({ action: 'reopen', id: ctx.taskAId, revision: taskA.revision, reason: 'Schema migration needs index update.' })
      .expect(200);

    ws = await ctx.m1.get(`/api/v1/milestones/${ctx.projectId}`).expect(200);
    m1 = ws.body.data.milestones.find((m) => m.id === m1Id);
    assert.equal(m1.progressPercent, 60);
    assert.equal(m1.needsReassessment, true);

    // Mentor can reopen milestone explicitly
    await ctx.m1
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({ action: 'reopen', id: m1Id, revision: m1.revision, reason: 'Reopened after task schema update.' })
      .expect(200);
    ws = await ctx.m1.get(`/api/v1/milestones/${ctx.projectId}`).expect(200);
    m1 = ws.body.data.milestones.find((m) => m.id === m1Id);
    assert.equal(m1.state, 'reopened');
  } finally {
    await cleanupScenario(ctx);
  }
});

test('Milestones: student modification proposals, deadline extensions, dashboards, notifications, and Admin read-only enforcement', async () => {
  const ctx = await setupMilestoneScenario();
  try {
    const m1Res = await ctx.m1
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({
        action: 'mentorCreate',
        body: { title: 'Release Candidate', description: 'RC build', outcomes: 'RC deployed', startsOn: '2026-12-19', dueOn: '2026-12-25', position: 1, taskIds: [ctx.taskAId], dependencyIds: [] },
      })
      .expect(200);
    const m1Id = m1Res.body.data.id;

    // Student proposes modification -> current official milestone stays unchanged until approval
    const modDraft = await ctx.s2
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({
        action: 'createProposal',
        targetMilestoneId: m1Id,
        reason: 'Include Task B in Release Candidate.',
        body: { title: 'Release Candidate v2', description: 'RC build with APIs', outcomes: 'RC deployed', startsOn: '2026-12-19', dueOn: '2026-12-25', position: 1, taskIds: [ctx.taskAId, ctx.taskBId], dependencyIds: [] },
      })
      .expect(200);
    await ctx.s2
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({ action: 'submitProposal', id: modDraft.body.data.id, revision: 1 })
      .expect(200);

    let ws = await ctx.s2.get(`/api/v1/milestones/${ctx.projectId}`).expect(200);
    assert.equal(ws.body.data.milestones[0].title, 'Release Candidate');
    const modVerId = ws.body.data.proposals.find((p) => p.id === modDraft.body.data.id).versions[0].id;

    await ctx.m1
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({ action: 'reviewProposal', id: modDraft.body.data.id, revision: 2, versionId: modVerId, decision: 'approve', reason: 'Approved scope update.' })
      .expect(200);

    ws = await ctx.s2.get(`/api/v1/milestones/${ctx.projectId}`).expect(200);
    assert.equal(ws.body.data.milestones[0].title, 'Release Candidate v2');
    assert.equal(ws.body.data.milestones[0].tasks.length, 2);

    // Invalid extension date (<= current dueOn) rejected
    await ctx.s1
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({ action: 'requestExtension', id: m1Id, revision: ws.body.data.milestones[0].revision, requestedDueOn: '2026-12-24', reason: 'Invalid earlier date.' })
      .expect(400);

    // Valid extension request -> Mentor approves
    const extReq = await ctx.s1
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({ action: 'requestExtension', id: m1Id, revision: ws.body.data.milestones[0].revision, requestedDueOn: '2026-12-31', reason: 'Need extra integration testing time.' })
      .expect(200);
    await ctx.m1
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({ action: 'reviewExtension', extensionId: extReq.body.data.id, decision: 'approve', reason: 'Granted until Dec 31.' })
      .expect(200);

    ws = await ctx.s1.get(`/api/v1/milestones/${ctx.projectId}`).expect(200);
    assert.equal(ws.body.data.milestones[0].dueOn, '2026-12-31');

    // Dashboards reflect milestone counts
    const sDash = await ctx.s1.get('/api/v1/student/dashboard').expect(200);
    assert.equal(sDash.body.data.milestone.summary.total, 1);
    const mDash = await ctx.m1.get('/api/v1/mentor/dashboard').expect(200);
    assert.equal(mDash.body.data.activeMilestones, 1);

    // Notifications include milestone category
    const sNotif = await ctx.s1.get('/api/v1/notifications').expect(200);
    assert.ok(sNotif.body.data.items.some((n) => n.category === 'milestone'));

    // Admin read-only monitoring succeeds; Admin writes blocked
    const adminMon = await ctx.admin.get('/api/v1/admin/milestones').expect(200);
    assert.equal(adminMon.body.data.stats.totalMilestones, 1);
    await ctx.admin
      .post(`/api/v1/milestones/${ctx.projectId}/actions`)
      .send({ action: 'mentorCreate', body: { title: 'Blocked', description: 'No', outcomes: 'No', startsOn: '2026-12-19', dueOn: '2026-12-25', position: 2, taskIds: [], dependencyIds: [] } })
      .expect(403);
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
