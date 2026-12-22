import assert from 'node:assert/strict';
import test from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { ensureDevSeed } from '../src/devSeed.js';
import { loadConfig } from '../src/infrastructure/config.js';
import { applyMigrations, createPglitePool } from '../src/infrastructure/db.js';
import { createLocalIdentity } from '../src/infrastructure/supabase.js';

async function setup() {
  const pool = await createPglitePool();
  await applyMigrations(pool);
  await ensureDevSeed(pool);
  const config = loadConfig({ NODE_ENV: 'test', WEB_ORIGIN: 'http://localhost:5173' });
  const identity = createLocalIdentity(pool);
  const app = createApp({ pool, identity, config });
  return { pool, identity, app };
}

test('all three roles authenticate, invalid credentials fail, and expired sessions are rejected', async () => {
  const { pool, app } = await setup();
  try {
    for (const [email, password, role] of [
      ['admin@projexa.local', 'AdminDev!2026#Change', 'admin'],
      ['mentor1@projexa.local', 'MentorDev!2026#Change', 'mentor'],
      ['student1@projexa.local', 'StudentDev!2026#Change', 'student'],
    ]) {
      const agent = request.agent(app);
      const res = await agent.post('/api/v1/auth/login').send({ email, password }).expect(200);
      assert.equal(res.body.data.role, role);
      await agent.get('/api/v1/me').expect(200);
    }

    await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'student1@projexa.local', password: 'WrongPassword!123' })
      .expect(401);

    // Expire session directly in DB
    const sAgent = request.agent(app);
    await sAgent
      .post('/api/v1/auth/login')
      .send({ email: 'student2@projexa.local', password: 'StudentDev!2026#Change' })
      .expect(200);
    await pool.query(`update projexa.web_sessions set expires_at = now() - interval '1 minute'`);
    await sAgent.get('/api/v1/me').expect(401);
  } finally {
    await pool.end();
  }
});

test('account deactivation blocks new logins and invalidates existing sessions; reactivation restores access', async () => {
  const { pool, app } = await setup();
  try {
    const admin = request.agent(app);
    await admin
      .post('/api/v1/auth/login')
      .send({ email: 'admin@projexa.local', password: 'AdminDev!2026#Change' })
      .expect(200);

    const student = request.agent(app);
    const loginRes = await student
      .post('/api/v1/auth/login')
      .send({ email: 'student3@projexa.local', password: 'StudentDev!2026#Change' })
      .expect(200);
    const studentId = loginRes.body.data.id;

    // Deactivate student
    await admin
      .patch(`/api/v1/admin/users/${studentId}/status`)
      .send({ status: 'disabled', reason: 'Semester leave of absence' })
      .expect(200);

    // Existing session rejected
    await student.get('/api/v1/me').expect(401);
    // New login rejected
    await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'student3@projexa.local', password: 'StudentDev!2026#Change' })
      .expect(403);

    // Self-deactivation blocked
    const me = await admin.get('/api/v1/me').expect(200);
    await admin
      .patch(`/api/v1/admin/users/${me.body.data.id}/status`)
      .send({ status: 'disabled', reason: 'Test self block' })
      .expect(400);

    // Reactivate student
    await admin
      .patch(`/api/v1/admin/users/${studentId}/status`)
      .send({ status: 'active', reason: 'Returned from leave' })
      .expect(200);

    await student
      .post('/api/v1/auth/login')
      .send({ email: 'student3@projexa.local', password: 'StudentDev!2026#Change' })
      .expect(200);
  } finally {
    await pool.end();
  }
});

test('bulk student import validates duplicates, conflicts, and handles repeated imports safely', async () => {
  const { pool, app } = await setup();
  try {
    const admin = request.agent(app);
    await admin
      .post('/api/v1/auth/login')
      .send({ email: 'admin@projexa.local', password: 'AdminDev!2026#Change' })
      .expect(200);

    await admin.get('/api/v1/admin/student-import/template').expect(200);

    const csv = [
      'fullName,email,enrollment,rollNumber,department,batch,sessionCode',
      'Riya Sen,riya.sen@projexa.local,CS2026010,26CS010,Computer Science,2026-A,CS-2026-S1',
      'Duplicate Email,riya.sen@projexa.local,CS2026011,26CS011,Computer Science,2026-A,CS-2026-S1',
      'Bad Session,bad.session@projexa.local,CS2026012,26CS012,Computer Science,2026-Z,CS-2026-S1',
      'Karan Mehta,karan.mehta@projexa.local,CS2026013,26CS013,Computer Science,2026-A,CS-2026-S1',
    ].join('\n');

    const preview = await admin.post('/api/v1/admin/student-import/preview').send({ csv }).expect(200);
    assert.equal(preview.body.data.length, 4);
    assert.ok(preview.body.data[0].errors.length > 0); // duplicate email in file
    assert.ok(preview.body.data[1].errors.length > 0); // duplicate email in file
    assert.ok(preview.body.data[2].errors.length > 0); // invalid batch
    assert.equal(preview.body.data[3].errors.length, 0); // Karan is valid

    const commit1 = await admin.post('/api/v1/admin/student-import/commit').send({ csv }).expect(200);
    assert.equal(commit1.body.data.created, 1);
    assert.equal(commit1.body.data.skipped, 3);

    // Repeated import skips Karan safely without creating duplicates
    const commit2 = await admin.post('/api/v1/admin/student-import/commit').send({ csv }).expect(200);
    assert.equal(commit2.body.data.created, 0);
    assert.equal(commit2.body.data.skipped, 4);
  } finally {
    await pool.end();
  }
});

test('forgot password and reset password revoke existing sessions and reject reused tokens', async () => {
  const { pool, identity, app } = await setup();
  try {
    const student = request.agent(app);
    await student
      .post('/api/v1/auth/login')
      .send({ email: 'student4@projexa.local', password: 'StudentDev!2026#Change' })
      .expect(200);

    // Generic non-enumerating response for unknown & known email
    await request(app).post('/api/v1/auth/password/forgot').send({ email: 'unknown@projexa.local' }).expect(200);
    await request(app).post('/api/v1/auth/password/forgot').send({ email: 'student4@projexa.local' }).expect(200);

    const token = identity.getLastRecoveryTokenForTest();
    assert.ok(token);

    // Weak password rejected
    await request(app)
      .post('/api/v1/auth/password/reset')
      .send({ token, password: 'short' })
      .expect(400);

    // Valid reset
    await request(app)
      .post('/api/v1/auth/password/reset')
      .send({ token, password: 'RecoveredStudent!2026' })
      .expect(200);

    // Existing session revoked
    await student.get('/api/v1/me').expect(401);

    // Reused token rejected
    await request(app)
      .post('/api/v1/auth/password/reset')
      .send({ token, password: 'AnotherPassword!2026' })
      .expect(400);

    // New password works
    await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'student4@projexa.local', password: 'RecoveredStudent!2026' })
      .expect(200);
  } finally {
    await pool.end();
  }
});

test('only admin can update official academic info and old temporary password stops working after change', async () => {
  const { pool, app } = await setup();
  try {
    const admin = request.agent(app);
    await admin
      .post('/api/v1/auth/login')
      .send({ email: 'admin@projexa.local', password: 'AdminDev!2026#Change' })
      .expect(200);

    const created = await admin
      .post('/api/v1/admin/users')
      .send({
        role: 'student',
        fullName: 'Ishaan Verma',
        email: 'ishaan@projexa.local',
        enrollment: 'CS2026050',
        rollNumber: '26CS050',
        department: 'Computer Science',
        semester: '7',
        batch: '2026-A',
      })
      .expect(201);

    const studentId = created.body.data.user.id;
    const tempPass = created.body.data.temporaryPassword;

    // Student & Mentor cannot modify academic info
    const sAgent = request.agent(app);
    await sAgent.post('/api/v1/auth/login').send({ email: 'ishaan@projexa.local', password: tempPass }).expect(200);
    await sAgent.get('/api/v1/me').expect(403);
    await sAgent
      .post('/api/v1/auth/password/change')
      .send({ currentPassword: tempPass, password: 'IshaanStrongPass!2026' })
      .expect(200);

    // Temp password no longer authenticates
    await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'ishaan@projexa.local', password: tempPass })
      .expect(401);

    // Student & Mentor rejected on academic update
    await sAgent
      .patch(`/api/v1/admin/users/${studentId}/academics`)
      .send({ enrollment: 'HACKED', department: 'Computer Science' })
      .expect(403);

    const mAgent = request.agent(app);
    await mAgent.post('/api/v1/auth/login').send({ email: 'mentor1@projexa.local', password: 'MentorDev!2026#Change' }).expect(200);
    await mAgent
      .patch(`/api/v1/admin/users/${studentId}/academics`)
      .send({ enrollment: 'HACKED', department: 'Computer Science' })
      .expect(403);

    // Admin updates academic info
    const updated = await admin
      .patch(`/api/v1/admin/users/${studentId}/academics`)
      .send({
        enrollment: 'CS2026050',
        rollNumber: '26CS051',
        department: 'Computer Science',
        semester: '8',
        batch: '2026-B',
      })
      .expect(200);
    assert.equal(updated.body.data.rollNumber, '26CS051');
    assert.equal(updated.body.data.batch, '2026-B');
  } finally {
    await pool.end();
  }
});

test('partial failure in createUser rolls back external identity and unavailable storage throws 503', async () => {
  const { createAccountService } = await import('../src/modules/accounts/accountService.js');
  const { createUnavailableStorage } = await import('../src/infrastructure/storage.js');

  const deletedIds = [];
  const fakeIdentity = {
    async createAccount() {
      return '11111111-1111-4111-8111-111111111111';
    },
    async deleteAccount(id) {
      deletedIds.push(id);
    },
  };
  const failingStore = {
    async transaction() {
      throw new Error('Simulated DB constraint failure');
    },
  };
  const svc = createAccountService(failingStore, fakeIdentity);

  await assert.rejects(
    () => svc.createUser(
      { id: '00000000-0000-4000-8000-000000000001', role: 'admin' },
      { email: 'fail.user@projexa.local', fullName: 'Fail User', role: 'mentor', department: 'CS' },
    ),
    /Simulated DB constraint failure/,
  );
  assert.deepEqual(deletedIds, ['11111111-1111-4111-8111-111111111111']);

  const unavailableStorage = createUnavailableStorage('supabase');
  assert.equal(unavailableStorage.mode, 'supabase');
  await assert.rejects(() => unavailableStorage.put('k', Buffer.from('x')), { status: 503, code: 'STORAGE_UNAVAILABLE' });
  await assert.rejects(() => unavailableStorage.get('k'), { status: 503, code: 'STORAGE_UNAVAILABLE' });
  await assert.rejects(() => unavailableStorage.remove('k'), { status: 503, code: 'STORAGE_UNAVAILABLE' });
});
