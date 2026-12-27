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
  title: 'Meetings & Attendance Verification Project',
  domain: 'Software Engineering',
  abstract: 'Combined scheduling, Present/Absent attendance, journals, and action items.',
  problem: 'Teams need structured mentor meetings and reliable attendance records.',
  objectives: 'Support requests, direct scheduling, attendance, journals, and action items.',
  solution: 'PostgreSQL meeting tables with IST scheduling and immutable history.',
  technology: 'React, TypeScript, Node.js, PostgreSQL',
  scope: 'Phase 03.8',
  outcomes: 'Verified meetings and attendance ecosystem.',
};

async function setupMeetingScenario() {
  const pool = await createPglitePool();
  await applyMigrations(pool);
  await ensureDevSeed(pool);
  const storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'projexa-mtg-test-'));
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
      .send({ sessionId, name: 'Meeting Alpha', studentIds: [s1Id, s2Id, s3Id] })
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
    milestoneId: null,
  };
}

async function cleanupScenario(ctx) {
  await fs.rm(ctx.storageDir, { recursive: true, force: true }).catch(() => {});
  await ctx.pool.end().catch(() => {});
}

test('Meetings scheduling: mentor direct creation, student requests, 4-action review, conflicts, reschedule, cancellation & URL validation', async () => {
  const ctx = await setupMeetingScenario();
  try {
    // Student cannot directly create an official meeting; non-owning mentor & admin blocked
    await ctx.s1
      .post('/api/v1/meetings/actions')
      .send({
        action: 'createMeeting',
        teamId: ctx.teamId,
        body: { title: 'Blocked', agenda: 'Direct student', meetingDate: '2027-01-10', startTime: '10:00', durationMinutes: 30, mode: 'offline', venue: 'Lab 1' },
      })
      .expect(403);
    await ctx.m2
      .post('/api/v1/meetings/actions')
      .send({
        action: 'createMeeting',
        teamId: ctx.teamId,
        body: { title: 'Wrong Mentor', agenda: 'Unauthorized', meetingDate: '2027-01-10', startTime: '10:00', durationMinutes: 30, mode: 'offline', venue: 'Lab 1' },
      })
      .expect(403);
    await ctx.admin
      .post('/api/v1/meetings/actions')
      .send({
        action: 'createMeeting',
        teamId: ctx.teamId,
        body: { title: 'Admin Blocked', agenda: 'Read only', meetingDate: '2027-01-10', startTime: '10:00', durationMinutes: 30, mode: 'offline', venue: 'Lab 1' },
      })
      .expect(403);

    // Invalid online URL (http://, javascript:) and missing offline venue rejected
    await ctx.m1
      .post('/api/v1/meetings/actions')
      .send({
        action: 'createMeeting',
        teamId: ctx.teamId,
        body: { title: 'Bad URL', agenda: 'Test', meetingDate: '2027-01-10', startTime: '10:00', durationMinutes: 30, mode: 'online', venue: 'http://meet.google.com/abc' },
      })
      .expect(400);
    await ctx.m1
      .post('/api/v1/meetings/actions')
      .send({
        action: 'createMeeting',
        teamId: ctx.teamId,
        body: { title: 'Bad Offline', agenda: 'Test', meetingDate: '2027-01-10', startTime: '10:00', durationMinutes: 30, mode: 'offline', venue: '' },
      })
      .expect(400);

    // Mentor directly schedules online meeting using external HTTPS link
    const directRes = await ctx.m1
      .post('/api/v1/meetings/actions')
      .send({
        action: 'createMeeting',
        teamId: ctx.teamId,
        body: {
          title: 'Architecture Review',
          agenda: 'Review API contracts and DB schema.',
          meetingDate: '2027-01-10',
          startTime: '10:00',
          durationMinutes: 45,
          mode: 'online',
          venue: 'https://meet.google.com/abc-defg-hij',
          projectId: ctx.projectId,
          milestoneId: ctx.milestoneId,
          participantIds: [ctx.s1Id, ctx.s2Id],
        },
      })
      .expect(200);
    const mtg1Id = directRes.body.data.id;

    // Overlapping schedule conflict rejected (409)
    await ctx.m1
      .post('/api/v1/meetings/actions')
      .send({
        action: 'createMeeting',
        teamId: ctx.teamId,
        body: {
          title: 'Overlapping Meeting',
          agenda: 'Should conflict',
          meetingDate: '2027-01-10',
          startTime: '10:15',
          durationMinutes: 30,
          mode: 'offline',
          venue: 'Room 201',
          participantIds: [ctx.s1Id],
        },
      })
      .expect(409);

    // Student 2 submits individual meeting request -> absent from confirmed meetings until mentor approval
    const req1 = await ctx.s2
      .post('/api/v1/meetings/actions')
      .send({
        action: 'createRequest',
        teamId: ctx.teamId,
        body: {
          scope: 'individual',
          title: '1:1 Guidance',
          agenda: 'Clarify task breakdown.',
          meetingDate: '2027-01-12',
          startTime: '14:00',
          durationMinutes: 30,
          mode: 'offline',
          venue: 'Mentor Cabin 4',
        },
      })
      .expect(200);

    let wsS2 = (await ctx.s2.get('/api/v1/meetings').expect(200)).body.data;
    assert.equal(wsS2.meetings.length, 1);
    assert.equal(wsS2.requests.length, 1);

    // Mentor requests changes -> student resubmits -> Mentor Modify & Approve
    await ctx.m1
      .post('/api/v1/meetings/actions')
      .send({ action: 'reviewRequest', id: req1.body.data.id, revision: 1, decision: 'corrections', reason: 'Add specific questions to agenda.' })
      .expect(200);

    await ctx.s2
      .post('/api/v1/meetings/actions')
      .send({
        action: 'resubmitRequest',
        id: req1.body.data.id,
        revision: 2,
        body: {
          scope: 'individual',
          title: '1:1 Guidance',
          agenda: 'Clarify task breakdown and milestone deliverables.',
          meetingDate: '2027-01-12',
          startTime: '14:00',
          durationMinutes: 30,
          mode: 'offline',
          venue: 'Mentor Cabin 4',
        },
      })
      .expect(200);

    const modApp = await ctx.m1
      .post('/api/v1/meetings/actions')
      .send({
        action: 'reviewRequest',
        id: req1.body.data.id,
        revision: 3,
        decision: 'modify_approve',
        reason: 'Moved to 15:00 IST in Room 302.',
        body: {
          title: '1:1 Guidance Session',
          agenda: 'Clarify task breakdown and milestone deliverables.',
          meetingDate: '2027-01-12',
          startTime: '15:00',
          durationMinutes: 30,
          mode: 'offline',
          venue: 'Room 302',
          participantIds: [ctx.s2Id],
        },
      })
      .expect(200);
    assert.ok(modApp.body.data.meetingId);

    // Duplicate approval blocked (409)
    await ctx.m1
      .post('/api/v1/meetings/actions')
      .send({ action: 'reviewRequest', id: req1.body.data.id, revision: 3, decision: 'approve' })
      .expect(409);

    // Reschedule & Cancel preserve history; cancelled online meeting hides venue link
    await ctx.m1
      .post('/api/v1/meetings/actions')
      .send({
        action: 'rescheduleMeeting',
        id: mtg1Id,
        revision: 1,
        reason: 'Shifted 1 hour later.',
        body: { meetingDate: '2027-01-10', startTime: '11:00', durationMinutes: 45 },
      })
      .expect(200);

    await ctx.m1
      .post('/api/v1/meetings/actions')
      .send({ action: 'cancelMeeting', id: mtg1Id, revision: 2, reason: 'Postponed due to lab maintenance.' })
      .expect(200);

    wsS2 = (await ctx.s2.get('/api/v1/meetings').expect(200)).body.data;
    const cancelledMtg = wsS2.meetings.find((m) => m.id === mtg1Id);
    assert.equal(cancelledMtg.state, 'cancelled');
    assert.equal(cancelledMtg.venue, '');
    assert.equal(cancelledMtg.scheduleHistory.length, 3);
  } finally {
    await cleanupScenario(ctx);
  }
});

test('Meetings attendance: Present/Absent only, eligibility, individual & team percentages, zero-denominator N/A, corrections & membership safeguards', async () => {
  const ctx = await setupMeetingScenario();
  try {
    // Zero eligible attendance -> percent === null (N/A)
    let wsS1 = (await ctx.s1.get('/api/v1/meetings').expect(200)).body.data;
    assert.equal(wsS1.personalAttendance.percent, null);
    assert.equal(wsS1.teamAttendanceSummary.percent, null);

    // Create a future meeting and verify attendance cannot be finalized for future meetings (409)
    const futRes = await ctx.m1
      .post('/api/v1/meetings/actions')
      .send({
        action: 'createMeeting',
        teamId: ctx.teamId,
        body: { title: 'Future Review', agenda: 'Upcoming', meetingDate: '2028-02-10', startTime: '10:00', durationMinutes: 30, mode: 'offline', venue: 'Lab 2', participantIds: [ctx.s1Id, ctx.s2Id] },
      })
      .expect(200);
    await ctx.m1
      .post('/api/v1/meetings/actions')
      .send({
        action: 'markAttendance',
        id: futRes.body.data.id,
        entries: [
          { studentId: ctx.s1Id, status: 'present' },
          { studentId: ctx.s2Id, status: 'present' },
        ],
      })
      .expect(409);

    // Create two past meetings (one with s1 & s2, one with s1, s2 & s3) by scheduling and adjusting starts_at in test DB
    const mA = (
      await ctx.m1
        .post('/api/v1/meetings/actions')
        .send({
          action: 'createMeeting',
          teamId: ctx.teamId,
          body: { title: 'Past Meeting 1', agenda: 'Sprint kickoff', meetingDate: '2026-12-01', startTime: '10:00', durationMinutes: 30, mode: 'offline', venue: 'Room 101', participantIds: [ctx.s1Id, ctx.s2Id] },
        })
        .expect(200)
    ).body.data.id;

    const mB = (
      await ctx.m1
        .post('/api/v1/meetings/actions')
        .send({
          action: 'createMeeting',
          teamId: ctx.teamId,
          body: { title: 'Past Meeting 2', agenda: 'Mid check-in', meetingDate: '2026-12-05', startTime: '10:00', durationMinutes: 30, mode: 'offline', venue: 'Room 101', participantIds: [ctx.s1Id, ctx.s2Id, ctx.s3Id] },
        })
        .expect(200)
    ).body.data.id;

    // Invalid status (excused / late) rejected; student, non-owning mentor, admin blocked
    await ctx.m1
      .post('/api/v1/meetings/actions')
      .send({
        action: 'markAttendance',
        id: mA,
        description: 'Test attendance validation',
        entries: [
          { studentId: ctx.s1Id, status: 'excused' },
          { studentId: ctx.s2Id, status: 'present' },
        ],
      })
      .expect(400);
    await ctx.s1
      .post('/api/v1/meetings/actions')
      .send({ action: 'markAttendance', id: mA, description: 'Test', entries: [{ studentId: ctx.s1Id, status: 'present' }, { studentId: ctx.s2Id, status: 'present' }] })
      .expect(403);
    await ctx.admin
      .post('/api/v1/meetings/actions')
      .send({ action: 'markAttendance', id: mA, description: 'Test', entries: [{ studentId: ctx.s1Id, status: 'present' }, { studentId: ctx.s2Id, status: 'present' }] })
      .expect(403);

    // Mentor marks mA: s1=present, s2=absent; mB: s1=present, s2=present, s3=absent
    await ctx.m1
      .post('/api/v1/meetings/actions')
      .send({
        action: 'markAttendance',
        id: mA,
        description: 'Sprint kickoff completed with attendance recorded.',
        entries: [
          { studentId: ctx.s1Id, status: 'present', remarks: 'On time' },
          { studentId: ctx.s2Id, status: 'absent', remarks: 'Uninformed' },
        ],
      })
      .expect(200);
    await ctx.m1
      .post('/api/v1/meetings/actions')
      .send({
        action: 'markAttendance',
        id: mB,
        description: 'Mid check-in completed with attendance recorded.',
        entries: [
          { studentId: ctx.s1Id, status: 'present' },
          { studentId: ctx.s2Id, status: 'present' },
          { studentId: ctx.s3Id, status: 'absent' },
        ],
      })
      .expect(200);

    // Verify formulas:
    // s1: 2/2 = 100%, s2: 1/2 = 50%, Team: (2 + 1) / (2 + 3) = 3/5 = 60%
    wsS1 = (await ctx.s1.get('/api/v1/meetings').expect(200)).body.data;
    const wsS2 = (await ctx.s2.get('/api/v1/meetings').expect(200)).body.data;
    assert.equal(wsS1.personalAttendance.percent, 100);
    assert.equal(wsS2.personalAttendance.percent, 50);
    assert.equal(wsS1.teamAttendanceSummary.percent, 60);

    // Student 2 requests attendance correction (absent -> present) -> Mentor approves -> s2=100%, Team=4/5=80%
    const corrReq = await ctx.s2
      .post('/api/v1/meetings/actions')
      .send({ action: 'requestAttendanceCorrection', id: mA, requestedStatus: 'present', reason: 'Joined after network drop.' })
      .expect(200);
    await ctx.m1
      .post('/api/v1/meetings/actions')
      .send({ action: 'reviewAttendanceCorrection', id: mA, correctionId: corrReq.body.data.id, decision: 'approved', reason: 'Confirmed participation.' })
      .expect(200);

    const wsS2After = (await ctx.s2.get('/api/v1/meetings').expect(200)).body.data;
    assert.equal(wsS2After.personalAttendance.percent, 100);
    assert.equal(wsS2After.teamAttendanceSummary.percent, 80);

    // Removing s2 from team excludes s2 from future scheduled meeting without rewriting historical mA/mB
    await ctx.m1
      .post(`/api/v1/mentor/teams/${ctx.teamId}/members/${ctx.s2Id}/remove`)
      .send({ reason: 'Transferred to another team.' })
      .expect(200);
    const wsM1 = (await ctx.m1.get('/api/v1/meetings').expect(200)).body.data;
    const futMtg = wsM1.meetings.find((m) => m.id === futRes.body.data.id);
    const s2Part = futMtg.participants.find((p) => p.studentId === ctx.s2Id);
    assert.ok(s2Part.removedAt);
  } finally {
    await cleanupScenario(ctx);
  }
});

test('Meetings journals, private student notes, attachments, action items -> task proposals, dashboards, notifications & Admin read-only', async () => {
  const ctx = await setupMeetingScenario();
  try {
    const mId = (
      await ctx.m1
        .post('/api/v1/meetings/actions')
        .send({
          action: 'createMeeting',
          teamId: ctx.teamId,
          body: {
            title: 'Design & Deliverables Sync',
            agenda: 'Review milestones and assign follow-ups.',
            meetingDate: '2026-12-10',
            startTime: '11:00',
            durationMinutes: 45,
            mode: 'online',
            venue: 'https://meet.google.com/xyz-1234-abc',
            projectId: ctx.projectId,
            milestoneId: ctx.milestoneId,
            participantIds: [ctx.s1Id, ctx.s2Id],
          },
        })
        .expect(200)
    ).body.data.id;

    // Student cannot overwrite official journal
    await ctx.s1
      .post('/api/v1/meetings/actions')
      .send({ action: 'saveJournal', id: mId, body: { discussionSummary: 'Tamper' } })
      .expect(403);

    // Mentor publishes journal v1, then updates v2 preserving version history
    await ctx.m1
      .post('/api/v1/meetings/actions')
      .send({
        action: 'saveJournal',
        id: mId,
        body: {
          discussionSummary: 'Reviewed milestone progress.',
          mentorFeedback: 'Keep API docs updated.',
          decisionsMade: 'Proceed with Phase 1.',
        },
      })
      .expect(200);
    await ctx.m1
      .post('/api/v1/meetings/actions')
      .send({
        action: 'saveJournal',
        id: mId,
        body: {
          discussionSummary: 'Reviewed milestone progress and test plan.',
          mentorFeedback: 'Keep API docs updated.',
          decisionsMade: 'Proceed with Phase 1.',
          changeReason: 'Added test plan note.',
        },
      })
      .expect(200);

    // Private student notes isolated per student
    await ctx.s1
      .post('/api/v1/meetings/actions')
      .send({ action: 'saveStudentNote', id: mId, content: 'S1 private reminder' })
      .expect(200);

    const wsS1 = (await ctx.s1.get('/api/v1/meetings').expect(200)).body.data;
    const wsS2 = (await ctx.s2.get('/api/v1/meetings').expect(200)).body.data;
    assert.equal(wsS1.meetings[0].journal.versions.length, 2);
    assert.equal(wsS1.meetings[0].myNote, 'S1 private reminder');
    assert.equal(wsS2.meetings[0].myNote, '');

    // Attachments upload & authorized download; cross-team s4 blocked; does NOT create evidence
    const attRes = await ctx.s1
      .put(`/api/v1/meetings/${mId}/attachments`)
      .set('Content-Type', 'application/octet-stream')
      .set('X-Document-Name', 'notes.png')
      .send(PNG_BYTES)
      .expect(201);
    await ctx.s2.get(`/api/v1/meetings/${mId}/attachments/${attRes.body.data.id}`).expect(200);
    await ctx.s4.get(`/api/v1/meetings/${mId}/attachments/${attRes.body.data.id}`).expect(403);
    const evList = (await ctx.s1.get(`/api/v1/evidence?projectId=${ctx.projectId}`).expect(200)).body.data;
    assert.equal(evList.items.length, 0);

    // Action item -> task proposal draft (requires mentor approval; prevents duplicate conversion)
    const aiRes = await ctx.m1
      .post('/api/v1/meetings/actions')
      .send({
        action: 'addActionItem',
        id: mId,
        body: {
          title: 'Write API Integration Tests',
          description: 'Cover all endpoints.',
          dueOn: '2026-12-28',
          milestoneId: ctx.milestoneId,
          assigneeIds: [ctx.s1Id],
        },
      })
      .expect(200);

    const convRes = await ctx.s1
      .post('/api/v1/meetings/actions')
      .send({ action: 'convertActionItemToTask', id: mId, actionItemId: aiRes.body.data.id })
      .expect(200);
    assert.ok(convRes.body.data.taskProposalId);

    // Duplicate conversion rejected (409)
    await ctx.s1
      .post('/api/v1/meetings/actions')
      .send({ action: 'convertActionItemToTask', id: mId, actionItemId: aiRes.body.data.id })
      .expect(409);

    // Task proposal is in 'draft', NOT an official task yet
    const taskWs = (await ctx.s1.get(`/api/v1/tasks/${ctx.projectId}`).expect(200)).body.data;
    assert.equal(taskWs.tasks.length, 0);
    assert.equal(taskWs.proposals.length, 1);
    assert.equal(taskWs.proposals[0].state, 'draft');

    // Dashboards, notifications, and Admin read-only monitoring
    const sDash = (await ctx.s1.get('/api/v1/student/dashboard').expect(200)).body.data;
    assert.equal(sDash.meetings.available, true);
    assert.equal(sDash.meetings.actionItemsCount, 0);
    const mDash = (await ctx.m1.get('/api/v1/mentor/dashboard').expect(200)).body.data;
    assert.equal(mDash.meetingsAwaitingAttendance, 1);

    const sNotif = (await ctx.s1.get('/api/v1/notifications?category=meeting').expect(200)).body.data;
    assert.ok(sNotif.items.length >= 1);

    const adminMon = (await ctx.admin.get('/api/v1/admin/meetings').expect(200)).body.data;
    assert.equal(adminMon.stats.totalMeetings, 1);
    assert.equal(adminMon.items[0].venue, undefined);
  } finally {
    await cleanupScenario(ctx);
  }
});

test('Meeting completion and verification: no time restriction, present/absent isolation, privacy, attendance corrections, and legacy preservation', async () => {
  const ctx = await setupMeetingScenario();
  try {
    // 1. Schedule a future meeting (Confirmed) and a past meeting (for legacy markAttendance check)
    const futureRes = await ctx.m1
      .post('/api/v1/meetings/actions')
      .send({
        action: 'createMeeting',
        teamId: ctx.teamId,
        body: {
          title: 'Future Architecture Check',
          agenda: 'Review architecture early',
          meetingDate: '2029-05-10',
          startTime: '11:00',
          durationMinutes: 45,
          mode: 'offline',
          venue: 'Room 302',
          participantIds: [ctx.s1Id, ctx.s2Id, ctx.s3Id],
        },
      })
      .expect(200);
    const futureId = futureRes.body.data.id;

    const pastRes = await ctx.m1
      .post('/api/v1/meetings/actions')
      .send({
        action: 'createMeeting',
        teamId: ctx.teamId,
        body: {
          title: 'Legacy Completed Meeting',
          agenda: 'Past meeting without completion description',
          meetingDate: '2024-02-10',
          startTime: '10:00',
          durationMinutes: 30,
          mode: 'offline',
          venue: 'Lab 1',
          participantIds: [ctx.s1Id, ctx.s2Id],
        },
      })
      .expect(200);
    const pastId = pastRes.body.data.id;
    // Legacy markAttendance cannot bypass mandatory mentor description for a scheduled meeting
    await ctx.m1
      .post('/api/v1/meetings/actions')
      .send({
        action: 'markAttendance',
        id: pastId,
        entries: [{ studentId: ctx.s1Id, status: 'present' }, { studentId: ctx.s2Id, status: 'present' }],
      })
      .expect(400);

    // Simulate an existing pre-0020 historical completed meeting (state='completed', completion_description=NULL)
    await ctx.m1
      .post('/api/v1/meetings/actions')
      .send({
        action: 'completeMeeting',
        id: pastId,
        entries: [{ studentId: ctx.s1Id, status: 'present' }, { studentId: ctx.s2Id, status: 'present' }],
        description: 'Temp description before simulating legacy null',
      })
      .expect(200);
    await ctx.pool.query(`update projexa.meetings set completion_description = null where id = $1`, [pastId]);

    // 2. Reject missing description or non-mentor completion
    await ctx.s1
      .post('/api/v1/meetings/actions')
      .send({
        action: 'completeMeeting',
        id: futureId,
        entries: [
          { studentId: ctx.s1Id, status: 'present' },
          { studentId: ctx.s2Id, status: 'present' },
          { studentId: ctx.s3Id, status: 'absent' },
        ],
        description: 'Student cannot complete',
      })
      .expect(403);
    await ctx.admin
      .post('/api/v1/meetings/actions')
      .send({
        action: 'completeMeeting',
        id: futureId,
        entries: [
          { studentId: ctx.s1Id, status: 'present' },
          { studentId: ctx.s2Id, status: 'present' },
          { studentId: ctx.s3Id, status: 'absent' },
        ],
        description: 'Admin cannot complete',
      })
      .expect(403);
    await ctx.m1
      .post('/api/v1/meetings/actions')
      .send({
        action: 'completeMeeting',
        id: futureId,
        entries: [
          { studentId: ctx.s1Id, status: 'present' },
          { studentId: ctx.s2Id, status: 'present' },
          { studentId: ctx.s3Id, status: 'absent' },
        ],
        description: 'no',
      })
      .expect(400);

    // 3. Mentor completes future meeting immediately (no time restriction): s1=present, s2=present, s3=absent
    const compRes = await ctx.m1
      .post('/api/v1/meetings/actions')
      .send({
        action: 'completeMeeting',
        id: futureId,
        entries: [
          { studentId: ctx.s1Id, status: 'present' },
          { studentId: ctx.s2Id, status: 'present' },
          { studentId: ctx.s3Id, status: 'absent' },
        ],
        description: 'Reviewed API design and assigned database schema tasks.',
      })
      .expect(200);
    assert.equal(compRes.body.data.state, 'completed');
    assert.equal(compRes.body.data.verificationStatus, 'awaiting_verification');

    // Present students notified; absent student does not get MEETING_VERIFICATION_REQUIRED
    const s1Notifs = (await ctx.s1.get('/api/v1/notifications?category=meeting').expect(200)).body.data.items;
    const s3Notifs = (await ctx.s3.get('/api/v1/notifications?category=meeting').expect(200)).body.data.items;
    assert.ok(s1Notifs.some((n) => n.eventType === 'MEETING_VERIFICATION_REQUIRED'));
    assert.equal(s3Notifs.some((n) => n.eventType === 'MEETING_VERIFICATION_REQUIRED'), false);

    // 4. Absent student (s3), non-participant (s4), and mentor rejected from submitMeetingSummary
    await ctx.s3
      .post('/api/v1/meetings/actions')
      .send({ action: 'submitMeetingSummary', id: futureId, description: 'Absent student trying to submit' })
      .expect(403);
    await ctx.s4
      .post('/api/v1/meetings/actions')
      .send({ action: 'submitMeetingSummary', id: futureId, description: 'Cross-team student trying to submit' })
      .expect(403);
    await ctx.m1
      .post('/api/v1/meetings/actions')
      .send({ action: 'submitMeetingSummary', id: futureId, description: 'Mentor cannot submit student summary' })
      .expect(403);

    // 5. Present student s1 submits summary -> 1 of 2, awaiting_verification; duplicate rejected (409)
    const sum1 = await ctx.s1
      .post('/api/v1/meetings/actions')
      .send({ action: 'submitMeetingSummary', id: futureId, description: 'Agreed on REST endpoints and migration 0020.' })
      .expect(200);
    assert.equal(sum1.body.data.verificationStatus, 'awaiting_verification');
    assert.deepEqual(sum1.body.data.verificationProgress, { submitted: 1, total: 2 });

    await ctx.s1
      .post('/api/v1/meetings/actions')
      .send({ action: 'submitMeetingSummary', id: futureId, description: 'Duplicate attempt' })
      .expect(409);

    // Privacy check: s2 has NOT submitted yet, so s2 must NOT see s1's summary OR mentor's completionDescription; absent s3 also cannot see completionDescription
    const wsS2Before = (await ctx.s2.get('/api/v1/meetings').expect(200)).body.data;
    const futureS2Before = wsS2Before.meetings.find((m) => m.id === futureId);
    assert.equal(futureS2Before.canSubmitSummary, true);
    assert.equal(futureS2Before.studentSummaries.length, 0);
    assert.equal(futureS2Before.completionDescription, null);

    const wsS3Before = (await ctx.s3.get('/api/v1/meetings').expect(200)).body.data;
    const futureS3Before = wsS3Before.meetings.find((m) => m.id === futureId);
    assert.equal(futureS3Before.canSubmitSummary, false);
    assert.equal(futureS3Before.completionDescription, null);

    // 6. Present student s2 submits summary (concurrently with a duplicate) -> 1 succeeds (200), 1 rejected (409) -> 2 of 2, verified!
    const [concA, concB] = await Promise.all([
      ctx.s2
        .post('/api/v1/meetings/actions')
        .send({ action: 'submitMeetingSummary', id: futureId, description: 'Confirmed frontend modal requirements.' }),
      ctx.s2
        .post('/api/v1/meetings/actions')
        .send({ action: 'submitMeetingSummary', id: futureId, description: 'Concurrent duplicate attempt.' }),
    ]);
    const concStatuses = [concA.status, concB.status].sort((a, b) => a - b);
    assert.deepEqual(concStatuses, [200, 409]);
    const sum2 = concA.status === 200 ? concA : concB;
    assert.equal(sum2.body.data.verificationStatus, 'verified');
    assert.deepEqual(sum2.body.data.verificationProgress, { submitted: 2, total: 2 });

    // Now s2 sees both student summaries and mentor's completionDescription; historical pastId remains 'legacy' (not falsely 'verified')
    const wsS2After = (await ctx.s2.get('/api/v1/meetings').expect(200)).body.data;
    const futureS2After = wsS2After.meetings.find((m) => m.id === futureId);
    const pastS2 = wsS2After.meetings.find((m) => m.id === pastId);
    assert.equal(futureS2After.verificationStatus, 'verified');
    assert.equal(futureS2After.studentSummaries.length, 2);
    assert.equal(futureS2After.completionDescription, 'Reviewed API design and assigned database schema tasks.');
    assert.equal(pastS2.verificationStatus, 'legacy');

    // 7. Attendance correction: s3 corrected absent -> present => recalculates to awaiting_verification (2 of 3)
    await ctx.m1
      .post('/api/v1/meetings/actions')
      .send({
        action: 'correctAttendance',
        id: futureId,
        studentId: ctx.s3Id,
        status: 'present',
        reason: 'Joined late after roll call',
      })
      .expect(200);

    const wsM1AfterCorr = (await ctx.m1.get('/api/v1/meetings').expect(200)).body.data;
    const futureCorr1 = wsM1AfterCorr.meetings.find((m) => m.id === futureId);
    assert.equal(futureCorr1.verificationStatus, 'awaiting_verification');
    assert.deepEqual(futureCorr1.verificationProgress, { submitted: 2, total: 3 });

    // Correct s3 back to absent => recalculates to verified (2 of 2), preserving historical summaries
    await ctx.m1
      .post('/api/v1/meetings/actions')
      .send({
        action: 'correctAttendance',
        id: futureId,
        studentId: ctx.s3Id,
        status: 'absent',
        reason: 'Mistaken correction',
      })
      .expect(200);
    const wsM1AfterCorr2 = (await ctx.m1.get('/api/v1/meetings').expect(200)).body.data;
    const futureCorr2 = wsM1AfterCorr2.meetings.find((m) => m.id === futureId);
    assert.equal(futureCorr2.verificationStatus, 'verified');
    assert.deepEqual(futureCorr2.verificationProgress, { submitted: 2, total: 2 });

    // 8. Admin read-only monitoring & existing progress 40/40/20 calculation preserved
    const adminMon = (await ctx.admin.get('/api/v1/admin/meetings').expect(200)).body.data;
    const futureAdmin = adminMon.items.find((m) => m.id === futureId);
    assert.equal(futureAdmin.verificationStatus, 'verified');
    assert.deepEqual(futureAdmin.verificationProgress, { submitted: 2, total: 2 });
    assert.equal(futureAdmin.studentSummaries.length, 2);

    const prog = (await ctx.s1.get('/api/v1/progress').expect(200)).body.data;
    assert.equal(prog.individual.components.attendance.percent, 100);
  } finally {
    await cleanupScenario(ctx);
  }
});

test('Checkpoint 4: meeting-driven tasks (Held/Not-Held, leader/substitute shared report, points, next-meeting deadlines, carry-forward & evidence)', async () => {
  const ctx = await setupMeetingScenario();
  try {
    // 1. Mentor schedules meeting 1; marks Not Held & reschedules
    const m1Res = await ctx.m1
      .post('/api/v1/meetings/actions')
      .send({
        action: 'createMeeting',
        teamId: ctx.teamId,
        body: {
          title: 'Sprint 1 Planning',
          agenda: '',
          meetingDate: '2029-07-01',
          startTime: '10:00',
          durationMinutes: 45,
          mode: 'offline',
          venue: 'Room 201',
          participantIds: [ctx.s1Id, ctx.s2Id, ctx.s3Id],
        },
      })
      .expect(200);
    const mtgId = m1Res.body.data.id;

    await ctx.m1
      .post('/api/v1/meetings/actions')
      .send({
        action: 'markOutcome',
        id: mtgId,
        outcome: 'not_held',
        reason: 'Lab maintenance',
        reschedule: {
          meetingDate: '2029-07-03',
          startTime: '11:00',
          durationMinutes: 45,
          mode: 'offline',
          venue: 'Room 202',
        },
      })
      .expect(200);

    // 2. Mentor marks Held; leader s1 is absent, s2 & s3 are present; mentor authorizes s2
    await ctx.m1
      .post('/api/v1/meetings/actions')
      .send({
        action: 'markOutcome',
        id: mtgId,
        outcome: 'held',
        entries: [
          { studentId: ctx.s1Id, status: 'absent' },
          { studentId: ctx.s2Id, status: 'present' },
          { studentId: ctx.s3Id, status: 'present' },
        ],
        authorizedReporterId: ctx.s2Id,
      })
      .expect(200);

    // Absent leader s1, unauthorized s3, and cross-team s4 cannot edit/submit report
    await ctx.s1
      .post('/api/v1/meetings/actions')
      .send({ action: 'submitMeetingReport', id: mtgId, meetingNotes: 'Leader absent trying to submit' })
      .expect(403);
    await ctx.s3
      .post('/api/v1/meetings/actions')
      .send({ action: 'submitMeetingReport', id: mtgId, meetingNotes: 'Unauthorized member trying to submit' })
      .expect(403);

    // Assigning non-team member s4 in proposedTasks is rejected (403)
    await ctx.s2
      .post('/api/v1/meetings/actions')
      .send({
        action: 'submitMeetingReport',
        id: mtgId,
        meetingNotes: 'Valid meeting notes for sprint 1.',
        proposedTasks: [{ clientKey: 'bad', title: 'Bad assignee task', description: 'Test', assigneeIds: [ctx.s4Id] }],
      })
      .expect(403);

    // 3. Authorized present member s2 submits shared report -> mentor requests changes -> s2 resubmits
    const sub1 = await ctx.s2
      .post('/api/v1/meetings/actions')
      .send({
        action: 'submitMeetingReport',
        id: mtgId,
        meetingNotes: 'Discussed API design and schema.',
        proposedTasks: [
          { clientKey: 't1', title: 'Implement Auth Routes', description: 'JWT & cookies', assigneeIds: [ctx.s2Id] },
          { clientKey: 't2', title: 'Build Task Board UI', description: 'Kanban columns', assigneeIds: [ctx.s2Id, ctx.s3Id] },
        ],
      })
      .expect(200);
    assert.equal(sub1.body.data.state, 'submitted');

    const chg = await ctx.m1
      .post('/api/v1/meetings/actions')
      .send({
        action: 'reviewMeetingReport',
        id: mtgId,
        revision: sub1.body.data.revision,
        decision: 'changes_requested',
        feedback: 'Clarify evidence expectations in notes.',
      })
      .expect(200);
    assert.equal(chg.body.data.state, 'changes_requested');

    const sub2 = await ctx.s2
      .post('/api/v1/meetings/actions')
      .send({
        action: 'submitMeetingReport',
        id: mtgId,
        revision: chg.body.data.revision,
        meetingNotes: 'Discussed API design, schema, and evidence uploads.',
        proposedTasks: [
          { clientKey: 't1', title: 'Implement Auth Routes', description: 'JWT & cookies', assigneeIds: [ctx.s2Id] },
          { clientKey: 't2', title: 'Build Task Board UI', description: 'Kanban columns', assigneeIds: [ctx.s2Id, ctx.s3Id] },
        ],
      })
      .expect(200);

    // Students cannot approve their own report
    await ctx.s2
      .post('/api/v1/meetings/actions')
      .send({ action: 'reviewMeetingReport', id: mtgId, revision: sub2.body.data.revision, decision: 'approved' })
      .expect(403);

    // Approving without mentor-assigned points fails (400)
    await ctx.m1
      .post('/api/v1/meetings/actions')
      .send({
        action: 'reviewMeetingReport',
        id: mtgId,
        revision: sub2.body.data.revision,
        decision: 'approved',
      })
      .expect(400);

    // 4. Mentor approves with points + schedules next meeting (2029-07-20) -> creates 2 official tasks with due_on=2029-07-20
    const appRes = await ctx.m1
      .post('/api/v1/meetings/actions')
      .send({
        action: 'reviewMeetingReport',
        id: mtgId,
        revision: sub2.body.data.revision,
        decision: 'approved',
        proposedTasks: [
          { clientKey: 't1', title: 'Implement Auth Routes', description: 'JWT & cookies', assigneeIds: [ctx.s2Id], points: 25 },
          { clientKey: 't2', title: 'Build Task Board UI', description: 'Kanban columns', assigneeIds: [ctx.s2Id, ctx.s3Id], points: 15 },
        ],
        nextMeeting: {
          title: 'Sprint 2 Check-in',
          meetingDate: '2029-07-20',
          startTime: '10:00',
          durationMinutes: 45,
          mode: 'offline',
          venue: 'Room 201',
        },
      })
      .expect(200);
    assert.equal(appRes.body.data.state, 'approved');
    assert.equal(appRes.body.data.approvedTaskIds.length, 2);
    assert.ok(appRes.body.data.nextMeetingId);

    // Repeat approval blocked (409), no duplicate tasks created
    await ctx.m1
      .post('/api/v1/meetings/actions')
      .send({ action: 'reviewMeetingReport', id: mtgId, revision: appRes.body.data.revision, decision: 'approved' })
      .expect(409);

    const taskBoard = (await ctx.s2.get(`/api/v1/tasks/${ctx.projectId}`).expect(200)).body.data;
    assert.equal(taskBoard.tasks.length, 2);
    assert.equal(taskBoard.tasks[0].body.due, '2029-07-20');

    // 5. Carry forward incomplete tasks to a later meeting scheduled separately without duplicating rows
    await ctx.m1
      .post('/api/v1/meetings/actions')
      .send({
        action: 'createMeeting',
        teamId: ctx.teamId,
        previousMeetingId: mtgId,
        body: {
          title: 'Sprint 3 Check-in',
          agenda: 'Carry forward check',
          meetingDate: '2029-08-05',
          startTime: '10:00',
          durationMinutes: 45,
          mode: 'offline',
          venue: 'Room 201',
          participantIds: [ctx.s1Id, ctx.s2Id, ctx.s3Id],
        },
      })
      .expect(200);
    const taskBoardAfter = (await ctx.s2.get(`/api/v1/tasks/${ctx.projectId}`).expect(200)).body.data;
    assert.equal(taskBoardAfter.tasks.length, 2);
    const wsCarry = (await ctx.m1.get('/api/v1/meetings').expect(200)).body.data;
    assert.equal(wsCarry.teams[0].projectTasks.length, 2);
    assert.equal(wsCarry.teams[0].projectTasks[0].dueOn, '2029-08-05');

    // 6. Report version history preserved (submitted v1, changes_requested v2, submitted v3, approved v4)
    const wsM1 = (await ctx.m1.get('/api/v1/meetings').expect(200)).body.data;
    const mtgView = wsM1.meetings.find((m) => m.id === mtgId);
    assert.equal(mtgView.report.versions.length, 4);
    assert.equal(mtgView.nextMeetingId !== null, true);

    // 7. Held meetings do NOT require individual student summaries (canSubmitSummary=false, submitMeetingSummary=409)
    const wsS2Held = (await ctx.s2.get('/api/v1/meetings').expect(200)).body.data;
    const mtgS2View = wsS2Held.meetings.find((m) => m.id === mtgId);
    assert.equal(mtgS2View.canSubmitSummary, false);
    await ctx.s2
      .post('/api/v1/meetings/actions')
      .send({ action: 'submitMeetingSummary', id: mtgId, description: 'Should not be allowed on held meeting' })
      .expect(409);

    // 8. Independent student task proposal between meetings (not tied to a meeting report)
    const draftRes = await ctx.s2
      .post(`/api/v1/tasks/${ctx.projectId}/actions`)
      .send({ action: 'create', body: { title: 'Add Integration Logging' } })
      .expect(200);
    const propId = draftRes.body.data.id;
    await ctx.s2
      .post(`/api/v1/tasks/${ctx.projectId}/actions`)
      .send({
        action: 'submit',
        id: propId,
        revision: 1,
        body: {
          title: 'Add Integration Logging',
          description: 'Structured request logging between meetings for debugging.',
          owners: [{ id: ctx.s2Id, share: 100 }],
          dependencies: [],
        },
      })
      .expect(200);

    // Student cannot self-approve; mentor approves with points -> enters official_tasks
    const wsTasksBefore = (await ctx.m1.get(`/api/v1/tasks/${ctx.projectId}`).expect(200)).body.data;
    const propItem = wsTasksBefore.proposals.find((p) => p.id === propId);
    const propVersionId = wsTasksBefore.versions.find((v) => v.proposal_id === propId).id;
    await ctx.s2
      .post(`/api/v1/tasks/${ctx.projectId}/actions`)
      .send({ action: 'review', id: propId, revision: propItem.revision, versionId: propVersionId, decision: 'approve', points: 10 })
      .expect(403);
    await ctx.m1
      .post(`/api/v1/tasks/${ctx.projectId}/actions`)
      .send({ action: 'review', id: propId, revision: propItem.revision, versionId: propVersionId, decision: 'approve', points: 10 })
      .expect(200);
    const finalTasks = (await ctx.s2.get(`/api/v1/tasks/${ctx.projectId}`).expect(200)).body.data;
    assert.equal(finalTasks.tasks.length, 3);
  } finally {
    await cleanupScenario(ctx);
  }
});
