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

function createMemoryStorage() {
  const store = new Map();
  return {
    async put({ key, buffer }) {
      store.set(key, Buffer.from(buffer));
    },
    async get({ key }) {
      if (!store.has(key)) throw new Error(`Missing object: ${key}`);
      return store.get(key);
    },
    async remove({ key }) {
      store.delete(key);
    },
  };
}

async function setupCommunicationTest({ emailTransport = null } = {}) {
  const pool = await createPglitePool();
  await applyMigrations(pool);
  await ensureDevSeed(pool);
  const config = loadConfig({ NODE_ENV: 'test', WEB_ORIGIN: 'http://localhost:5173' });
  const identity = createLocalIdentity(pool);
  const storage = createMemoryStorage();
  const app = createApp({ pool, identity, config, storage, emailTransport });

  const admin = request.agent(app);
  await admin.post('/api/v1/auth/login').send({ email: 'admin@projexa.local', password: 'AdminDev!2026#Change' }).expect(200);

  const m1 = request.agent(app);
  await m1.post('/api/v1/auth/login').send({ email: 'mentor1@projexa.local', password: 'MentorDev!2026#Change' }).expect(200);

  const m2 = request.agent(app);
  await m2.post('/api/v1/auth/login').send({ email: 'mentor2@projexa.local', password: 'MentorDev!2026#Change' }).expect(200);

  const s1 = request.agent(app);
  await s1.post('/api/v1/auth/login').send({ email: 'student1@projexa.local', password: 'StudentDev!2026#Change' }).expect(200);

  const s2 = request.agent(app);
  await s2.post('/api/v1/auth/login').send({ email: 'student2@projexa.local', password: 'StudentDev!2026#Change' }).expect(200);

  const s3 = request.agent(app);
  await s3.post('/api/v1/auth/login').send({ email: 'student3@projexa.local', password: 'StudentDev!2026#Change' }).expect(200);

  const profilesRes = await pool.query(
    `select id, email, role::text as role from projexa.profiles where email in (
      'mentor1@projexa.local', 'mentor2@projexa.local',
      'student1@projexa.local', 'student2@projexa.local', 'student3@projexa.local'
    )`,
  );
  const byEmail = Object.fromEntries(profilesRes.rows.map((r) => [r.email, r.id]));
  const dir = await m1.get('/api/v1/mentor/directory').expect(200);
  const sessionId = dir.body.data.sessions[0].id;
  const s1Id = dir.body.data.items.find((s) => s.email === 'student1@projexa.local').id;
  const s2Id = dir.body.data.items.find((s) => s.email === 'student2@projexa.local').id;
  const s3Id = dir.body.data.items.find((s) => s.email === 'student3@projexa.local').id;
  const s1Dept = dir.body.data.items.find((s) => s.id === s1Id).department;

  await pool.query(`update projexa.student_academics set division = 'A' where profile_id = any($1::uuid[])`, [[s1Id, s2Id]]);
  await pool.query(`update projexa.student_academics set division = 'B' where profile_id = $1`, [s3Id]);

  const teamRes = await m1
    .post('/api/v1/mentor/teams')
    .send({ name: 'Comm Alpha', sessionId, studentIds: [s1Id, s2Id] })
    .expect(201);
  const teamId = teamRes.body.data.id;
  const inv1 = (await s1.get('/api/v1/student/team').expect(200)).body.data.invitations[0].id;
  const inv2 = (await s2.get('/api/v1/student/team').expect(200)).body.data.invitations[0].id;
  await s1.post(`/api/v1/student/invitations/${inv1}/respond`).send({ decision: 'accepted', leadershipWillingness: 'yes' }).expect(200);
  await s2.post(`/api/v1/student/invitations/${inv2}/respond`).send({ decision: 'accepted', leadershipWillingness: 'no' }).expect(200);

  return { pool, app, admin, m1, m2, s1, s2, s3, byEmail, sessionId, teamId, s1Dept };
}

test('communication center: admin & mentor targeting, authorization boundaries, read/ack, and multi-file uploads', async () => {
  const sentEmails = [];
  const ctx = await setupCommunicationTest({
    emailTransport: async (msg) => {
      sentEmails.push(msg);
    },
  });

  try {
    const { admin, m1, m2, s1, s2, s3, byEmail, sessionId, teamId, s1Dept } = ctx;

    // 1. Students cannot compose messages
    await s1
      .post('/api/v1/communications')
      .send({
        category: 'general_announcement',
        title: 'Unauthorized',
        message: 'Students cannot send broadcasts',
        targetScope: 'all_students',
      })
      .expect(403);

    // 2. Admin sends general announcement to all_students (no email should be sent)
    const annRes = await admin
      .post('/api/v1/communications')
      .send({
        category: 'general_announcement',
        title: 'Semester Orientation',
        message: 'Welcome to the academic project cycle.',
        isImportant: false,
        requiresAcknowledgement: true,
        targetScope: 'all_students',
      })
      .expect(201);
    assert.ok(annRes.body.data.recipientCount >= 3);
    assert.equal(sentEmails.length, 0);

    // 3. Admin sends division-targeted announcement (CO Division A -> includes student1, excludes student2)
    await admin
      .post('/api/v1/communications')
      .send({
        category: 'institutional_message',
        title: 'Division A Lab Schedule',
        message: 'Division A reports at 10 AM.',
        targetScope: 'division',
        targetFilters: { department: s1Dept, division: 'A' },
      })
      .expect(201);

    // 4. Admin sends to all_mentors
    await admin
      .post('/api/v1/communications')
      .send({
        category: 'general_announcement',
        title: 'Mentor Briefing',
        message: 'Please review team proposals this week.',
        targetScope: 'all_mentors',
      })
      .expect(201);

    const m1Ws = (await m1.get('/api/v1/communications').expect(200)).body.data;
    assert.ok(m1Ws.inbox.some((i) => i.title === 'Mentor Briefing'));

    // 5. Mentor cannot target all_students, all_mentors, or another mentor's team / non-student
    await m2
      .post('/api/v1/communications')
      .send({
        category: 'general_announcement',
        title: 'Forbidden Scope',
        message: 'Mentor cannot broadcast globally.',
        targetScope: 'all_students',
      })
      .expect(403);

    await m2
      .post('/api/v1/communications')
      .send({
        category: 'task_instruction',
        title: 'Wrong Team',
        message: 'Mentor 2 does not own team 1.',
        targetScope: 'assigned_teams',
        targetFilters: { teamIds: [teamId] },
      })
      .expect(403);

    await m1
      .post('/api/v1/communications')
      .send({
        category: 'task_instruction',
        title: 'Mentor Target Blocked',
        message: 'Cannot target another mentor.',
        targetScope: 'selected_students',
        targetFilters: { studentIds: [byEmail['mentor2@projexa.local']] },
      })
      .expect(403);

    // 6. Mentor 1 sends a Document Request to their assigned team
    const docReqRes = await m1
      .post('/api/v1/communications')
      .send({
        category: 'document_request',
        title: 'Submit SRS & Architecture Diagram',
        message: 'Upload both PDF and PNG files.',
        externalLink: 'https://example.edu/srs-template',
        submissionInstructions: 'Upload PDF and diagram PNG.',
        requiresAcknowledgement: true,
        requiresUpload: true,
        targetScope: 'assigned_teams',
        targetFilters: { teamIds: [teamId] },
      })
      .expect(201);
    const docBroadcastId = docReqRes.body.data.id;
    assert.equal(docReqRes.body.data.recipientCount, 2);

    // Student 3 (not on team1) does not see the team document request and cannot upload or acknowledge it
    const s3Ws = (await s3.get('/api/v1/communications').expect(200)).body.data;
    assert.ok(!s3Ws.inbox.some((i) => i.broadcastId === docBroadcastId));
    await s3.post(`/api/v1/communications/${docBroadcastId}/acknowledge`).send({}).expect(404);

    const pdfBuf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF');
    const pngBuf = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);

    await s3
      .post(`/api/v1/communications/${docBroadcastId}/uploads`)
      .set('Content-Type', 'application/pdf')
      .set('X-Filename', 'unauthorized.pdf')
      .send(pdfBuf)
      .expect(403);

    // 7. Student 1 uploads multiple documents (PDF + PNG), duplicate exact file is rejected (409)
    const up1 = await s1
      .post(`/api/v1/communications/${docBroadcastId}/uploads`)
      .set('Content-Type', 'application/pdf')
      .set('X-Filename', 'srs-v1.pdf')
      .send(pdfBuf)
      .expect(201);
    const up2 = await s1
      .post(`/api/v1/communications/${docBroadcastId}/uploads`)
      .set('Content-Type', 'image/png')
      .set('X-Filename', 'architecture.png')
      .send(pngBuf)
      .expect(201);
    assert.equal(up1.body.data.originalName, 'srs-v1.pdf');
    assert.equal(up2.body.data.originalName, 'architecture.png');

    await s1
      .post(`/api/v1/communications/${docBroadcastId}/uploads`)
      .set('Content-Type', 'application/pdf')
      .set('X-Filename', 'srs-v1.pdf')
      .send(pdfBuf)
      .expect(409);

    // 8. Download authorization: owning student (s1), assigned mentor (m1), and admin allowed; teammate (s2) & unrelated mentor (m2) denied (403)
    await s1.get(`/api/v1/communications/uploads/${up1.body.data.id}`).expect(200);
    await m1.get(`/api/v1/communications/uploads/${up1.body.data.id}`).expect(200);
    await admin.get(`/api/v1/communications/uploads/${up1.body.data.id}`).expect(200);
    await s2.get(`/api/v1/communications/uploads/${up1.body.data.id}`).expect(403);
    await m2.get(`/api/v1/communications/uploads/${up1.body.data.id}`).expect(403);

    // 9. Read vs Acknowledge tracking
    await s1.post(`/api/v1/communications/${docBroadcastId}/acknowledge`).send({}).expect(200);
    const s1Ws = (await s1.get('/api/v1/communications').expect(200)).body.data;
    const s1Item = s1Ws.inbox.find((i) => i.broadcastId === docBroadcastId);
    assert.ok(s1Item.readAt);
    assert.ok(s1Item.acknowledgedAt);
    assert.equal(s1Item.uploads.length, 2);

    const s2Ws = (await s2.get('/api/v1/communications').expect(200)).body.data;
    assert.ok(s2Ws.inbox.some((i) => i.title === 'Division A Lab Schedule'));
    assert.ok(!s3Ws.inbox.some((i) => i.title === 'Division A Lab Schedule'));
    assert.ok(s1Ws.inbox.some((i) => i.title === 'Division A Lab Schedule'));

    // Sent tracking reflects read, ack, and uploads
    const m1WsAfter = (await m1.get('/api/v1/communications').expect(200)).body.data;
    const sentDoc = m1WsAfter.sent.find((s) => s.id === docBroadcastId);
    assert.equal(sentDoc.totalRecipients, 2);
    assert.equal(sentDoc.acknowledgedCount, 1);
    assert.equal(sentDoc.uploadedRecipientCount, 1);

    // Academic session targeting works
    const sessRes = await admin
      .post('/api/v1/communications')
      .send({
        category: 'general_announcement',
        title: 'Session Check',
        message: 'Session wide notice.',
        targetScope: 'academic_session',
        targetFilters: { sessionId },
      })
      .expect(201);
    assert.ok(sessRes.body.data.recipientCount >= 2);
  } finally {
    await ctx.pool.end();
  }
});

test('communication center: important-only email delivery, failure isolation, unconfigured warning, and safe retry', async () => {
  let failStudent2 = true;
  const delivered = [];
  const ctx = await setupCommunicationTest({
    emailTransport: async (msg) => {
      if (failStudent2 && msg.to === 'student2@projexa.local') {
        throw new Error('Transient SMTP failure');
      }
      delivered.push(msg.to);
    },
  });

  try {
    const { m1, s2, teamId } = ctx;

    // Important message to team (student1 succeeds, student2 fails)
    const impRes = await m1
      .post('/api/v1/communications')
      .send({
        category: 'important_announcement',
        title: 'Urgent Viva Schedule',
        message: 'Report to Lab 2 at 9 AM sharp.',
        isImportant: true,
        targetScope: 'assigned_teams',
        targetFilters: { teamIds: [teamId] },
      })
      .expect(201);

    const broadcastId = impRes.body.data.id;
    assert.deepEqual(delivered, ['student1@projexa.local']);

    // In-app notification was NOT lost when email failed for student2
    const s2Ws = (await s2.get('/api/v1/communications').expect(200)).body.data;
    const s2Item = s2Ws.inbox.find((i) => i.broadcastId === broadcastId);
    assert.ok(s2Item);
    assert.equal(s2Item.emailStatus, 'failed');

    // Retry sends ONLY to failed recipient (student2), never duplicates student1
    failStudent2 = false;
    const retryRes = await m1.post(`/api/v1/communications/${broadcastId}/retry-emails`).send({}).expect(200);
    assert.equal(retryRes.body.data.sentCount, 2);
    assert.equal(retryRes.body.data.failedCount, 0);
    assert.deepEqual(delivered, ['student1@projexa.local', 'student2@projexa.local']);
  } finally {
    await ctx.pool.end();
  }
});

test('communication center: unconfigured SMTP marks unconfigured honestly and preserves in-app delivery', async () => {
  const ctx = await setupCommunicationTest({ emailTransport: null });
  try {
    const { m1, s1, teamId } = ctx;
    const res = await m1
      .post('/api/v1/communications')
      .send({
        category: 'important_announcement',
        title: 'Unconfigured SMTP Notice',
        message: 'Should still deliver in-app.',
        isImportant: true,
        targetScope: 'assigned_teams',
        targetFilters: { teamIds: [teamId] },
      })
      .expect(201);

    const s1Ws = (await s1.get('/api/v1/communications').expect(200)).body.data;
    assert.equal(s1Ws.emailService.configured, false);
    const item = s1Ws.inbox.find((i) => i.broadcastId === res.body.data.id);
    assert.ok(item);
    assert.equal(item.emailStatus, 'unconfigured');
  } finally {
    await ctx.pool.end();
  }
});
