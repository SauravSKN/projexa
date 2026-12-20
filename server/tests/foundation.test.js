import assert from 'node:assert/strict';
import test from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { ensureDevSeed } from '../src/devSeed.js';
import { loadConfig } from '../src/infrastructure/config.js';
import { applyMigrations, createPglitePool } from '../src/infrastructure/db.js';
import { createLocalIdentity } from '../src/infrastructure/supabase.js';

async function setupTestApp() {
  const pool = await createPglitePool();
  await applyMigrations(pool);
  await ensureDevSeed(pool);
  const config = loadConfig({ NODE_ENV: 'test', WEB_ORIGIN: 'http://localhost:5173' });
  const identity = createLocalIdentity(pool);
  const app = createApp({ pool, identity, config });
  return { pool, app, config };
}

test('health endpoint confirms database and strict three-role enum', async () => {
  const { pool, app } = await setupTestApp();
  try {
    const res = await request(app).get('/api/v1/health').expect(200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.data.status, 'ok');
    assert.equal(res.body.data.database, 'connected');
    assert.deepEqual(res.body.data.roles, ['student', 'mentor', 'admin']);
    assert.equal(res.body.data.roles.includes('hod'), false);
  } finally {
    await pool.end();
  }
});

test('only admin can provision student/mentor accounts and hod role is rejected', async () => {
  const { pool, app } = await setupTestApp();
  try {
    const adminAgent = request.agent(app);
    await adminAgent
      .post('/api/v1/auth/login')
      .send({ email: 'admin@projexa.local', password: 'AdminDev!2026#Change' })
      .expect(200);

    // Admin creates a new student
    const createdRes = await adminAgent
      .post('/api/v1/admin/users')
      .send({
        role: 'student',
        fullName: 'Neha Rao',
        email: 'neha.rao@projexa.local',
        enrollment: 'CS2026099',
        department: 'Computer Science',
        batch: '2026-A',
      })
      .expect(201);
    assert.equal(createdRes.body.data.user.role, 'student');
    assert.equal(createdRes.body.data.user.mustChangePassword, true);
    assert.ok(createdRes.body.data.temporaryPassword);

    // Rejects invalid/retired 'hod' role
    await adminAgent
      .post('/api/v1/admin/users')
      .send({
        role: 'hod',
        fullName: 'Invalid Role',
        email: 'hod@projexa.local',
        department: 'Computer Science',
      })
      .expect(400);

    // Rejects mentor attempting admin provisioning
    const mentorAgent = request.agent(app);
    await mentorAgent
      .post('/api/v1/auth/login')
      .send({ email: 'mentor1@projexa.local', password: 'MentorDev!2026#Change' })
      .expect(200);

    await mentorAgent
      .post('/api/v1/admin/users')
      .send({
        role: 'student',
        fullName: 'Blocked Student',
        email: 'blocked@projexa.local',
        enrollment: 'CS2026100',
        department: 'Computer Science',
      })
      .expect(403);
  } finally {
    await pool.end();
  }
});

test('provisioned user must change temporary password before accessing /me', async () => {
  const { pool, app } = await setupTestApp();
  try {
    const adminAgent = request.agent(app);
    await adminAgent
      .post('/api/v1/auth/login')
      .send({ email: 'admin@projexa.local', password: 'AdminDev!2026#Change' })
      .expect(200);

    const created = await adminAgent
      .post('/api/v1/admin/users')
      .send({
        role: 'mentor',
        fullName: 'Prof. Vikram Joshi',
        email: 'vikram@projexa.local',
        department: 'Computer Science',
      })
      .expect(201);

    const mentorAgent = request.agent(app);
    const loginRes = await mentorAgent
      .post('/api/v1/auth/login')
      .send({ email: 'vikram@projexa.local', password: created.body.data.temporaryPassword })
      .expect(200);
    assert.equal(loginRes.body.data.mustChangePassword, true);

    await mentorAgent.get('/api/v1/me').expect(403);

    const changedRes = await mentorAgent
      .post('/api/v1/auth/password/change')
      .send({
        currentPassword: created.body.data.temporaryPassword,
        password: 'NewStrongPassword!2026',
      })
      .expect(200);
    assert.equal(changedRes.body.data.mustChangePassword, false);

    const meRes = await mentorAgent.get('/api/v1/me').expect(200);
    assert.equal(meRes.body.data.email, 'vikram@projexa.local');
  } finally {
    await pool.end();
  }
});

test('mutating request with mismatched origin is blocked', async () => {
  const { pool, app } = await setupTestApp();
  try {
    await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', 'https://evil.example.com')
      .send({ email: 'admin@projexa.local', password: 'AdminDev!2026#Change' })
      .expect(403);
  } finally {
    await pool.end();
  }
});

test('seed is idempotent and anonymous/student requests are blocked from admin endpoints', async () => {
  const { pool, app } = await setupTestApp();
  try {
    const secondSeed = await ensureDevSeed(pool);
    assert.equal(secondSeed.seeded, false);
    assert.equal(secondSeed.count, 7);

    await request(app).get('/api/v1/me').expect(401);
    await request(app).get('/api/v1/admin/users').expect(401);

    const studentAgent = request.agent(app);
    await studentAgent
      .post('/api/v1/auth/login')
      .send({ email: 'student1@projexa.local', password: 'StudentDev!2026#Change' })
      .expect(200);

    await studentAgent.get('/api/v1/admin/users').expect(403);
    await studentAgent.post('/api/v1/auth/logout').expect(200);
    await studentAgent.get('/api/v1/me').expect(401);
  } finally {
    await pool.end();
  }
});
