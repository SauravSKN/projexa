import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { ensureDevSeed } from '../src/devSeed.js';
import { runDemoSeed } from '../src/demoSeed.js';
import { loadConfig } from '../src/infrastructure/config.js';
import { applyMigrations, createPglitePool } from '../src/infrastructure/db.js';
import { createLocalStorage } from '../src/infrastructure/storage.js';
import { createLocalIdentity } from '../src/infrastructure/supabase.js';

const PNG_BYTES = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);

async function createEnv() {
  const storageDir = path.join(os.tmpdir(), `projexa-stab-store-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  const pool = await createPglitePool(path.join(storageDir, 'pgdata'));
  await applyMigrations(pool);
  const credsPath = path.join(storageDir, 'creds.json');
  await ensureDevSeed(pool, credsPath);

  const storage = createLocalStorage(path.join(storageDir, 'files'));
  const config = loadConfig();
  const identity = createLocalIdentity(pool, { outboxFile: path.join(storageDir, 'outbox.json'), webOrigin: config.webOrigin });
  const app = createApp({ pool, identity, config, storage });

  return {
    pool,
    storage,
    storageDir,
    app,
    async cleanup() {
      await fs.rm(storageDir, { recursive: true, force: true }).catch(() => {});
      await pool.end().catch(() => {});
    },
  };
}

async function login(app, email, password) {
  const agent = request.agent(app);
  await agent.post('/api/v1/auth/login').send({ email, password }).expect(200);
  return agent;
}

async function acceptInvite(agent, leadershipWillingness = 'yes') {
  const t = await agent.get('/api/v1/student/team').expect(200);
  const invId = t.body.data.invitations.find((i) => i.state === 'pending').id;
  await agent
    .post(`/api/v1/student/invitations/${invId}/respond`)
    .send({ decision: 'accepted', leadershipWillingness, preferredResponsibilities: ['Backend Development'] })
    .expect(200);
}

test('Regression: uuid = text parameter typing in tasks, evidence, dashboard, and teams returns 200 across roles', async () => {
  const env = await createEnv();
  try {
    const s3 = await login(env.app, 'student3@projexa.local', 'StudentDev!2026#Change');
    const m1 = await login(env.app, 'mentor1@projexa.local', 'MentorDev!2026#Change');
    const admin = await login(env.app, 'admin@projexa.local', 'AdminDev!2026#Change');

    await s3.get('/api/v1/tasks').expect(200);
    await s3.get('/api/v1/evidence').expect(200);
    await s3.get('/api/v1/student/dashboard').expect(200);
    await s3.get('/api/v1/student/team').expect(200);

    await m1.get('/api/v1/tasks').expect(200);
    await m1.get('/api/v1/evidence').expect(200);
    await m1.get('/api/v1/mentor/teams').expect(200);
    await m1.get('/api/v1/mentor/dashboard').expect(200);

    await admin.get('/api/v1/tasks').expect(200);
    await admin.get('/api/v1/admin/evidence').expect(200);
    await admin.get('/api/v1/admin/teams').expect(200);
  } finally {
    await env.cleanup();
  }
});

test('Graceful workspace states: unassigned, forming team, finalized team without project, and empty approved project return 200', async () => {
  const env = await createEnv();
  try {
    const s1 = await login(env.app, 'student1@projexa.local', 'StudentDev!2026#Change');
    const s2 = await login(env.app, 'student2@projexa.local', 'StudentDev!2026#Change');
    const s3 = await login(env.app, 'student3@projexa.local', 'StudentDev!2026#Change');
    const m1 = await login(env.app, 'mentor1@projexa.local', 'MentorDev!2026#Change');

    // 1. Unassigned student (s3)
    for (const url of ['/api/v1/student/dashboard', '/api/v1/tasks', '/api/v1/evidence', '/api/v1/milestones', '/api/v1/meetings', '/api/v1/progress']) {
      await s3.get(url).expect(200);
    }

    // 2. Forming team without project
    const sess = (await env.pool.query(`select id from projexa.academic_sessions where state = 'active' limit 1`)).rows[0].id;
    const profs = (await env.pool.query(`select id, email from projexa.profiles where email in ('student1@projexa.local','student2@projexa.local')`)).rows;
    const s1Id = profs.find((p) => p.email === 'student1@projexa.local').id;
    const s2Id = profs.find((p) => p.email === 'student2@projexa.local').id;
    const teamId = (await m1.post('/api/v1/mentor/teams').send({ sessionId: sess, name: 'Graceful Team', studentIds: [s1Id, s2Id] }).expect(201)).body.data.id;

    await s1.get('/api/v1/student/dashboard').expect(200);
    await s1.get('/api/v1/tasks').expect(200);

    // 3. Finalized team without project
    await acceptInvite(s1, 'yes');
    await acceptInvite(s2, 'no');
    await m1.post(`/api/v1/mentor/teams/${teamId}/leader`).send({ studentId: s1Id }).expect(200);
    await m1.post(`/api/v1/mentor/teams/${teamId}/finalize`).expect(200);

    await s1.get('/api/v1/student/dashboard').expect(200);
    await s1.get('/api/v1/tasks').expect(200);
    await s1.get('/api/v1/progress').expect(200);

    // 4. Approved project with 0 tasks, 0 evidence, 0 milestones, 0 meetings
    const projId = (
      await s1
        .put('/api/v1/student/project/draft')
        .send({
          proposal: {
            title: 'Empty Project Baseline',
            domain: 'Software Engineering',
            abstract: 'Testing graceful empty state for an approved project with zero tasks.',
            problem: 'Empty states should never throw unexpected 500 errors.',
            objectives: 'Return HTTP 200 across all workspace endpoints when empty.',
            solution: 'Safe parameterized SQL queries and null-safe projections.',
            technology: 'React, TypeScript, Node.js, PostgreSQL',
            scope: 'Unit test empty state',
            outcomes: 'Zero 500s across all student routes.',
          },
        })
        .expect(200)
    ).body.data.id;
    const verId = (await s1.post(`/api/v1/student/project/${projId}/submit`).send({ revision: 1 }).expect(200)).body.data.versionId;
    await m1.post(`/api/v1/mentor/projects/${projId}/review`).send({ versionId: verId, decision: 'approved', feedback: 'Approved' }).expect(200);

    for (const url of ['/api/v1/student/dashboard', '/api/v1/tasks', `/api/v1/tasks/${projId}`, '/api/v1/evidence', '/api/v1/milestones', '/api/v1/meetings', '/api/v1/progress']) {
      await s1.get(url).expect(200);
    }
  } finally {
    await env.cleanup();
  }
});

test('Demo seed: idempotent, preserves existing user-created team, and produces consistent progress', async () => {
  const env = await createEnv();
  try {
    // User-created forming team with student1 before seed
    const sess = (await env.pool.query(`select id from projexa.academic_sessions where state = 'active' limit 1`)).rows[0].id;
    const s1Id = (await env.pool.query(`select id from projexa.profiles where email = 'student1@projexa.local'`)).rows[0].id;
    const m1 = await login(env.app, 'mentor1@projexa.local', 'MentorDev!2026#Change');
    await m1.post('/api/v1/mentor/teams').send({ sessionId: sess, name: 'Custom User Team', studentIds: [s1Id] }).expect(201);

    await runDemoSeed(env.pool, env.storage);
    await runDemoSeed(env.pool, env.storage);

    const counts = (
      await env.pool.query(`
        select
          (select count(*)::int from projexa.teams where name = 'Custom User Team') as custom_teams,
          (select count(*)::int from projexa.official_tasks) as official_tasks,
          (select count(*)::int from projexa.evidence_items) as evidence_items,
          (select count(*)::int from projexa.milestones) as milestones,
          (select count(*)::int from projexa.meetings) as meetings
      `)
    ).rows[0];

    assert.equal(counts.custom_teams, 1);
    assert.equal(counts.official_tasks, 24);
    assert.equal(counts.evidence_items, 18);
    assert.equal(counts.milestones, 9);
    assert.equal(counts.meetings, 9);

    // Check progress consistency for demo.nexus1
    const nexus1 = await login(env.app, 'demo.nexus1@projexa.local', 'StudentDev!2026#Change');
    const prog = (await nexus1.get('/api/v1/progress').expect(200)).body.data;
    const dash = (await nexus1.get('/api/v1/student/dashboard').expect(200)).body.data;
    assert.equal(prog.individual.overallPercent, dash.progress.individual.overall);
  } finally {
    await env.cleanup();
  }
});

test('Integrated 18-step academic workflow across tasks, evidence, milestones, meetings, progress, and admin monitoring', async () => {
  const env = await createEnv();
  try {
    const admin = await login(env.app, 'admin@projexa.local', 'AdminDev!2026#Change');
    const m1 = await login(env.app, 'mentor1@projexa.local', 'MentorDev!2026#Change');
    const s1 = await login(env.app, 'student1@projexa.local', 'StudentDev!2026#Change');
    const s2 = await login(env.app, 'student2@projexa.local', 'StudentDev!2026#Change');

    const sess = (await env.pool.query(`select id from projexa.academic_sessions where state = 'active' limit 1`)).rows[0].id;
    const s1Id = (await env.pool.query(`select id from projexa.profiles where email = 'student1@projexa.local'`)).rows[0].id;
    const s2Id = (await env.pool.query(`select id from projexa.profiles where email = 'student2@projexa.local'`)).rows[0].id;

    // Setup finalized team & approved project
    const teamId = (await m1.post('/api/v1/mentor/teams').send({ sessionId: sess, name: 'Flow Team', studentIds: [s1Id, s2Id] }).expect(201)).body.data.id;
    await acceptInvite(s1, 'yes');
    await acceptInvite(s2, 'no');
    await m1.post(`/api/v1/mentor/teams/${teamId}/leader`).send({ studentId: s1Id }).expect(200);
    await m1.post(`/api/v1/mentor/teams/${teamId}/finalize`).expect(200);

    const projId = (
      await s1
        .put('/api/v1/student/project/draft')
        .send({
          proposal: {
            title: 'Flow Platform',
            domain: 'Systems',
            abstract: 'End-to-end academic workflow validation.',
            problem: 'Disconnected workflows.',
            objectives: 'Verify all 18 steps.',
            solution: 'Unified PostgreSQL + Express + React.',
            technology: 'React, Node.js, PostgreSQL',
            scope: 'Phase 03.9.1',
            outcomes: 'Verified lifecycle.',
          },
        })
        .expect(200)
    ).body.data.id;
    const pVer = (await s1.post(`/api/v1/student/project/${projId}/submit`).send({ revision: 1 }).expect(200)).body.data.versionId;
    await m1.post(`/api/v1/mentor/projects/${projId}/review`).send({ versionId: pVer, decision: 'approved', feedback: 'Approved' }).expect(200);

    // 1. Student proposes task
    const propRes = await s2
      .post(`/api/v1/tasks/${projId}/actions`)
      .send({
        action: 'create',
        body: {
          title: 'Build Auth Module',
          description: 'Session auth and RBAC',
          outcome: 'Auth tests pass',
          effort: '6 hours',
          deliverables: 'Auth routes',
          evidence: 'Test report',
          priority: 'high',
          start: '2026-12-19',
          due: '2026-12-26',
          points: 100,
          owners: [{ id: s1Id, share: 50 }, { id: s2Id, share: 50 }],
        },
      })
      .expect(200);
    const propId = propRes.body.data.id;
    await s2.post(`/api/v1/tasks/${projId}/actions`).send({ action: 'submit', id: propId, revision: 1 }).expect(200);

    // 2. Mentor requests changes
    let tWs = (await m1.get(`/api/v1/tasks/${projId}`).expect(200)).body.data;
    let ver1 = tWs.versions.find((v) => v.proposal_id === propId).id;
    await m1.post(`/api/v1/tasks/${projId}/actions`).send({ action: 'review', id: propId, revision: 2, versionId: ver1, decision: 'corrections', reason: 'Update split to 60/40' }).expect(200);

    // 3. Student updates & resubmits
    tWs = (await s2.get(`/api/v1/tasks/${projId}`).expect(200)).body.data;
    const revAfterCorr = tWs.proposals.find((p) => p.id === propId).revision;
    await s2
      .post(`/api/v1/tasks/${projId}/actions`)
      .send({
        action: 'save',
        id: propId,
        revision: revAfterCorr,
        body: {
          title: 'Build Auth Module',
          description: 'Session auth and RBAC',
          outcome: 'Auth tests pass',
          effort: '6 hours',
          deliverables: 'Auth routes',
          evidence: 'Test report',
          priority: 'high',
          start: '2026-12-19',
          due: '2026-12-26',
          points: 100,
          owners: [{ id: s1Id, share: 60 }, { id: s2Id, share: 40 }],
        },
      })
      .expect(200);
    tWs = (await s2.get(`/api/v1/tasks/${projId}`).expect(200)).body.data;
    const revAfterSave = tWs.proposals.find((p) => p.id === propId).revision;
    await s2.post(`/api/v1/tasks/${projId}/actions`).send({ action: 'submit', id: propId, revision: revAfterSave }).expect(200);

    // 4. Mentor modify & approve
    tWs = (await m1.get(`/api/v1/tasks/${projId}`).expect(200)).body.data;
    const propAfterSubmit = tWs.proposals.find((p) => p.id === propId);
    const ver2 = tWs.versions.find((v) => v.proposal_id === propId && v.revision === propAfterSubmit.revision).id;
    const taskId = (
      await m1
        .post(`/api/v1/tasks/${projId}/actions`)
        .send({
          action: 'review',
          id: propId,
          revision: propAfterSubmit.revision,
          versionId: ver2,
          decision: 'modify_approve',
          reason: 'Adjusted effort & approved',
          body: {
            title: 'Build Auth Module',
            description: 'Session auth and RBAC',
            outcome: 'Auth tests pass',
            effort: '8 hours',
            deliverables: 'Auth routes',
            evidence: 'Test report',
            priority: 'high',
            start: '2026-12-19',
            due: '2026-12-27',
            points: 100,
            owners: [{ id: s1Id, share: 60 }, { id: s2Id, share: 40 }],
          },
        })
        .expect(200)
    ).body.data.id;

    // 5. Retired milestone mutation endpoint returns 410 while task execution proceeds without milestones
    await m1
      .post(`/api/v1/milestones/${projId}/actions`)
      .send({
        action: 'mentorCreate',
        body: {
          title: 'Core Auth Milestone',
          description: 'Milestone 1',
          outcomes: 'Auth complete',
          startsOn: '2026-12-18',
          dueOn: '2026-12-29',
          position: 1,
          taskIds: [taskId],
          dependencyIds: [],
        },
      })
      .expect(410);

    // 6. Student starts task
    let task = (await s1.get(`/api/v1/tasks/${projId}`).expect(200)).body.data.tasks[0];
    await s1.post(`/api/v1/tasks/${projId}/actions`).send({ action: 'move', id: taskId, revision: task.revision, state: 'in_progress' }).expect(200);

    // 7. Student creates, uploads file, and submits collaborative evidence
    const evId = (
      await s1
        .post(`/api/v1/tasks/${taskId}/evidence`)
        .send({
          title: 'Auth PR & Diagram',
          category: 'Source Code',
          description: 'Implemented login and RBAC.',
          kind: 'collaborative',
          contributors: [s1Id, s2Id],
          links: ['https://github.com/example/projexa/pull/1'],
        })
        .expect(201)
    ).body.data.id;
    await s1
      .put(`/api/v1/evidence/${evId}/files`)
      .set('Content-Type', 'application/octet-stream')
      .set('X-Draft-Revision', '1')
      .set('X-Document-Name', 'auth-diagram.png')
      .send(PNG_BYTES)
      .expect(201);
    const evVerId = (await s1.post(`/api/v1/evidence/${evId}/submit`).send({ revision: 2 }).expect(200)).body.data.versionId;

    // 8. Mentor verifies evidence
    await m1.post(`/api/v1/evidence/${evId}/review`).send({ revision: 3, versionId: evVerId, decision: 'verified', feedback: 'Verified' }).expect(200);

    // 9. Student submits completion with selected evidence
    task = (await s1.get(`/api/v1/tasks/${projId}`).expect(200)).body.data.tasks[0];
    await s1
      .post(`/api/v1/tasks/${projId}/actions`)
      .send({ action: 'submitCompletion', id: taskId, revision: task.revision, summary: 'Auth complete', evidenceVersionIds: [evVerId] })
      .expect(200);

    // 10. Mentor certifies completion
    task = (await m1.get(`/api/v1/tasks/${projId}`).expect(200)).body.data.tasks[0];
    await m1.post(`/api/v1/tasks/${projId}/actions`).send({ action: 'reviewCompletion', id: taskId, revision: task.revision, decision: 'certify', feedback: 'Certified' }).expect(200);

    // 11. Progress & milestone updated
    let s1Prog = (await s1.get('/api/v1/progress').expect(200)).body.data;
    assert.equal(s1Prog.individual.components.task.percent, 100);
    assert.equal(s1Prog.individual.components.evidence.percent, 100);

    // 12. Mentor schedules meeting & marks attendance
    const mtgId = (
      await m1
        .post('/api/v1/meetings/actions')
        .send({
          action: 'createMeeting',
          teamId,
          body: {
            title: 'Sprint Review',
            agenda: 'Verify auth',
            meetingDate: '2026-12-10',
            startTime: '10:00',
            durationMinutes: 30,
            mode: 'offline',
            venue: 'Room 101',
            participantIds: [s1Id, s2Id],
          },
        })
        .expect(200)
    ).body.data.id;
    await m1
      .post('/api/v1/meetings/actions')
      .send({
        action: 'markAttendance',
        id: mtgId,
        description: 'Sprint review completed with attendance recorded.',
        entries: [{ studentId: s1Id, status: 'present' }, { studentId: s2Id, status: 'absent' }],
      })
      .expect(200);

    s1Prog = (await s1.get('/api/v1/progress').expect(200)).body.data;
    assert.equal(s1Prog.individual.overallPercent, 100);

    // 13. Mentor reopens task -> task completion credit invalidated while snapshots preserved
    task = (await m1.get(`/api/v1/tasks/${projId}`).expect(200)).body.data.tasks[0];
    await m1.post(`/api/v1/tasks/${projId}/actions`).send({ action: 'reopen', id: taskId, revision: task.revision, state: 'in_progress', reason: 'Add rate limiting' }).expect(200);

    const afterReopen = (await s1.get('/api/v1/progress').expect(200)).body.data;
    assert.equal(afterReopen.individual.components.task.percent, 0);
    assert.ok(afterReopen.individualHistory.length >= 2);

    // 14. Admin read-only monitoring reflects state
    const adminProg = (await admin.get('/api/v1/admin/progress').expect(200)).body.data;
    assert.ok(adminProg.items.some((t) => t.teamId === teamId));
  } finally {
    await env.cleanup();
  }
});

test('Phase 03.9.2 simplification: reason-only meeting requests, minimal task proposals, mentor-only points, no deadlines', async () => {
  const env = await createEnv();
  try {
    const m1 = await login(env.app, 'mentor1@projexa.local', 'MentorDev!2026#Change');
    const s1 = await login(env.app, 'student1@projexa.local', 'StudentDev!2026#Change');
    const s2 = await login(env.app, 'student2@projexa.local', 'StudentDev!2026#Change');

    const sess = (await env.pool.query(`select id from projexa.academic_sessions where state = 'active' limit 1`)).rows[0].id;
    const s1Id = (await env.pool.query(`select id from projexa.profiles where email = 'student1@projexa.local'`)).rows[0].id;
    const s2Id = (await env.pool.query(`select id from projexa.profiles where email = 'student2@projexa.local'`)).rows[0].id;

    const teamId = (await m1.post('/api/v1/mentor/teams').send({ sessionId: sess, name: 'Simple Team', studentIds: [s1Id, s2Id] }).expect(201)).body.data.id;
    await acceptInvite(s1, 'yes');
    await acceptInvite(s2, 'no');
    await m1.post(`/api/v1/mentor/teams/${teamId}/leader`).send({ studentId: s1Id }).expect(200);
    await m1.post(`/api/v1/mentor/teams/${teamId}/finalize`).expect(200);

    const projId = (
      await s1
        .put('/api/v1/student/project/draft')
        .send({
          proposal: {
            title: 'Simplified Workflow App',
            domain: 'Software Engineering',
            abstract: 'Testing simplified task proposals and reason-only meeting requests.',
            problem: 'Excessive required fields slow down student workflows.',
            objectives: 'Verify minimal inputs with full authorization integrity.',
            solution: 'Reason-only meeting requests and 3-field task proposals.',
            technology: 'React, Node.js, PostgreSQL',
            scope: 'Phase 03.9.2',
            outcomes: 'Clean workflow.',
          },
        })
        .expect(200)
    ).body.data.id;
    const pVer = (await s1.post(`/api/v1/student/project/${projId}/submit`).send({ revision: 1 }).expect(200)).body.data.versionId;
    await m1.post(`/api/v1/mentor/projects/${projId}/review`).send({ versionId: pVer, decision: 'approved', feedback: 'Approved' }).expect(200);

    // 1. Reason-only student meeting request + duplicate prevention + mentor schedule with optional agenda
    const reqRes = await s2
      .post('/api/v1/meetings/actions')
      .send({ action: 'createRequest', teamId, body: { reason: 'Need clarification on API endpoints.' } })
      .expect(200);
    await s2
      .post('/api/v1/meetings/actions')
      .send({ action: 'createRequest', teamId, body: { reason: 'Need clarification on API endpoints.' } })
      .expect(409);

    await m1
      .post('/api/v1/meetings/actions')
      .send({
        action: 'reviewRequest',
        id: reqRes.body.data.id,
        revision: 1,
        decision: 'modify_approve',
        reason: 'Scheduled for tomorrow morning.',
        body: {
          title: 'API Clarification Sync',
          agenda: '',
          meetingDate: '2026-12-20',
          startTime: '10:30',
          durationMinutes: 30,
          mode: 'online',
          venue: 'https://meet.google.com/abc-defg-hij',
          participantIds: [s1Id, s2Id],
        },
      })
      .expect(200);

    // 2. Minimal student task proposal (3 fields only; student-supplied points: 999 ignored)
    const tProp = await s2
      .post(`/api/v1/tasks/${projId}/actions`)
      .send({
        action: 'create',
        body: {
          title: 'Build Minimal Task',
          description: 'Implement core endpoint without deadlines.',
          owners: [s1Id, s2Id],
          points: 999,
        },
      })
      .expect(200);
    await s2.post(`/api/v1/tasks/${projId}/actions`).send({ action: 'submit', id: tProp.body.data.id, revision: 1 }).expect(200);

    const tWs = (await m1.get(`/api/v1/tasks/${projId}`).expect(200)).body.data;
    const propRow = tWs.proposals.find((p) => p.id === tProp.body.data.id);
    assert.equal(propRow.draft.points, 0); // Student cannot control official points
    assert.deepEqual(propRow.draft.owners, [{ id: s1Id, share: 50 }, { id: s2Id, share: 50 }]);

    // Mentor must supply points (1..10,000) to approve
    const verId = tWs.versions.find((v) => v.proposal_id === tProp.body.data.id).id;
    await m1
      .post(`/api/v1/tasks/${projId}/actions`)
      .send({ action: 'review', id: tProp.body.data.id, revision: 2, versionId: verId, decision: 'approve' })
      .expect(400);

    const approvedTask = await m1
      .post(`/api/v1/tasks/${projId}/actions`)
      .send({ action: 'review', id: tProp.body.data.id, revision: 2, versionId: verId, decision: 'approve', points: 50 })
      .expect(200);

    const wsAfter = (await s2.get(`/api/v1/tasks/${projId}`).expect(200)).body.data;
    const official = wsAfter.tasks.find((t) => t.id === approvedTask.body.data.id);
    assert.equal(official.body.points, 50);
    assert.equal(official.body.due, '');
    assert.equal(official.state, 'todo');
  } finally {
    await env.cleanup();
  }
});
