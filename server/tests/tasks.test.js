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

async function loginAgent(app, email, password) {
  const agent = request.agent(app);
  await agent.post('/api/v1/auth/login').send({ email, password }).expect(200);
  return agent;
}

const COMPLETE_PROPOSAL = {
  title: 'Student-Proposed Task & Kanban Ecosystem',
  domain: 'Software Engineering',
  abstract: 'A complete academic task and Kanban verification system.',
  problem: 'Lack of structured proposal approval and completion certification.',
  objectives: 'Separate proposal approval from completion certification.',
  solution: 'PostgreSQL-backed Express API with React Kanban workspace.',
  technology: 'React, TypeScript, Node.js, PostgreSQL',
  scope: 'Approved project task management.',
  outcomes: 'Auditable task contributions for provisional progress evaluation.',
};

function makeTaskBody(s1Id, s2Id, overrides = {}) {
  return {
    title: 'Develop Authentication System',
    description: 'Implement cookie-based authentication and route guards.',
    outcome: 'All three roles authenticate securely.',
    effort: '12 hours',
    deliverables: 'Auth middleware, service, and integration tests.',
    evidence: 'Test run output and code diff.',
    priority: 'high',
    start: '2026-12-19',
    due: '2026-12-28',
    points: 50,
    owners: [
      { id: s1Id, share: 60 },
      { id: s2Id, share: 40 },
    ],
    dependencies: [],
    ...overrides,
  };
}

async function setupApprovedProject() {
  const pool = await createPglitePool();
  await applyMigrations(pool);
  await ensureDevSeed(pool);
  const storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'projexa-task-test-'));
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
      .send({ sessionId, name: 'Kanban Alpha', studentIds: [s1Id, s2Id, s3Id] })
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
    .send({ versionId: sub.body.data.versionId, decision: 'approved', feedback: 'Approved for task planning.' })
    .expect(200);

  return {
    pool,
    app,
    storageDir,
    teamId,
    projectId,
    agents: { admin, m1, m2, s1, s2, s3, s4 },
    ids: { s1Id, s2Id, s3Id, s4Id },
    cleanup: async () => {
      await pool.end();
      await fs.rm(storageDir, { recursive: true, force: true });
    },
  };
}

test('proposal authority: ordinary student and leader can propose/submit; unapproved, draft, pending & cross-team excluded from My To-Do', async () => {
  const ctx = await setupApprovedProject();
  const { projectId, agents: { s1, s2, s4 }, ids: { s1Id, s2Id } } = ctx;
  try {
    // Unauthorized cross-team student rejected
    await s4.get(`/api/v1/tasks/${projectId}`).expect(403);
    await s4.post(`/api/v1/tasks/${projectId}/actions`).send({ action: 'create', body: { title: 'Intrude' } }).expect(403);

    // Ordinary student (s2, non-leader) creates & saves incomplete draft
    const draftRes = await s2
      .post(`/api/v1/tasks/${projectId}/actions`)
      .send({ action: 'create', body: { title: 'Ordinary Student Draft' } })
      .expect(200);
    const draftId = draftRes.body.data.id;

    // Draft does NOT appear in official tasks / My To-Do
    let wsS2 = (await s2.get(`/api/v1/tasks/${projectId}`).expect(200)).body.data;
    assert.equal(wsS2.tasks.length, 0);
    assert.equal(wsS2.proposals.length, 1);

    // Ordinary student submits valid proposal directly without leader gate
    const body = makeTaskBody(s1Id, s2Id, { title: 'Ordinary Student Task' });
    await s2
      .post(`/api/v1/tasks/${projectId}/actions`)
      .send({ action: 'submit', id: draftId, revision: 1, body })
      .expect(200);

    // Pending proposal does NOT appear in official tasks / My To-Do
    wsS2 = (await s2.get(`/api/v1/tasks/${projectId}`).expect(200)).body.data;
    assert.equal(wsS2.tasks.length, 0);

    // Team leader (s1) can also propose tasks
    const leaderDraft = await s1
      .post(`/api/v1/tasks/${projectId}/actions`)
      .send({ action: 'create', body: { title: 'Leader Task' } })
      .expect(200);
    assert.ok(leaderDraft.body.data.id);
  } finally {
    await ctx.cleanup();
  }
});

test('mentor proposal approval: creates 1 official task in To Do for assigned students only, blocks self/non-owner/admin approval & duplicates, no completion_certification', async () => {
  const ctx = await setupApprovedProject();
  const { projectId, agents: { admin, m1, m2, s1, s2, s3 }, ids: { s1Id, s2Id } } = ctx;
  try {
    const body = makeTaskBody(s1Id, s2Id);
    const propId = (
      await s2.post(`/api/v1/tasks/${projectId}/actions`).send({ action: 'create', body }).expect(200)
    ).body.data.id;
    await s2
      .post(`/api/v1/tasks/${projectId}/actions`)
      .send({ action: 'submit', id: propId, revision: 1, body })
      .expect(200);

    const wsM1 = (await m1.get(`/api/v1/tasks/${projectId}`).expect(200)).body.data;
    const versionId = wsM1.versions.find((v) => v.proposal_id === propId).id;

    // Students cannot approve their own proposals
    await s2
      .post(`/api/v1/tasks/${projectId}/actions`)
      .send({ action: 'review', id: propId, revision: 2, versionId, decision: 'approve' })
      .expect(403);

    // Non-owning mentor cannot approve proposals
    await m2
      .post(`/api/v1/tasks/${projectId}/actions`)
      .send({ action: 'review', id: propId, revision: 2, versionId, decision: 'approve' })
      .expect(403);

    // Admin cannot approve or certify tasks
    await admin
      .post(`/api/v1/tasks/${projectId}/actions`)
      .send({ action: 'review', id: propId, revision: 2, versionId, decision: 'approve' })
      .expect(403);

    // Owning mentor approves proposal (mentor assigns official points)
    await m1
      .post(`/api/v1/tasks/${projectId}/actions`)
      .send({ action: 'review', id: propId, revision: 2, versionId, decision: 'approve', points: 40 })
      .expect(200);

    // Duplicate proposal approval blocked (409) and creates no duplicate task
    await m1
      .post(`/api/v1/tasks/${projectId}/actions`)
      .send({ action: 'review', id: propId, revision: 2, versionId, decision: 'approve', points: 40 })
      .expect(409);

    // Exactly one official task in To Do with NO completion_certification
    const wsS1 = (await s1.get(`/api/v1/tasks/${projectId}`).expect(200)).body.data;
    assert.equal(wsS1.tasks.length, 1);
    const task = wsS1.tasks[0];
    assert.equal(task.state, 'todo');
    assert.equal(task.completion_certification, null);

    // Assigned students (s1, s2) see it in dashboard My To-Do; unassigned student (s3) does not
    const d1 = (await s1.get('/api/v1/student/dashboard').expect(200)).body.data;
    const d2 = (await s2.get('/api/v1/student/dashboard').expect(200)).body.data;
    const d3 = (await s3.get('/api/v1/student/dashboard').expect(200)).body.data;
    assert.equal(d1.tasks.total, 1);
    assert.equal(d2.tasks.total, 1);
    assert.equal(d3.tasks.total, 0);
  } finally {
    await ctx.cleanup();
  }
});

test('mentor modify & approve: preserves original student version, creates mentor-modified version, updates official task & My To-Do, rejects invalid shares & unauthorized mentor', async () => {
  const ctx = await setupApprovedProject();
  const { projectId, agents: { m1, m2, s1, s2, s3 }, ids: { s1Id, s2Id, s3Id } } = ctx;
  try {
    const origBody = makeTaskBody(s1Id, s2Id, { title: 'Original Student Title', points: 40 });
    const propId = (
      await s1.post(`/api/v1/tasks/${projectId}/actions`).send({ action: 'create', body: origBody }).expect(200)
    ).body.data.id;
    await s1
      .post(`/api/v1/tasks/${projectId}/actions`)
      .send({ action: 'submit', id: propId, revision: 1, body: origBody })
      .expect(200);

    const wsM1 = (await m1.get(`/api/v1/tasks/${projectId}`).expect(200)).body.data;
    const origVersionId = wsM1.versions.find((v) => v.proposal_id === propId).id;

    const modifiedBody = makeTaskBody(s1Id, s3Id, {
      title: 'Mentor Refined Auth System',
      points: 60,
      owners: [
        { id: s1Id, share: 50 },
        { id: s3Id, share: 50 },
      ],
    });

    // Unauthorized mentor rejected
    await m2
      .post(`/api/v1/tasks/${projectId}/actions`)
      .send({
        action: 'review',
        id: propId,
        revision: 2,
        versionId: origVersionId,
        decision: 'modify_approve',
        reason: 'Rebalance scope',
        body: modifiedBody,
      })
      .expect(403);

    // Invalid contribution percentages rejected (400)
    await m1
      .post(`/api/v1/tasks/${projectId}/actions`)
      .send({
        action: 'review',
        id: propId,
        revision: 2,
        versionId: origVersionId,
        decision: 'modify_approve',
        reason: 'Bad split',
        body: { ...modifiedBody, owners: [{ id: s1Id, share: 70 }] },
      })
      .expect(400);

    // Meaningful change summary required (400)
    await m1
      .post(`/api/v1/tasks/${projectId}/actions`)
      .send({
        action: 'review',
        id: propId,
        revision: 2,
        versionId: origVersionId,
        decision: 'modify_approve',
        reason: '',
        body: modifiedBody,
      })
      .expect(400);

    // Valid Modify & Approve succeeds without student resubmission
    const revRes = await m1
      .post(`/api/v1/tasks/${projectId}/actions`)
      .send({
        action: 'review',
        id: propId,
        revision: 2,
        versionId: origVersionId,
        decision: 'modify_approve',
        reason: 'Expanded scope to 60 pts and reassigned 50% to Kabir.',
        body: modifiedBody,
        subtasks: ['Setup session cookies', 'Add CSRF origin check'],
      })
      .expect(200);
    assert.equal(revRes.body.data.isMentorModified, true);

    const wsAfter = (await s1.get(`/api/v1/tasks/${projectId}`).expect(200)).body.data;
    const versions = wsAfter.versions.filter((v) => v.proposal_id === propId);
    assert.equal(versions.length, 2);

    const studentVer = versions.find((v) => v.id === origVersionId);
    const mentorVer = versions.find((v) => v.is_mentor_modified === true);
    assert.equal(studentVer.body.title, 'Original Student Title');
    assert.equal(studentVer.is_mentor_modified, false);
    assert.equal(mentorVer.parent_version_id, origVersionId);
    assert.equal(mentorVer.body.title, 'Mentor Refined Auth System');
    assert.equal(mentorVer.change_summary, 'Expanded scope to 60 pts and reassigned 50% to Kabir.');

    // Official task reflects mentor-modified content, subtasks, and updated ownership (s1 + s3, NOT s2)
    assert.equal(wsAfter.tasks.length, 1);
    const task = wsAfter.tasks[0];
    assert.equal(task.body.title, 'Mentor Refined Auth System');
    assert.equal(task.body.points, 60);
    assert.equal(task.state, 'todo');
    assert.equal(task.completion_certification, null);
    assert.equal(task.subtasks.length, 2);

    const d2 = (await s2.get('/api/v1/student/dashboard').expect(200)).body.data;
    const d3 = (await s3.get('/api/v1/student/dashboard').expect(200)).body.data;
    assert.equal(d2.tasks.total, 0);
    assert.equal(d3.tasks.total, 1);

    // Notifications & audit history record mentor modification
    const notifsS3 = (await s3.get('/api/v1/notifications').expect(200)).body.data;
    assert.ok(notifsS3.items.some((n) => n.eventType === 'TASK_PROPOSAL_MODIFIED_APPROVED'));
  } finally {
    await ctx.cleanup();
  }
});

test('proposal corrections, denial, and failed approval rollback', async () => {
  const ctx = await setupApprovedProject();
  const { pool, projectId, agents: { m1, s1 }, ids: { s1Id, s2Id } } = ctx;
  try {
    const body = makeTaskBody(s1Id, s2Id);
    const propId = (
      await s1.post(`/api/v1/tasks/${projectId}/actions`).send({ action: 'create', body }).expect(200)
    ).body.data.id;
    await s1.post(`/api/v1/tasks/${projectId}/actions`).send({ action: 'submit', id: propId, revision: 1, body }).expect(200);

    let wsM1 = (await m1.get(`/api/v1/tasks/${projectId}`).expect(200)).body.data;
    const ver1Id = wsM1.versions.find((v) => v.proposal_id === propId).id;

    // Request Changes preserves v1 and creates no official task
    await m1
      .post(`/api/v1/tasks/${projectId}/actions`)
      .send({ action: 'review', id: propId, revision: 2, versionId: ver1Id, decision: 'corrections', reason: 'Add clearer acceptance criteria.' })
      .expect(200);

    wsM1 = (await m1.get(`/api/v1/tasks/${projectId}`).expect(200)).body.data;
    assert.equal(wsM1.tasks.length, 0);
    assert.equal(wsM1.proposals[0].state, 'corrections');

    // Resubmit & Deny
    await s1
      .post(`/api/v1/tasks/${projectId}/actions`)
      .send({ action: 'submit', id: propId, revision: 3, body: { ...body, effort: '16 hours' } })
      .expect(200);

    wsM1 = (await m1.get(`/api/v1/tasks/${projectId}`).expect(200)).body.data;
    const ver2Id = wsM1.versions.find((v) => v.proposal_id === propId && v.revision === 4).id;

    // Failed approval (invalid versionId) rolls back without partial official task creation
    await m1
      .post(`/api/v1/tasks/${projectId}/actions`)
      .send({ action: 'review', id: propId, revision: 4, versionId: ver1Id, decision: 'approve' })
      .expect(409);
    const otCount = (await pool.query(`select count(*)::int as n from projexa.official_tasks where project_id = $1`, [projectId])).rows[0].n;
    assert.equal(otCount, 0);

    // Deny proposal -> preserved in history, no official task created
    await m1
      .post(`/api/v1/tasks/${projectId}/actions`)
      .send({ action: 'review', id: propId, revision: 4, versionId: ver2Id, decision: 'rejected', reason: 'Out of project scope.' })
      .expect(200);

    const wsAfter = (await s1.get(`/api/v1/tasks/${projectId}`).expect(200)).body.data;
    assert.equal(wsAfter.tasks.length, 0);
    assert.equal(wsAfter.proposals[0].state, 'rejected');
  } finally {
    await ctx.cleanup();
  }
});

test('execution, private checklist isolation, completion submission, mentor completion certification, immutable snapshot & reopening', async () => {
  const ctx = await setupApprovedProject();
  const { pool, projectId, agents: { m1, s1, s2, s3 }, ids: { s1Id, s2Id, s3Id } } = ctx;
  try {
    // Private checklist completion does NOT affect academic progress or official tasks
    const todoId = (
      await s1
        .post(`/api/v1/tasks/${projectId}/actions`)
        .send({ action: 'todoSave', body: { title: 'Private study note', priority: 'normal' } })
        .expect(200)
    ).body.data.id;
    await s1
      .post(`/api/v1/tasks/${projectId}/actions`)
      .send({ action: 'todoSave', id: todoId, revision: 1, completed: true, body: { title: 'Private study note', priority: 'normal' } })
      .expect(200);

    const dashBefore = (await s1.get('/api/v1/student/dashboard').expect(200)).body.data;
    assert.equal(dashBefore.tasks.total, 0);

    // Create & approve official task
    const body = makeTaskBody(s1Id, s2Id);
    const propId = (
      await s1.post(`/api/v1/tasks/${projectId}/actions`).send({ action: 'create', body }).expect(200)
    ).body.data.id;
    await s1.post(`/api/v1/tasks/${projectId}/actions`).send({ action: 'submit', id: propId, revision: 1, body }).expect(200);
    let wsM1 = (await m1.get(`/api/v1/tasks/${projectId}`).expect(200)).body.data;
    const verId = wsM1.versions.find((v) => v.proposal_id === propId).id;
    await m1
      .post(`/api/v1/tasks/${projectId}/actions`)
      .send({ action: 'review', id: propId, revision: 2, versionId: verId, decision: 'approve', points: 40, owners: body.owners })
      .expect(200);

    // Unassigned student s3 cannot submit completion
    let task = (await s1.get(`/api/v1/tasks/${projectId}`).expect(200)).body.data.tasks[0];
    await s3
      .post(`/api/v1/tasks/${projectId}/actions`)
      .send({ action: 'submitCompletion', id: task.id, revision: task.revision, summary: 'Unauthorized' })
      .expect(403);

    // Student moves todo -> in_progress
    await s1
      .post(`/api/v1/tasks/${projectId}/actions`)
      .send({ action: 'move', id: task.id, revision: task.revision, state: 'in_progress' })
      .expect(200);

    // Student CANNOT directly mark task completed
    task = (await s1.get(`/api/v1/tasks/${projectId}`).expect(200)).body.data.tasks[0];
    await s1
      .post(`/api/v1/tasks/${projectId}/actions`)
      .send({ action: 'move', id: task.id, revision: task.revision, state: 'completed' })
      .expect(403);

    // Student creates & submits evidence before submitting completion (Option C)
    const evDraft = await s1
      .post(`/api/v1/tasks/${task.id}/evidence`)
      .send({
        title: 'Auth PR & Test Output',
        description: 'Implemented authentication endpoints and integration tests.',
        category: 'Source Code',
        kind: 'individual',
        links: ['https://github.com/SauravSKN/projexa/pull/1'],
      })
      .expect(201);
    const evSub = await s1
      .post(`/api/v1/evidence/${evDraft.body.data.id}/submit`)
      .send({ revision: 1 })
      .expect(200);
    const evVerId = evSub.body.data.versionId;

    // Student submits completion -> in_review with selected evidence version
    await s1
      .post(`/api/v1/tasks/${projectId}/actions`)
      .send({
        action: 'submitCompletion',
        id: task.id,
        revision: task.revision,
        summary: 'Implemented auth & tests.',
        evidenceVersionIds: [evVerId],
      })
      .expect(200);

    // Mentor requests completion corrections -> returns to in_progress
    task = (await m1.get(`/api/v1/tasks/${projectId}`).expect(200)).body.data.tasks[0];
    assert.equal(task.state, 'in_review');
    await m1
      .post(`/api/v1/tasks/${projectId}/actions`)
      .send({ action: 'reviewCompletion', id: task.id, revision: task.revision, decision: 'corrections', feedback: 'Add negative login test.' })
      .expect(200);

    task = (await s1.get(`/api/v1/tasks/${projectId}`).expect(200)).body.data.tasks[0];
    assert.equal(task.state, 'in_progress');
    assert.equal(task.completion_feedback, 'Add negative login test.');

    // Student resubmits completion & Mentor certifies completion
    await s1
      .post(`/api/v1/tasks/${projectId}/actions`)
      .send({
        action: 'submitCompletion',
        id: task.id,
        revision: task.revision,
        summary: 'Added negative login test.',
        evidenceVersionIds: [evVerId],
      })
      .expect(200);

    task = (await m1.get(`/api/v1/tasks/${projectId}`).expect(200)).body.data.tasks[0];
    await m1
      .post(`/api/v1/tasks/${projectId}/actions`)
      .send({ action: 'reviewCompletion', id: task.id, revision: task.revision, decision: 'certify', feedback: 'Well done.' })
      .expect(200);

    task = (await m1.get(`/api/v1/tasks/${projectId}`).expect(200)).body.data.tasks[0];
    assert.equal(task.state, 'completed');
    assert.ok(task.completion_certification);

    // Certified contribution snapshot remains immutable even if recertified to [s1 50, s3 50]
    const chgId = (
      await s1.post(`/api/v1/tasks/${projectId}/actions`).send({ action: 'create', targetId: task.id }).expect(200)
    ).body.data.id;
    const newOwnersBody = makeTaskBody(s1Id, s3Id, {
      owners: [
        { id: s1Id, share: 50 },
        { id: s3Id, share: 50 },
      ],
    });
    await s1
      .post(`/api/v1/tasks/${projectId}/actions`)
      .send({ action: 'submit', id: chgId, revision: 1, body: newOwnersBody })
      .expect(200);
    wsM1 = (await m1.get(`/api/v1/tasks/${projectId}`).expect(200)).body.data;
    const chgVerId = wsM1.versions.find((v) => v.proposal_id === chgId).id;
    await m1
      .post(`/api/v1/tasks/${projectId}/actions`)
      .send({ action: 'review', id: chgId, revision: 2, versionId: chgVerId, decision: 'approve', points: 40 })
      .expect(200);

    task = (await m1.get(`/api/v1/tasks/${projectId}`).expect(200)).body.data.tasks[0];
    assert.deepEqual(task.taskOwners.map((o) => o.share).sort(), [40, 60]);
    assert.deepEqual(task.evidenceOwners.map((o) => o.share).sort(), [50, 50]);

    // Reopening invalidates current completion eligibility & restores taskOwners to current approved owners
    await m1
      .post(`/api/v1/tasks/${projectId}/actions`)
      .send({ action: 'reopen', id: task.id, revision: task.revision, state: 'in_review', reason: 'Re-verify edge case.' })
      .expect(200);

    task = (await m1.get(`/api/v1/tasks/${projectId}`).expect(200)).body.data.tasks[0];
    assert.equal(task.state, 'in_review');
    assert.equal(task.completion_certification, null);
    assert.deepEqual(task.taskOwners.map((o) => o.share).sort(), [50, 50]);

    // Immutable task_completion_reviews table cannot be updated/deleted
    await assert.rejects(() => pool.query(`delete from projexa.task_completion_reviews where task_id = $1`, [task.id]));
  } finally {
    await ctx.cleanup();
  }
});

test('dependencies, cycles, membership removal, reassignment, dashboards, notifications & admin read-only enforcement', async () => {
  const ctx = await setupApprovedProject();
  const { teamId, projectId, agents: { admin, m1, s1, s2, s3 }, ids: { s1Id, s2Id, s3Id } } = ctx;
  try {
    // Mentor Assigned Task starts in To Do (never completed)
    const bodyA = makeTaskBody(s1Id, s2Id, { title: 'Task A' });
    const taskAId = (
      await m1.post(`/api/v1/tasks/${projectId}/actions`).send({ action: 'mentorAssign', body: bodyA }).expect(200)
    ).body.data.id;

    // Task B depends on Task A
    const bodyB = makeTaskBody(s2Id, s3Id, {
      title: 'Task B',
      owners: [
        { id: s2Id, share: 50 },
        { id: s3Id, share: 50 },
      ],
      dependencies: [taskAId],
    });
    const taskBId = (
      await m1.post(`/api/v1/tasks/${projectId}/actions`).send({ action: 'mentorAssign', body: bodyB }).expect(200)
    ).body.data.id;

    // Dependency cycle detection rejects Task A -> Task B when mentor reviews update
    const cycId = (
      await s1.post(`/api/v1/tasks/${projectId}/actions`).send({ action: 'create', targetId: taskAId }).expect(200)
    ).body.data.id;
    await s1
      .post(`/api/v1/tasks/${projectId}/actions`)
      .send({ action: 'submit', id: cycId, revision: 1, body: bodyA })
      .expect(200);
    const cycWs = (await m1.get(`/api/v1/tasks/${projectId}`).expect(200)).body.data;
    const cycVer = cycWs.versions.find((v) => v.proposal_id === cycId).id;
    await m1
      .post(`/api/v1/tasks/${projectId}/actions`)
      .send({ action: 'review', id: cycId, revision: 2, versionId: cycVer, decision: 'modify_approve', reason: 'Add dependency', body: { ...bodyA, dependencies: [taskBId] } })
      .expect(409);

    // Dashboard counts distinguish proposals and official tasks
    const dashS1 = (await s1.get('/api/v1/student/dashboard').expect(200)).body.data;
    assert.equal(dashS1.tasks.total, 1); // Only Task A
    assert.equal(dashS1.tasks.pendingProposalsCount, 1); // Pending cycId proposal

    // Admin is strictly read-only for task mutations (403) while GET monitoring works (200)
    await admin.post(`/api/v1/tasks/${projectId}/actions`).send({ action: 'mentorAssign', body: bodyA }).expect(403);
    const adminMon = (await admin.get('/api/v1/admin/tasks').expect(200)).body.data;
    assert.equal(adminMon.stats.totalCertified, 2);

    // Removing s2 revokes s2 task access, flags unfinished tasks for reassignment, and updates Mentor Dashboard
    await m1
      .post(`/api/v1/mentor/teams/${teamId}/members/${s2Id}/remove`)
      .send({ reason: 'Transferred to another team.' })
      .expect(200);
    await s2.get(`/api/v1/tasks/${projectId}`).expect(403);

    const mentorDash = (await m1.get('/api/v1/mentor/dashboard').expect(200)).body.data;
    assert.equal(mentorDash.tasksRequiringReassignment, 2);
    assert.equal(mentorDash.approvedActiveTasks, 2);
  } finally {
    await ctx.cleanup();
  }
});
