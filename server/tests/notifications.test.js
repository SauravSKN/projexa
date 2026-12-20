import assert from 'node:assert/strict';
import test from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { ensureDevSeed } from '../src/devSeed.js';
import { loadConfig } from '../src/infrastructure/config.js';
import { applyMigrations, createPglitePool } from '../src/infrastructure/db.js';
import { createLocalIdentity } from '../src/infrastructure/supabase.js';
import { assertSafeHref, notify } from '../src/modules/notifications/notificationService.js';

async function setup() {
  const pool = await createPglitePool();
  await applyMigrations(pool);
  await ensureDevSeed(pool);
  const config = loadConfig({ NODE_ENV: 'test', WEB_ORIGIN: 'http://localhost:5173' });
  const identity = createLocalIdentity(pool);
  const app = createApp({ pool, identity, config });
  return { pool, app };
}

test('assertSafeHref blocks external/javascript URLs and allows internal paths', () => {
  assert.equal(assertSafeHref('/student/project'), '/student/project');
  assert.equal(assertSafeHref('/mentor/teams'), '/mentor/teams');
  assert.equal(assertSafeHref('https://evil.example.com'), '/');
  assert.equal(assertSafeHref('//evil.example.com'), '/');
  assert.equal(assertSafeHref('javascript:alert(1)'), '/');
});

test('notifications require authentication, isolate recipients, deduplicate, and paginate', async () => {
  const { pool, app } = await setup();
  try {
    await request(app).get('/api/v1/notifications').expect(401);
    await request(app).get('/api/v1/notifications/unread-count').expect(401);

    const s1Row = (await pool.query(`select id from projexa.profiles where email = 'student1@projexa.local'`)).rows[0];
    const s2Row = (await pool.query(`select id from projexa.profiles where email = 'student2@projexa.local'`)).rows[0];

    await notify(pool, {
      recipientId: s1Row.id,
      eventType: 'TEST_EVENT',
      title: 'First alert',
      message: 'Message 1',
      href: '/student/home',
      dedupKey: 'dup-1',
    });
    // Duplicate dedupKey ignored
    await notify(pool, {
      recipientId: s1Row.id,
      eventType: 'TEST_EVENT',
      title: 'Duplicate alert',
      message: 'Should be ignored',
      href: '/student/home',
      dedupKey: 'dup-1',
    });
    await notify(pool, {
      recipientId: s1Row.id,
      eventType: 'TEST_EVENT',
      title: 'Second alert',
      message: 'Message 2',
      href: '/student/profile',
    });
    await notify(pool, {
      recipientId: s1Row.id,
      eventType: 'TEST_EVENT',
      title: 'Third alert',
      message: 'Message 3',
      href: '/student/project',
    });

    const s1 = request.agent(app);
    await s1.post('/api/v1/auth/login').send({ email: 'student1@projexa.local', password: 'StudentDev!2026#Change' }).expect(200);

    const unread = await s1.get('/api/v1/notifications/unread-count').expect(200);
    assert.equal(unread.body.data.count, 3);

    const page1 = await s1.get('/api/v1/notifications?page=1&pageSize=2').expect(200);
    assert.equal(page1.body.data.items.length, 2);
    assert.equal(page1.body.data.hasNext, true);
    assert.equal(page1.body.data.items[0].title, 'Third alert');

    const firstId = page1.body.data.items[0].id;

    // Student 2 cannot mark Student 1's notification read
    const s2 = request.agent(app);
    await s2.post('/api/v1/auth/login').send({ email: 'student2@projexa.local', password: 'StudentDev!2026#Change' }).expect(200);
    await s2.patch(`/api/v1/notifications/${firstId}/read`).send({}).expect(404);
    const s2Inbox = await s2.get('/api/v1/notifications').expect(200);
    assert.equal(s2Inbox.body.data.total, 0);
    assert.ok(s2Row.id);

    // Individual mark read + idempotency
    await s1.patch(`/api/v1/notifications/${firstId}/read`).send({}).expect(200);
    await s1.patch(`/api/v1/notifications/${firstId}/read`).send({}).expect(200);
    assert.equal((await s1.get('/api/v1/notifications/unread-count').expect(200)).body.data.count, 2);

    // Mark all read
    await s1.patch('/api/v1/notifications/read-all').send({}).expect(200);
    assert.equal((await s1.get('/api/v1/notifications/unread-count').expect(200)).body.data.count, 0);
  } finally {
    await pool.end();
  }
});

test('team formation events generate accurate notifications and failed operations roll back notifications', async () => {
  const { pool, app } = await setup();
  try {
    const m1 = request.agent(app);
    await m1.post('/api/v1/auth/login').send({ email: 'mentor1@projexa.local', password: 'MentorDev!2026#Change' }).expect(200);
    const dir = await m1.get('/api/v1/mentor/directory').expect(200);
    const sessionId = dir.body.data.sessions[0].id;
    const s1Id = dir.body.data.items.find((s) => s.email === 'student1@projexa.local').id;
    const s2Id = dir.body.data.items.find((s) => s.email === 'student2@projexa.local').id;
    const s3Id = dir.body.data.items.find((s) => s.email === 'student3@projexa.local').id;

    // 1. Mentor sends invitations -> s1, s2, s3 receive TEAM_INVITATION_SENT
    const team = (
      await m1
        .post('/api/v1/mentor/teams')
        .send({ sessionId, name: 'Notify Squad', studentIds: [s1Id, s2Id, s3Id] })
        .expect(201)
    ).body.data;

    const s1 = request.agent(app);
    await s1.post('/api/v1/auth/login').send({ email: 'student1@projexa.local', password: 'StudentDev!2026#Change' }).expect(200);
    const s1Notifs = (await s1.get('/api/v1/notifications').expect(200)).body.data;
    assert.equal(s1Notifs.unreadCount, 1);
    assert.equal(s1Notifs.items[0].eventType, 'TEAM_INVITATION_SENT');
    assert.equal(s1Notifs.items[0].href, '/student/project');

    // 2. Failed invitation response (invalid leadershipWillingness) must NOT notify mentor
    const s1Team = (await s1.get('/api/v1/student/team').expect(200)).body.data;
    await s1
      .post(`/api/v1/student/invitations/${s1Team.invitations[0].id}/respond`)
      .send({ decision: 'accepted', leadershipWillingness: 'invalid' })
      .expect(400);
    assert.equal((await m1.get('/api/v1/notifications/unread-count').expect(200)).body.data.count, 0);

    // 3. s1 accepts, s2 accepts, s3 declined -> mentor receives 3 response notifications
    await s1
      .post(`/api/v1/student/invitations/${s1Team.invitations[0].id}/respond`)
      .send({ decision: 'accepted', leadershipWillingness: 'yes', preferredResponsibilities: ['Backend Development'] })
      .expect(200);

    const s2 = request.agent(app);
    await s2.post('/api/v1/auth/login').send({ email: 'student2@projexa.local', password: 'StudentDev!2026#Change' }).expect(200);
    const s2InvId = (await s2.get('/api/v1/student/team').expect(200)).body.data.invitations[0].id;
    await s2
      .post(`/api/v1/student/invitations/${s2InvId}/respond`)
      .send({ decision: 'accepted', leadershipWillingness: 'no' })
      .expect(200);

    const s3 = request.agent(app);
    await s3.post('/api/v1/auth/login').send({ email: 'student3@projexa.local', password: 'StudentDev!2026#Change' }).expect(200);
    const s3InvId = (await s3.get('/api/v1/student/team').expect(200)).body.data.invitations[0].id;
    await s3.post(`/api/v1/student/invitations/${s3InvId}/respond`).send({ decision: 'declined' }).expect(200);

    const m1Notifs = (await m1.get('/api/v1/notifications').expect(200)).body.data;
    assert.equal(m1Notifs.unreadCount, 3);
    assert.ok(m1Notifs.items.some((n) => n.eventType === 'TEAM_INVITATION_ACCEPTED'));
    assert.ok(m1Notifs.items.some((n) => n.eventType === 'TEAM_INVITATION_DECLINED'));

    // 4. Leader, responsibility, and finalization notifications
    await m1.post(`/api/v1/mentor/teams/${team.id}/leader`).send({ studentId: s1Id }).expect(200);
    await m1
      .put(`/api/v1/mentor/teams/${team.id}/members/${s1Id}/responsibilities`)
      .send({ responsibilities: ['Backend Development'] })
      .expect(200);
    await m1.post(`/api/v1/mentor/teams/${team.id}/finalize`).send({}).expect(200);

    const s1After = (await s1.get('/api/v1/notifications').expect(200)).body.data;
    const types = s1After.items.map((n) => n.eventType);
    assert.ok(types.includes('TEAM_LEADER_APPOINTED'));
    assert.ok(types.includes('TEAM_RESPONSIBILITIES_ASSIGNED'));
    assert.ok(types.includes('TEAM_FINALIZED'));
  } finally {
    await pool.end();
  }
});
