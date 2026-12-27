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
  return { pool, app };
}

async function loginAgent(app, email, password) {
  const agent = request.agent(app);
  await agent.post('/api/v1/auth/login').send({ email, password }).expect(200);
  return agent;
}

async function acceptLatestInvite(agent, willingness = 'maybe', preferredResponsibilities = ['Backend Development']) {
  const teamRes = await agent.get('/api/v1/student/team').expect(200);
  const pending = teamRes.body.data.invitations.find((inv) => inv.state === 'pending');
  assert.ok(pending, 'expected a pending invitation');
  await agent
    .post(`/api/v1/student/invitations/${pending.id}/respond`)
    .send({
      decision: 'accepted',
      leadershipWillingness: willingness,
      preferredResponsibilities,
    })
    .expect(200);
  return pending.id;
}

test('adding students to draft and finalized teams, decline replacement, 4-member cap, and concurrent 4th-slot acceptance', async () => {
  const { pool, app } = await setup();
  try {
    const admin = await loginAgent(app, 'admin@projexa.local', 'AdminDev!2026#Change');
    const m1 = await loginAgent(app, 'mentor1@projexa.local', 'MentorDev!2026#Change');
    const s1 = await loginAgent(app, 'student1@projexa.local', 'StudentDev!2026#Change');
    const s2 = await loginAgent(app, 'student2@projexa.local', 'StudentDev!2026#Change');
    const s3 = await loginAgent(app, 'student3@projexa.local', 'StudentDev!2026#Change');
    const s4 = await loginAgent(app, 'student4@projexa.local', 'StudentDev!2026#Change');

    // Create a 5th student so we can test > 4 cap and concurrent 4th-slot race
    const dirBefore = await m1.get('/api/v1/mentor/directory').expect(200);
    const sessionId = dirBefore.body.data.sessions[0].id;
    const s5Create = await admin
      .post('/api/v1/admin/users')
      .send({
        role: 'student',
        fullName: 'Student Five',
        email: 'student5@projexa.local',
        enrollment: 'EN2026005',
        rollNumber: 'CS-005',
        department: 'Computer Science',
        semester: '7',
        batch: '2026-A',
        division: 'A',
        academicSessionId: sessionId,
      })
      .expect(201);
    const s5TempPassword = s5Create.body.data.temporaryPassword;
    const s5 = await loginAgent(app, 'student5@projexa.local', s5TempPassword);
    await s5
      .post('/api/v1/auth/password/change')
      .send({ currentPassword: s5TempPassword, password: 'Student5!2026#Change' })
      .expect(200);

    const dir = await m1.get('/api/v1/mentor/directory').expect(200);
    const students = dir.body.data.items;
    const s1Id = students.find((s) => s.email === 'student1@projexa.local').id;
    const s2Id = students.find((s) => s.email === 'student2@projexa.local').id;
    const s3Id = students.find((s) => s.email === 'student3@projexa.local').id;
    const s4Id = students.find((s) => s.email === 'student4@projexa.local').id;
    const s5Id = students.find((s) => s.email === 'student5@projexa.local').id;

    // Create draft team with s1 & s2
    const created = await m1
      .post('/api/v1/mentor/teams')
      .send({ sessionId, name: 'Dynamic Alpha', studentIds: [s1Id, s2Id] })
      .expect(201);
    const teamId = created.body.data.id;

    // Invite s3 to draft team; s3 declines, then mentor invites s3 again via resend
    await m1.post(`/api/v1/mentor/teams/${teamId}/invitations`).send({ studentId: s3Id }).expect(201);
    const s3Team = await s3.get('/api/v1/student/team').expect(200);
    await s3
      .post(`/api/v1/student/invitations/${s3Team.body.data.invitations[0].id}/respond`)
      .send({ decision: 'declined' })
      .expect(200);

    // Resend invitation to s3 on draft team
    await m1.post(`/api/v1/mentor/teams/${teamId}/invitations/${s3Id}`).send({ operation: 'resend' }).expect(200);

    await acceptLatestInvite(s1, 'yes', ['Documentation']);
    await acceptLatestInvite(s2, 'no', ['Frontend Development']);
    await acceptLatestInvite(s3, 'maybe', ['Testing and QA']);

    // Appoint leader and finalize with 3 members
    await m1.post(`/api/v1/mentor/teams/${teamId}/leader`).send({ studentId: s1Id }).expect(200);
    await m1.post(`/api/v1/mentor/teams/${teamId}/finalize`).expect(200);

    // Finalized team has 1 open slot (4 - 3 = 1). Invite both s4 and s5 while slot 4 is open.
    await m1.post(`/api/v1/mentor/teams/${teamId}/invitations`).send({ studentId: s4Id }).expect(201);
    await m1.post(`/api/v1/mentor/teams/${teamId}/invitations`).send({ studentId: s5Id }).expect(201);

    const s4Team = await s4.get('/api/v1/student/team').expect(200);
    const s5Team = await s5.get('/api/v1/student/team').expect(200);
    const s4Inv = s4Team.body.data.invitations.find((i) => i.state === 'pending').id;
    const s5Inv = s5Team.body.data.invitations.find((i) => i.state === 'pending').id;

    // Concurrent acceptance for the single remaining 4th slot
    const [r4, r5] = await Promise.all([
      s4
        .post(`/api/v1/student/invitations/${s4Inv}/respond`)
        .send({ decision: 'accepted', leadershipWillingness: 'no', preferredResponsibilities: ['Backend Development'] }),
      s5
        .post(`/api/v1/student/invitations/${s5Inv}/respond`)
        .send({ decision: 'accepted', leadershipWillingness: 'no', preferredResponsibilities: ['Database Management'] }),
    ]);

    const statuses = [r4.status, r5.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [200, 409]);

    // Inviting when team is at 4 active members is rejected
    await admin
      .post('/api/v1/admin/users')
      .send({
        role: 'student',
        fullName: 'Student Six',
        email: 'student6@projexa.local',
        enrollment: 'EN2026006',
        rollNumber: 'CS-006',
        department: 'Computer Science',
        semester: '7',
        batch: '2026-A',
        division: 'A',
        academicSessionId: sessionId,
      })
      .expect(201);
    const dirWithSix = await m1.get('/api/v1/mentor/directory').expect(200);
    const s6Id = dirWithSix.body.data.items.find((s) => s.email === 'student6@projexa.local').id;
    await m1
      .post(`/api/v1/mentor/teams/${teamId}/invitations`)
      .send({ studentId: s6Id })
      .expect(409);
  } finally {
    await pool.end();
  }
});

test('removing non-leader preserves history, revokes access, restores availability, and supports rejoining & leader protection', async () => {
  const { pool, app } = await setup();
  try {
    const m1 = await loginAgent(app, 'mentor1@projexa.local', 'MentorDev!2026#Change');
    const m2 = await loginAgent(app, 'mentor2@projexa.local', 'MentorDev!2026#Change');
    const s1 = await loginAgent(app, 'student1@projexa.local', 'StudentDev!2026#Change');
    const s2 = await loginAgent(app, 'student2@projexa.local', 'StudentDev!2026#Change');
    const s3 = await loginAgent(app, 'student3@projexa.local', 'StudentDev!2026#Change');

    const dir = await m1.get('/api/v1/mentor/directory').expect(200);
    const sessionId = dir.body.data.sessions[0].id;
    const s1Id = dir.body.data.items.find((s) => s.email === 'student1@projexa.local').id;
    const s2Id = dir.body.data.items.find((s) => s.email === 'student2@projexa.local').id;
    const s3Id = dir.body.data.items.find((s) => s.email === 'student3@projexa.local').id;

    // Set student2 personal profile before team actions to verify it is never overwritten
    await s2
      .patch('/api/v1/me/profile')
      .send({
        mobileNumber: '+91 9876543212',
        technicalSkills: ['PostgreSQL'],
        programmingLanguages: ['TypeScript'],
        softSkills: ['Teamwork'],
        experience: 'Original student experience',
        interests: 'Backend systems',
        leadershipPreference: 'prefer_member',
        githubUrl: '',
        portfolioUrl: '',
      })
      .expect(200);

    const created = await m1
      .post('/api/v1/mentor/teams')
      .send({ sessionId, name: 'Dynamic Beta', studentIds: [s1Id, s2Id] })
      .expect(201);
    const teamId = created.body.data.id;

    await acceptLatestInvite(s1, 'yes', ['Documentation']);
    await acceptLatestInvite(s2, 'maybe', ['Backend Development']);
    await m1.post(`/api/v1/mentor/teams/${teamId}/leader`).send({ studentId: s1Id }).expect(200);
    await m1
      .put(`/api/v1/mentor/teams/${teamId}/members/${s2Id}/responsibilities`)
      .send({ responsibilities: ['Backend Development'] })
      .expect(200);
    await m1.post(`/api/v1/mentor/teams/${teamId}/finalize`).expect(200);

    // Cross-mentor and student removal denied
    await s1
      .post(`/api/v1/mentor/teams/${teamId}/members/${s2Id}/remove`)
      .send({ reason: 'Unauthorized attempt' })
      .expect(403);
    await m2
      .post(`/api/v1/mentor/teams/${teamId}/members/${s2Id}/remove`)
      .send({ reason: 'Wrong mentor' })
      .expect(403);

    // Leader removal rejected while s1 is leader
    await m1
      .post(`/api/v1/mentor/teams/${teamId}/members/${s1Id}/remove`)
      .send({ reason: 'Cannot remove current leader' })
      .expect(409);

    // Removing s2 (2 -> 1 active member) marks team incomplete and preserves history
    await m1
      .post(`/api/v1/mentor/teams/${teamId}/members/${s2Id}/remove`)
      .send({ reason: 'Moving student to another track' })
      .expect(200);

    // Verify s2 lost team access and dashboard reflects no_team
    const s2TeamAfter = await s2.get('/api/v1/student/team').expect(200);
    assert.equal(s2TeamAfter.body.data.activeTeam, null);
    const s2DashAfter = await s2.get('/api/v1/student/dashboard').expect(200);
    assert.equal(s2DashAfter.body.data.stage, 'no_team');
    assert.equal(s2DashAfter.body.data.team.data, null);

    // Verify s2 personal profile was preserved
    const s2Profile = await s2.get('/api/v1/me/profile').expect(200);
    assert.equal(s2Profile.body.data.studentProfile.experience, 'Original student experience');

    // Verify s2 receives TEAM_MEMBER_REMOVED notification
    const s2Notifs = await s2.get('/api/v1/notifications').expect(200);
    assert.ok(s2Notifs.body.data.items.some((n) => n.eventType === 'TEAM_MEMBER_REMOVED'));

    // Verify s1 receives TEAM_INCOMPLETE and mentor team detail shows isIncomplete: true
    const s1Notifs = await s1.get('/api/v1/notifications').expect(200);
    assert.ok(s1Notifs.body.data.items.some((n) => n.eventType === 'TEAM_INCOMPLETE'));

    const teamsAfterRemove = await m1.get('/api/v1/mentor/teams').expect(200);
    const beta = teamsAfterRemove.body.data.find((t) => t.id === teamId);
    assert.equal(beta.readiness.isIncomplete, true);
    assert.equal(beta.readiness.availableSlots, 3);

    // Verify historical membership row preserved with ended_reason and removed_by
    const histRes = await pool.query(
      `select ended_at, ended_reason, removed_by from projexa.team_memberships where team_id = $1 and student_id = $2`,
      [teamId, s2Id],
    );
    assert.equal(histRes.rows.length, 1);
    assert.ok(histRes.rows[0].ended_at);
    assert.equal(histRes.rows[0].ended_reason, 'Moving student to another track');
    assert.ok(histRes.rows[0].removed_by);

    // Verify s2 is available again in Student Directory
    const dirAfterRemove = await m1.get('/api/v1/mentor/directory').expect(200);
    const s2Entry = dirAfterRemove.body.data.items.find((s) => s.id === s2Id);
    assert.equal(s2Entry.availability, 'available');

    // Re-invite s3 to restore team (1 -> 2 active members)
    await m1.post(`/api/v1/mentor/teams/${teamId}/invitations`).send({ studentId: s3Id }).expect(201);
    await acceptLatestInvite(s3, 'yes', ['Testing and QA']);

    // Team is restored (1 -> 2 active members)
    const teamsRestored = await m1.get('/api/v1/mentor/teams').expect(200);
    const betaRestored = teamsRestored.body.data.find((t) => t.id === teamId);
    assert.equal(betaRestored.readiness.isIncomplete, false);
    assert.equal(betaRestored.members.length, 2);

    // Reassign leader from s1 to s3; both s1 and s3 get leadership notifications; then s1 can be removed
    await m1.post(`/api/v1/mentor/teams/${teamId}/leader`).send({ studentId: s3Id }).expect(200);
    const s1NotifsLeader = await s1.get('/api/v1/notifications').expect(200);
    assert.ok(s1NotifsLeader.body.data.items.some((n) => n.eventType === 'TEAM_LEADER_REASSIGNED'));
    const s3NotifsLeader = await s3.get('/api/v1/notifications').expect(200);
    assert.ok(s3NotifsLeader.body.data.items.some((n) => n.eventType === 'TEAM_LEADER_APPOINTED'));

    // Re-invite s2 to verify removed student can rejoin, then remove s1 (former leader)
    await m1.post(`/api/v1/mentor/teams/${teamId}/invitations`).send({ studentId: s2Id }).expect(201);
    await acceptLatestInvite(s2, 'no', ['Frontend Development']);
    await m1
      .post(`/api/v1/mentor/teams/${teamId}/members/${s1Id}/remove`)
      .send({ reason: 'Completed handover to new leader' })
      .expect(200);

    // Test no-op responsibility assignment does not duplicate notifications
    const beforeNotifs = await s3.get('/api/v1/notifications').expect(200);
    const respNotifCountBefore = beforeNotifs.body.data.items.filter(
      (n) => n.eventType === 'TEAM_RESPONSIBILITIES_ASSIGNED',
    ).length;

    await m1
      .put(`/api/v1/mentor/teams/${teamId}/members/${s3Id}/responsibilities`)
      .send({ responsibilities: ['Testing and QA', 'Documentation'] })
      .expect(200);
    await m1
      .put(`/api/v1/mentor/teams/${teamId}/members/${s3Id}/responsibilities`)
      .send({ responsibilities: ['Documentation', 'Testing and QA'] })
      .expect(200);

    const afterNotifs = await s3.get('/api/v1/notifications').expect(200);
    const respNotifCountAfter = afterNotifs.body.data.items.filter(
      (n) => n.eventType === 'TEAM_RESPONSIBILITIES_ASSIGNED',
    ).length;
    assert.equal(respNotifCountAfter - respNotifCountBefore, 1);
  } finally {
    await pool.end();
  }
});
