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

async function login(app, email, password) {
  const agent = request.agent(app);
  await agent.post('/api/v1/auth/login').send({ email, password }).expect(200);
  return agent;
}

async function setupTaskEnv() {
  const storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'projexa-p813-'));
  const pool = await createPglitePool(path.join(storageDir, 'pgdata'));
  await applyMigrations(pool);
  await ensureDevSeed(pool, path.join(storageDir, 'creds.json'));

  const storage = createLocalStorage(path.join(storageDir, 'files'));
  const config = loadConfig({ NODE_ENV: 'test', WEB_ORIGIN: 'http://localhost:5173' });
  const identity = createLocalIdentity(pool, { outboxFile: path.join(storageDir, 'outbox.json'), webOrigin: config.webOrigin });
  const app = createApp({ pool, identity, config, storage });

  const m1 = await login(app, 'mentor1@projexa.local', 'MentorDev!2026#Change');
  const s1 = await login(app, 'student1@projexa.local', 'StudentDev!2026#Change');
  const s2 = await login(app, 'student2@projexa.local', 'StudentDev!2026#Change');
  const s3 = await login(app, 'student3@projexa.local', 'StudentDev!2026#Change');
  const dir = (await m1.get('/api/v1/mentor/directory').expect(200)).body.data;
  const sessionId = dir.sessions[0].id;
  const s1Id = dir.items.find((i) => i.email === 'student1@projexa.local').id;
  const s2Id = dir.items.find((i) => i.email === 'student2@projexa.local').id;
  const s3Id = dir.items.find((i) => i.email === 'student3@projexa.local').id;

  const teamId = (await m1.post('/api/v1/mentor/teams').send({
    sessionId,
    name: 'P813 Simplified Tasks Team',
    studentIds: [s1Id, s2Id, s3Id],
  }).expect(201)).body.data.id;

  for (const [st, will] of [[s1, 'yes'], [s2, 'no'], [s3, 'maybe']]) {
    const invId = (await st.get('/api/v1/student/team').expect(200)).body.data.invitations[0].id;
    await st.post(`/api/v1/student/invitations/${invId}/respond`).send({
      decision: 'accepted',
      leadershipWillingness: will,
      preferredResponsibilities: ['Backend Development'],
    }).expect(200);
  }
  await m1.post(`/api/v1/mentor/teams/${teamId}/leader`).send({ studentId: s1Id }).expect(200);
  await m1.post(`/api/v1/mentor/teams/${teamId}/finalize`).send({}).expect(200);

  const draft = (await s1.put('/api/v1/student/project/draft').send({
    proposal: {
      title: 'P813 Task Simplification Project',
      domain: 'Software Engineering',
      abstract: 'Testing direct task proposal submission, mentor point allocation, and notifications.',
      problem: 'Multi-step draft-then-submit slowed down student proposals.',
      objectives: 'Provide direct submission and unified mentor approval.',
      solution: 'Atomic createAndSubmit and custom percentage allocation.',
      technology: 'React, Node.js, PostgreSQL',
      scope: 'Phase 08.1.3',
      outcomes: 'Clean 4-tab student and 3-tab mentor workspace.',
    },
  }).expect(200)).body.data;
  const projId = draft.id;
  const sub = (await s1.post(`/api/v1/student/project/${projId}/submit`).send({ revision: 1 }).expect(200)).body.data;
  await m1.post(`/api/v1/mentor/projects/${projId}/review`).send({ versionId: sub.versionId, decision: 'approved', feedback: 'Approved' }).expect(200);

  return { storageDir, pool, m1, s1, s2, s3, s1Id, s2Id, s3Id, projId };
}

test('Phase 08.1.3: Direct task proposal submit, duplicate check, notifications, and custom 50/30/20 allocation', async () => {
  const ctx = await setupTaskEnv();
  try {
    const { pool, m1, s1, s2, s3, s1Id, s2Id, s3Id, projId } = ctx;

    // 1. Saving a draft generates NO proposal notifications
    await s1.post(`/api/v1/tasks/${projId}/actions`).send({
      action: 'create',
      body: { title: 'Draft Only Task', description: 'Saved draft without submission', owners: [{ id: s1Id }] },
    }).expect(200);
    const mentorNotifsBefore = (await m1.get('/api/v1/notifications').expect(200)).body.data.items;
    assert.equal(mentorNotifsBefore.filter((n) => n.eventType === 'TASK_PROPOSAL_SUBMITTED').length, 0);

    // 2. Direct createAndSubmit creates submitted proposal, notifies mentor & other active teammates (not submitter)
    const directRes = (await s1.post(`/api/v1/tasks/${projId}/actions`).send({
      action: 'createAndSubmit',
      body: {
        title: 'Build Auth & API',
        description: 'Implement API endpoints and test coverage.',
        owners: [{ id: s1Id }, { id: s2Id }],
      },
    }).expect(200)).body.data;
    assert.equal(directRes.state, 'submitted');

    // Duplicate pending submission with identical title is rejected (409)
    await s2.post(`/api/v1/tasks/${projId}/actions`).send({
      action: 'createAndSubmit',
      body: { title: 'Build Auth & API', description: 'Duplicate', owners: [{ id: s2Id }] },
    }).expect(409);

    // Unapproved proposal must NOT appear in official tasks
    let wsS1 = (await s1.get(`/api/v1/tasks/${projId}`).expect(200)).body.data;
    assert.equal(wsS1.tasks.length, 0);

    // Verify notifications: Mentor, s2, and s3 notified; s1 (submitter) NOT self-notified
    const mNotifs = (await m1.get('/api/v1/notifications').expect(200)).body.data.items;
    const s1Notifs = (await s1.get('/api/v1/notifications').expect(200)).body.data.items;
    const s2Notifs = (await s2.get('/api/v1/notifications').expect(200)).body.data.items;
    const s3Notifs = (await s3.get('/api/v1/notifications').expect(200)).body.data.items;
    assert.equal(mNotifs.filter((n) => n.eventType === 'TASK_PROPOSAL_SUBMITTED').length, 1);
    assert.equal(s1Notifs.filter((n) => n.eventType === 'TASK_PROPOSAL_SUBMITTED').length, 0, 'Submitter must not self-notify');
    assert.equal(s2Notifs.filter((n) => n.eventType === 'TASK_PROPOSAL_SUBMITTED').length, 1);
    assert.equal(s3Notifs.filter((n) => n.eventType === 'TASK_PROPOSAL_SUBMITTED').length, 1);

    // 3. Mentor approves with custom unequal 50/30/20 allocation (100 pts) via modify_approve
    const wsM1 = (await m1.get(`/api/v1/tasks/${projId}`).expect(200)).body.data;
    const prop = wsM1.proposals.find((p) => p.id === directRes.id);
    const verId = wsM1.versions.find((v) => v.proposal_id === prop.id && v.revision === prop.revision).id;

    // Invalid allocation (sum != 100) rejected (400)
    await m1.post(`/api/v1/tasks/${projId}/actions`).send({
      action: 'review',
      id: prop.id,
      revision: prop.revision,
      versionId: verId,
      decision: 'modify_approve',
      reason: 'Adjusted owners and points',
      body: {
        title: 'Build Auth & API',
        description: 'Implement API endpoints and test coverage.',
        points: 100,
        owners: [{ id: s1Id, share: 50 }, { id: s2Id, share: 40 }],
      },
    }).expect(400);

    // Student cannot approve proposals (403)
    await s1.post(`/api/v1/tasks/${projId}/actions`).send({
      action: 'review',
      id: prop.id,
      revision: prop.revision,
      versionId: verId,
      decision: 'approve',
      points: 100,
    }).expect(403);

    // Valid custom 50/30/20 mentor approval succeeds
    await m1.post(`/api/v1/tasks/${projId}/actions`).send({
      action: 'review',
      id: prop.id,
      revision: prop.revision,
      versionId: verId,
      decision: 'modify_approve',
      reason: 'Assigned 50/30/20 custom workload across all 3 members.',
      body: {
        title: 'Build Auth & API',
        description: 'Implement API endpoints and test coverage.',
        points: 100,
        owners: [{ id: s1Id, share: 50 }, { id: s2Id, share: 30 }, { id: s3Id, share: 20 }],
      },
    }).expect(200);

    // Official task created in To Do with 50/30/20 shares and immutable original + mentor-modified versions
    wsS1 = (await s1.get(`/api/v1/tasks/${projId}`).expect(200)).body.data;
    assert.equal(wsS1.tasks.length, 1);
    assert.equal(wsS1.tasks[0].state, 'todo');
    assert.equal(wsS1.tasks[0].body.points, 100);
    assert.deepEqual(wsS1.tasks[0].taskOwners.map((o) => o.share).sort((a, b) => b - a), [50, 30, 20]);

    const vers = (await pool.query(`select revision, is_mentor_modified from projexa.task_versions where proposal_id = $1 order by revision asc`, [prop.id])).rows;
    assert.equal(vers.length, 2);
    assert.equal(vers[0].is_mentor_modified, false);
    assert.equal(vers[1].is_mentor_modified, true);
  } finally {
    await ctx.pool.end();
    await fs.rm(ctx.storageDir, { recursive: true, force: true });
  }
});
