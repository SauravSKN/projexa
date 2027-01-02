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
  const storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'projexa-avatar-test-'));
  const storage = createLocalStorage(storageDir);
  const config = loadConfig({ NODE_ENV: 'test', WEB_ORIGIN: 'http://localhost:5173' });
  const identity = createLocalIdentity(pool);
  const app = createApp({ pool, identity, config, storage });
  return { pool, app, storageDir };
}

test('student profile retrieval, unauthenticated/cross-role rejection, and empty initialization', async () => {
  const { pool, app, storageDir } = await setup();
  try {
    await request(app).get('/api/v1/me/profile').expect(401);
    await request(app).patch('/api/v1/me/profile').send({ interests: 'Systems' }).expect(401);

    const mentor = request.agent(app);
    await mentor.post('/api/v1/auth/login').send({ email: 'mentor1@projexa.local', password: 'MentorDev!2026#Change' }).expect(200);
    await mentor.patch('/api/v1/me/profile').send({ interests: 'AI' }).expect(403);

    const student = request.agent(app);
    await student.post('/api/v1/auth/login').send({ email: 'student1@projexa.local', password: 'StudentDev!2026#Change' }).expect(200);

    const res = await student.get('/api/v1/me/profile').expect(200);
    assert.equal(res.body.data.profile.email, 'student1@projexa.local');
    assert.equal(res.body.data.profile.enrollment, 'CS2026001');
    assert.equal(res.body.data.profile.rollNumber, '26CS001');
    assert.deepEqual(res.body.data.studentProfile.technicalSkills, []);
    assert.deepEqual(res.body.data.studentProfile.programmingLanguages, []);
    assert.equal(res.body.data.studentProfile.hasAvatar, false);
  } finally {
    await pool.end();
    await fs.rm(storageDir, { recursive: true, force: true });
  }
});

test('personal profile update persists, deduplicates skills, preserves unrelated fields, and isolates students', async () => {
  const { pool, app, storageDir } = await setup();
  try {
    const s1 = request.agent(app);
    await s1.post('/api/v1/auth/login').send({ email: 'student1@projexa.local', password: 'StudentDev!2026#Change' }).expect(200);

    // Mandatory mobile number rejected if missing or invalid
    await s1.patch('/api/v1/me/profile').send({ skills: ['React'] }).expect(400);
    await s1.patch('/api/v1/me/profile').send({ mobileNumber: '12345' }).expect(400);

    const updated = await s1
      .patch('/api/v1/me/profile')
      .send({
        mobileNumber: '+91 9876543210',
        skills: ['React', 'react', 'TypeScript', 'typescript', 'PostgreSQL', 'Python'],
        experience: 'Built REST APIs and SQL schemas.',
        interests: 'Distributed systems',
        leadershipPreference: 'either',
        professionalLinks: ['https://github.com/aarav-dev', 'https://aarav.example.com', 'https://github.com/aarav-dev'],
      })
      .expect(200);

    assert.equal(updated.body.data.studentProfile.mobileNumber, '+91 9876543210');
    assert.deepEqual(updated.body.data.studentProfile.skills, ['React', 'TypeScript', 'PostgreSQL', 'Python']);
    assert.deepEqual(updated.body.data.studentProfile.professionalLinks, [
      'https://github.com/aarav-dev',
      'https://aarav.example.com/',
    ]);

    // Partial update preserves unrelated fields including mobileNumber
    const partial = await s1.patch('/api/v1/me/profile').send({ interests: 'Cloud infrastructure' }).expect(200);
    assert.equal(partial.body.data.studentProfile.mobileNumber, '+91 9876543210');
    assert.deepEqual(partial.body.data.studentProfile.skills, ['React', 'TypeScript', 'PostgreSQL', 'Python']);
    assert.equal(partial.body.data.studentProfile.interests, 'Cloud infrastructure');

    // Student 2 without mobile number can still read profile without losing access
    const s2 = request.agent(app);
    await s2.post('/api/v1/auth/login').send({ email: 'student2@projexa.local', password: 'StudentDev!2026#Change' }).expect(200);
    const s2Profile = await s2.get('/api/v1/me/profile').expect(200);
    assert.equal(s2Profile.body.data.studentProfile.mobileNumber, '');
    assert.deepEqual(s2Profile.body.data.studentProfile.skills, []);
    assert.equal(s2Profile.body.data.studentProfile.interests, '');
  } finally {
    await pool.end();
    await fs.rm(storageDir, { recursive: true, force: true });
  }
});

test('validation rejects HTML, unsafe links, and official academic/role modifications; admin academic edits reflect immediately', async () => {
  const { pool, app, storageDir } = await setup();
  try {
    const s1 = request.agent(app);
    const login = await s1.post('/api/v1/auth/login').send({ email: 'student1@projexa.local', password: 'StudentDev!2026#Change' }).expect(200);
    const studentId = login.body.data.id;

    // Unsafe URLs & HTML rejected
    await s1.patch('/api/v1/me/profile').send({ mobileNumber: '+91 9876543210', professionalLinks: ['javascript:alert(1)'] }).expect(400);
    await s1.patch('/api/v1/me/profile').send({ mobileNumber: '+91 9876543210', professionalLinks: ['not-a-url'] }).expect(400);
    await s1.patch('/api/v1/me/profile').send({ mobileNumber: '+91 9876543210', experience: '<script>alert(1)</script>' }).expect(400);

    // Protected academic/account fields rejected
    await s1.patch('/api/v1/me/profile').send({ enrollment: 'HACKED' }).expect(403);
    await s1.patch('/api/v1/me/profile').send({ rollNumber: 'HACKED' }).expect(403);
    await s1.patch('/api/v1/me/profile').send({ role: 'admin' }).expect(403);

    // Admin updates student's official academic record -> reflected in /me/profile
    const admin = request.agent(app);
    await admin.post('/api/v1/auth/login').send({ email: 'admin@projexa.local', password: 'AdminDev!2026#Change' }).expect(200);
    await admin
      .patch(`/api/v1/admin/users/${studentId}/academics`)
      .send({
        enrollment: 'CS2026001',
        rollNumber: '26CS901',
        department: 'Computer Science',
        semester: '8',
        batch: '2026-B',
      })
      .expect(200);

    const refreshed = await s1.get('/api/v1/me/profile').expect(200);
    assert.equal(refreshed.body.data.profile.rollNumber, '26CS901');
    assert.equal(refreshed.body.data.profile.batch, '2026-B');

    // Deactivated student cannot access profile
    await admin
      .patch(`/api/v1/admin/users/${studentId}/status`)
      .send({ status: 'disabled', reason: 'Test profile access revocation' })
      .expect(200);
    await s1.get('/api/v1/me/profile').expect(401);
  } finally {
    await pool.end();
    await fs.rm(storageDir, { recursive: true, force: true });
  }
});

test('avatar upload validates magic bytes, stores privately, and supports removal', async () => {
  const { pool, app, storageDir } = await setup();
  try {
    const s1 = request.agent(app);
    await s1.post('/api/v1/auth/login').send({ email: 'student2@projexa.local', password: 'StudentDev!2026#Change' }).expect(200);

    // Fake bytes claiming to be PNG -> rejected
    await s1
      .put('/api/v1/me/profile/avatar')
      .set('Content-Type', 'image/png')
      .send(Buffer.from('not-a-png'))
      .expect(400);

    // Valid PNG magic header
    const validPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
    const uploaded = await s1
      .put('/api/v1/me/profile/avatar')
      .set('Content-Type', 'image/png')
      .send(validPng)
      .expect(200);
    assert.equal(uploaded.body.data.studentProfile.hasAvatar, true);
    assert.equal(uploaded.body.data.studentProfile.avatarUrl, '/api/v1/me/profile/avatar');

    const fetched = await s1.get('/api/v1/me/profile/avatar').expect(200);
    assert.equal(fetched.headers['content-type'], 'image/png');

    const removed = await s1.delete('/api/v1/me/profile/avatar').expect(200);
    assert.equal(removed.body.data.studentProfile.hasAvatar, false);
    await s1.get('/api/v1/me/profile/avatar').expect(404);
  } finally {
    await pool.end();
    await fs.rm(storageDir, { recursive: true, force: true });
  }
});

test('mobile number privacy: visible to self, mentor, and admin; hidden from teammates and unrelated students', async () => {
  const { pool, app, storageDir } = await setup();
  try {
    const admin = request.agent(app);
    await admin.post('/api/v1/auth/login').send({ email: 'admin@projexa.local', password: 'AdminDev!2026#Change' }).expect(200);
    const m1 = request.agent(app);
    await m1.post('/api/v1/auth/login').send({ email: 'mentor1@projexa.local', password: 'MentorDev!2026#Change' }).expect(200);
    const m2 = request.agent(app);
    await m2.post('/api/v1/auth/login').send({ email: 'mentor2@projexa.local', password: 'MentorDev!2026#Change' }).expect(200);
    const s1 = request.agent(app);
    const s1Login = await s1.post('/api/v1/auth/login').send({ email: 'student1@projexa.local', password: 'StudentDev!2026#Change' }).expect(200);
    const s1Id = s1Login.body.data.id;
    const s2 = request.agent(app);
    const s2Login = await s2.post('/api/v1/auth/login').send({ email: 'student2@projexa.local', password: 'StudentDev!2026#Change' }).expect(200);
    const s2Id = s2Login.body.data.id;
    const s3 = request.agent(app);
    await s3.post('/api/v1/auth/login').send({ email: 'student3@projexa.local', password: 'StudentDev!2026#Change' }).expect(200);

    await s1.patch('/api/v1/me/profile').send({ mobileNumber: '+91 9812345678', skills: ['Node.js'] }).expect(200);

    // Before student is on an active team, neither mentor1 nor mentor2 sees mobileNumber in general directory
    const dirBefore = await m1.get('/api/v1/mentor/directory').expect(200);
    const s1DirBefore = dirBefore.body.data.items.find((i) => i.id === s1Id);
    assert.equal(s1DirBefore.mobileNumber, null);

    // Admin sees mobileNumber in users list
    const users = await admin.get('/api/v1/admin/users?role=student').expect(200);
    const s1Admin = users.body.data.users.find((u) => u.id === s1Id);
    assert.equal(s1Admin.mobileNumber, '+91 9812345678');

    // Form finalized team with s1 & s2 under mentor1; teammate s2 must NOT see s1's mobileNumber
    const sessionId = dirBefore.body.data.sessions[0].id;
    const teamId = (
      await m1.post('/api/v1/mentor/teams').send({ sessionId, name: 'Privacy Alpha', studentIds: [s1Id, s2Id] }).expect(201)
    ).body.data.id;
    for (const ag of [s1, s2]) {
      const t = await ag.get('/api/v1/student/team').expect(200);
      await ag
        .post(`/api/v1/student/invitations/${t.body.data.invitations[0].id}/respond`)
        .send({ decision: 'accepted', leadershipWillingness: 'yes', preferredResponsibilities: ['Backend Development'] })
        .expect(200);
    }
    await m1.post(`/api/v1/mentor/teams/${teamId}/leader`).send({ studentId: s1Id }).expect(200);
    await m1.post(`/api/v1/mentor/teams/${teamId}/finalize`).expect(200);

    // Assigned mentor m1 now sees mobileNumber; unassigned mentor m2 still sees null
    const dirM1After = await m1.get('/api/v1/mentor/directory').expect(200);
    assert.equal(dirM1After.body.data.items.find((i) => i.id === s1Id).mobileNumber, '+91 9812345678');
    const detailM1 = await m1.get(`/api/v1/mentor/directory/${s1Id}`).expect(200);
    assert.equal(detailM1.body.data.mobileNumber, '+91 9812345678');

    const dirM2After = await m2.get('/api/v1/mentor/directory').expect(200);
    assert.equal(dirM2After.body.data.items.find((i) => i.id === s1Id).mobileNumber, null);
    const detailM2 = await m2.get(`/api/v1/mentor/directory/${s1Id}`).expect(200);
    assert.equal(detailM2.body.data.mobileNumber, null);

    const s2Team = await s2.get('/api/v1/student/team').expect(200);
    const s1InTeam = s2Team.body.data.activeTeam.members.find((m) => m.studentId === s1Id);
    assert.equal(s1InTeam.mobileNumber, undefined);

    const s1TeammateProf = await s2.get(`/api/v1/student/team/members/${s1Id}/profile`).expect(200);
    assert.equal(s1TeammateProf.body.data.mobileNumber, undefined);

    // Unrelated student s3 is blocked from mentor/admin endpoints & teammate profile
    await s3.get('/api/v1/mentor/directory').expect(403);
    await s3.get('/api/v1/admin/users?role=student').expect(403);
    await s3.get(`/api/v1/student/team/members/${s1Id}/profile`).expect(403);
  } finally {
    await pool.end();
    await fs.rm(storageDir, { recursive: true, force: true });
  }
});
