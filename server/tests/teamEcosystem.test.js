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

async function setup() {
  const pool = await createPglitePool();
  await applyMigrations(pool);
  await ensureDevSeed(pool);
  const storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'projexa-eco-test-'));
  const storage = createLocalStorage(storageDir);
  const config = loadConfig({ NODE_ENV: 'test', WEB_ORIGIN: 'http://localhost:5173' });
  const identity = createLocalIdentity(pool);
  const app = createApp({ pool, identity, config, storage });
  return { pool, app, storageDir };
}

async function loginAgent(app, email, password) {
  const agent = request.agent(app);
  await agent.post('/api/v1/auth/login').send({ email, password }).expect(200);
  return agent;
}

test('profile general responsibility preferences, completion %, directory stats, leadership filter, and currentTeam', async () => {
  const { pool, app, storageDir } = await setup();
  try {
    const m1 = await loginAgent(app, 'mentor1@projexa.local', 'MentorDev!2026#Change');
    const s1 = await loginAgent(app, 'student1@projexa.local', 'StudentDev!2026#Change');

    // Empty profile has 0% completion (8 optional sections; avatar is excluded)
    const emptyProf = await s1.get('/api/v1/me/profile').expect(200);
    assert.equal(emptyProf.body.data.studentProfile.completion.percentage, 0);
    assert.equal(emptyProf.body.data.studentProfile.completion.missingSections.length, 7);

    // Save 4 of 7 sections (including mandatory mobileNumber) -> 57%
    const updatedProf = await s1
      .patch('/api/v1/me/profile')
      .send({
        mobileNumber: '+91 9876543210',
        skills: ['PostgreSQL', 'TypeScript'],
        leadershipPreference: 'prefer_leader',
        preferredResponsibilities: ['Backend Development', 'Database Management'],
      })
      .expect(200);
    assert.deepEqual(updatedProf.body.data.studentProfile.preferredResponsibilities, [
      'Backend Development',
      'Database Management',
    ]);
    assert.equal(updatedProf.body.data.studentProfile.completion.percentage, 57);

    // Complete all 7 sections without uploading an avatar -> 100%
    const fullNoAvatar = await s1
      .patch('/api/v1/me/profile')
      .send({
        experience: 'Built full-stack academic apps.',
        interests: 'Distributed databases',
        professionalLinks: ['https://github.com/aarav-dev', 'https://aarav.example.com'],
      })
      .expect(200);
    assert.equal(fullNoAvatar.body.data.studentProfile.hasAvatar, false);
    assert.equal(fullNoAvatar.body.data.studentProfile.completion.percentage, 100);
    assert.equal(fullNoAvatar.body.data.studentProfile.completion.missingSections.length, 0);

    // Uploading or removing an avatar does not change completion percentage
    const pngBytes = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    ]);
    const withAvatar = await s1
      .put('/api/v1/me/profile/avatar')
      .set('Content-Type', 'image/png')
      .send(pngBytes)
      .expect(200);
    assert.equal(withAvatar.body.data.studentProfile.hasAvatar, true);
    assert.equal(withAvatar.body.data.studentProfile.completion.percentage, 100);

    const afterDelete = await s1.delete('/api/v1/me/profile/avatar').expect(200);
    assert.equal(afterDelete.body.data.studentProfile.hasAvatar, false);
    assert.equal(afterDelete.body.data.studentProfile.completion.percentage, 100);

    // Directory stats and leadership filter
    const dirAll = await m1.get('/api/v1/mentor/directory').expect(200);
    assert.equal(dirAll.body.data.stats.total, 4);
    assert.equal(dirAll.body.data.stats.available, 4);

    const dirLeaders = await m1.get('/api/v1/mentor/directory?leadership=yes').expect(200);
    assert.equal(dirLeaders.body.data.total, 1);
    assert.equal(dirLeaders.body.data.items[0].email, 'student1@projexa.local');
  } finally {
    await pool.end();
    await fs.rm(storageDir, { recursive: true, force: true });
  }
});

test('team rename, reminder cooldown, teammate profile access, student requests, notification categories, and admin monitoring/audit', async () => {
  const { pool, app, storageDir } = await setup();
  try {
    const admin = await loginAgent(app, 'admin@projexa.local', 'AdminDev!2026#Change');
    const m1 = await loginAgent(app, 'mentor1@projexa.local', 'MentorDev!2026#Change');
    const s1 = await loginAgent(app, 'student1@projexa.local', 'StudentDev!2026#Change');
    const s2 = await loginAgent(app, 'student2@projexa.local', 'StudentDev!2026#Change');
    const s3 = await loginAgent(app, 'student3@projexa.local', 'StudentDev!2026#Change');

    const dir = await m1.get('/api/v1/mentor/directory').expect(200);
    const sessionId = dir.body.data.sessions[0].id;
    const s1Id = dir.body.data.items.find((s) => s.email === 'student1@projexa.local').id;
    const s2Id = dir.body.data.items.find((s) => s.email === 'student2@projexa.local').id;
    const s3Id = dir.body.data.items.find((s) => s.email === 'student3@projexa.local').id;

    // Create draft team inviting s1, s2, s3
    const created = await m1
      .post('/api/v1/mentor/teams')
      .send({ sessionId, name: 'Ecosystem One', studentIds: [s1Id, s2Id, s3Id] })
      .expect(201);
    const teamId = created.body.data.id;

    // Reminder works once, then cooldown rejects immediate second reminder
    await m1
      .post(`/api/v1/mentor/teams/${teamId}/invitations/${s1Id}`)
      .send({ operation: 'remind' })
      .expect(200);
    await m1
      .post(`/api/v1/mentor/teams/${teamId}/invitations/${s1Id}`)
      .send({ operation: 'remind' })
      .expect(409);

    // s1, s2, s3 accept
    for (const ag of [s1, s2, s3]) {
      const t = await ag.get('/api/v1/student/team').expect(200);
      const invId = t.body.data.invitations.find((i) => i.state === 'pending').id;
      await ag
        .post(`/api/v1/student/invitations/${invId}/respond`)
        .send({
          decision: 'accepted',
          leadershipWillingness: 'maybe',
          preferredResponsibilities: ['Backend Development'],
        })
        .expect(200);
    }

    await m1.post(`/api/v1/mentor/teams/${teamId}/leader`).send({ studentId: s1Id }).expect(200);
    await m1.post(`/api/v1/mentor/teams/${teamId}/finalize`).expect(200);

    // Rename team
    await m1.patch(`/api/v1/mentor/teams/${teamId}`).send({ name: 'Ecosystem Prime' }).expect(200);
    const s2Team = await s2.get('/api/v1/student/team').expect(200);
    assert.equal(s2Team.body.data.activeTeam.name, 'Ecosystem Prime');

    // Directory shows currentTeam for active members
    const dirActive = await m1.get('/api/v1/mentor/directory').expect(200);
    const s2Dir = dirActive.body.data.items.find((s) => s.id === s2Id);
    assert.equal(s2Dir.currentTeam.name, 'Ecosystem Prime');

    // Teammate profile access allowed for s2 -> s1, denied for s4 (non-teammate)
    const s4 = await loginAgent(app, 'student4@projexa.local', 'StudentDev!2026#Change');
    const mateProf = await s2.get(`/api/v1/student/team/members/${s1Id}/profile`).expect(200);
    assert.equal(mateProf.body.data.isLeader, true);
    await s4.get(`/api/v1/student/team/members/${s1Id}/profile`).expect(403);

    // Responsibility change request: submit, duplicate blocked, mentor approves
    const respReq = await s2
      .post('/api/v1/student/team/requests')
      .send({
        requestType: 'responsibility_change',
        requestedResponsibilities: ['Documentation'],
        reason: 'Focusing on architecture documentation',
      })
      .expect(201);
    await s2
      .post('/api/v1/student/team/requests')
      .send({
        requestType: 'responsibility_change',
        requestedResponsibilities: ['Frontend Development'],
        reason: 'Duplicate pending request',
      })
      .expect(409);

    await m1
      .post(`/api/v1/mentor/teams/${teamId}/requests/${respReq.body.data.id}/decide`)
      .send({ decision: 'approved' })
      .expect(200);

    const s2TeamUpdated = await s2.get('/api/v1/student/team').expect(200);
    assert.deepEqual(s2TeamUpdated.body.data.activeTeam.myResponsibilities, ['Documentation']);

    // Leave team request: leader s1 blocked from approval until leader changed; s3 leave approved
    const s1Leave = await s1
      .post('/api/v1/student/team/requests')
      .send({ requestType: 'leave_team', reason: 'Need to step back from team' })
      .expect(201);
    await m1
      .post(`/api/v1/mentor/teams/${teamId}/requests/${s1Leave.body.data.id}/decide`)
      .send({ decision: 'approved' })
      .expect(409);

    const s3Leave = await s3
      .post('/api/v1/student/team/requests')
      .send({ requestType: 'leave_team', reason: 'Joining another project track' })
      .expect(201);
    await m1
      .post(`/api/v1/mentor/teams/${teamId}/requests/${s3Leave.body.data.id}/decide`)
      .send({ decision: 'approved' })
      .expect(200);

    // s3 loses teammate profile access after leaving
    await s3.get(`/api/v1/student/team/members/${s1Id}/profile`).expect(403);

    // Notification categories & priority check
    const s2Notifs = await s2.get('/api/v1/notifications?category=student_requests').expect(200);
    assert.ok(s2Notifs.body.data.items.some((n) => n.eventType === 'TEAM_REQUEST_APPROVED' && n.priority === 'important'));

    // Admin oversight & audit history: student/mentor denied, admin allowed
    await s1.get('/api/v1/admin/teams').expect(403);
    await m1.get('/api/v1/admin/teams').expect(403);
    await m1.get('/api/v1/admin/audit/history').expect(403);

    const adminTeams = await admin.get('/api/v1/admin/teams').expect(200);
    assert.equal(adminTeams.body.data.stats.totalTeams, 1);
    assert.equal(adminTeams.body.data.stats.assignedStudents, 2);
    assert.equal(adminTeams.body.data.stats.unassignedStudents, 2);

    const auditRes = await admin.get('/api/v1/admin/audit/history?action=TEAM_RENAMED').expect(200);
    assert.equal(auditRes.body.data.items.length, 1);
    assert.equal(auditRes.body.data.items[0].action, 'TEAM_RENAMED');
  } finally {
    await pool.end();
    await fs.rm(storageDir, { recursive: true, force: true });
  }
});
