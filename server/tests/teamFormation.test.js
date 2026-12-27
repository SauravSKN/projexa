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
  return { pool, app, identity, config };
}

test('mentor directory enforces mentor role, includes students without profiles, and exposes safe fields only', async () => {
  const { pool, app } = await setup();
  try {
    await request(app).get('/api/v1/mentor/directory').expect(401);

    const sAgent = request.agent(app);
    await sAgent.post('/api/v1/auth/login').send({ email: 'student1@projexa.local', password: 'StudentDev!2026#Change' }).expect(200);
    await sAgent.get('/api/v1/mentor/directory').expect(403);

    const mAgent = request.agent(app);
    await mAgent.post('/api/v1/auth/login').send({ email: 'mentor1@projexa.local', password: 'MentorDev!2026#Change' }).expect(200);
    const res = await mAgent.get('/api/v1/mentor/directory').expect(200);
    assert.equal(res.body.data.total, 4);
    assert.equal(res.body.data.items[0].profileCompleted, false);
    assert.equal(res.body.data.items[0].availability, 'available');
    assert.equal('password_hash' in res.body.data.items[0], false);
  } finally {
    await pool.end();
  }
});

test('full mentor-led team formation, preference submission, role assignment, finalization, and dashboard integration', async () => {
  const { pool, app } = await setup();
  try {
    const m1 = request.agent(app);
    await m1.post('/api/v1/auth/login').send({ email: 'mentor1@projexa.local', password: 'MentorDev!2026#Change' }).expect(200);

    const dir = await m1.get('/api/v1/mentor/directory').expect(200);
    const sessionId = dir.body.data.sessions[0].id;
    const students = dir.body.data.items;
    const s1Id = students.find((s) => s.email === 'student1@projexa.local').id;
    const s2Id = students.find((s) => s.email === 'student2@projexa.local').id;
    const s3Id = students.find((s) => s.email === 'student3@projexa.local').id;

    // Student cannot create team
    const s1 = request.agent(app);
    await s1.post('/api/v1/auth/login').send({ email: 'student1@projexa.local', password: 'StudentDev!2026#Change' }).expect(200);
    await s1.post('/api/v1/mentor/teams').send({ sessionId, name: 'Rogue Team', studentIds: [s1Id] }).expect(403);

    // Mentor 1 creates draft team and invites s1, s2, s3
    const created = await m1
      .post('/api/v1/mentor/teams')
      .send({ sessionId, name: 'Cloud Systems Squad', studentIds: [s1Id, s2Id, s3Id] })
      .expect(201);
    const teamId = created.body.data.id;

    // Duplicate invite rejected
    await m1.post(`/api/v1/mentor/teams/${teamId}/invitations`).send({ studentId: s1Id }).expect(409);

    // Cross-mentor modification rejected
    const m2 = request.agent(app);
    await m2.post('/api/v1/auth/login').send({ email: 'mentor2@projexa.local', password: 'MentorDev!2026#Change' }).expect(200);
    await m2.post(`/api/v1/mentor/teams/${teamId}/leader`).send({ studentId: s1Id }).expect(403);

    // Student 1 sees pending invitation on dashboard & team workspace
    const dash1Before = await s1.get('/api/v1/student/dashboard').expect(200);
    assert.equal(dash1Before.body.data.approvals.pendingCount, 1);
    assert.equal(dash1Before.body.data.stage, 'no_team');

    const s1Team = await s1.get('/api/v1/student/team').expect(200);
    const inv1Id = s1Team.body.data.invitations[0].id;

    // Student 2 cannot respond to Student 1's invitation
    const s2 = request.agent(app);
    await s2.post('/api/v1/auth/login').send({ email: 'student2@projexa.local', password: 'StudentDev!2026#Change' }).expect(200);
    await s2
      .post(`/api/v1/student/invitations/${inv1Id}/respond`)
      .send({ decision: 'accepted', leadershipWillingness: 'yes' })
      .expect(403);

    // Invalid leadership willingness or responsibility rejected
    await s1
      .post(`/api/v1/student/invitations/${inv1Id}/respond`)
      .send({ decision: 'accepted', leadershipWillingness: 'invalid' })
      .expect(400);
    await s1
      .post(`/api/v1/student/invitations/${inv1Id}/respond`)
      .send({ decision: 'accepted', leadershipWillingness: 'yes', preferredResponsibilities: ['NotARealRole'] })
      .expect(400);

    // Student 1 accepts with preferences
    await s1
      .post(`/api/v1/student/invitations/${inv1Id}/respond`)
      .send({
        decision: 'accepted',
        leadershipWillingness: 'yes',
        preferredResponsibilities: ['Backend Development', 'Database Management'],
      })
      .expect(200);

    // Duplicate acceptance rejected
    await s1
      .post(`/api/v1/student/invitations/${inv1Id}/respond`)
      .send({ decision: 'accepted', leadershipWillingness: 'yes' })
      .expect(409);

    // Finalization with < 2 accepted rejected
    await m1.post(`/api/v1/mentor/teams/${teamId}/leader`).send({ studentId: s1Id }).expect(200);
    await m1.post(`/api/v1/mentor/teams/${teamId}/finalize`).send({}).expect(409);

    // Student 2 accepts, Student 3 declines
    const s2Team = await s2.get('/api/v1/student/team').expect(200);
    const inv2Id = s2Team.body.data.invitations[0].id;
    await s2
      .post(`/api/v1/student/invitations/${inv2Id}/respond`)
      .send({
        decision: 'accepted',
        leadershipWillingness: 'no',
        preferredResponsibilities: ['Frontend Development'],
      })
      .expect(200);

    const s3 = request.agent(app);
    await s3.post('/api/v1/auth/login').send({ email: 'student3@projexa.local', password: 'StudentDev!2026#Change' }).expect(200);
    const s3Team = await s3.get('/api/v1/student/team').expect(200);
    await s3
      .post(`/api/v1/student/invitations/${s3Team.body.data.invitations[0].id}/respond`)
      .send({ decision: 'declined' })
      .expect(200);

    // Non-accepted student (s3) cannot be appointed leader
    await m1.post(`/api/v1/mentor/teams/${teamId}/leader`).send({ studentId: s3Id }).expect(409);

    // Assign responsibilities before finalization
    await m1
      .put(`/api/v1/mentor/teams/${teamId}/members/${s1Id}/responsibilities`)
      .send({ responsibilities: ['Backend Development'] })
      .expect(200);
    await m1
      .put(`/api/v1/mentor/teams/${teamId}/members/${s2Id}/responsibilities`)
      .send({ responsibilities: ['Frontend Development', 'UI/UX Design'] })
      .expect(200);

    // Finalize team
    const fin = await m1.post(`/api/v1/mentor/teams/${teamId}/finalize`).send({}).expect(200);
    assert.equal(fin.body.data.state, 'approved');
    assert.equal(fin.body.data.memberCount, 2);
    assert.ok(fin.body.data.groupNumber);

    // Student 1 Dashboard now shows real finalized team, leader, responsibilities, and needs_project stage
    const dash1After = await s1.get('/api/v1/student/dashboard').expect(200);
    assert.equal(dash1After.body.data.stage, 'needs_project');
    assert.equal(dash1After.body.data.team.data.name, 'Cloud Systems Squad');
    assert.equal(dash1After.body.data.team.data.leaderName, 'Aarav Sharma');
    assert.deepEqual(dash1After.body.data.team.data.myResponsibilities, ['Backend Development']);
  } finally {
    await pool.end();
  }
});

test('concurrent acceptance and max 4 capacity constraints prevent conflicting memberships and 5th member', async () => {
  const { pool, app } = await setup();
  try {
    const admin = request.agent(app);
    await admin.post('/api/v1/auth/login').send({ email: 'admin@projexa.local', password: 'AdminDev!2026#Change' }).expect(200);
    const sessions = await admin.get('/api/v1/admin/sessions').expect(200);
    const sessionId = sessions.body.data[0].id;

    // Create 5th student
    const s5Created = await admin
      .post('/api/v1/admin/users')
      .send({
        role: 'student',
        fullName: 'Fifth Student',
        email: 'student5@projexa.local',
        enrollment: 'CS2026005',
        rollNumber: '26CS005',
        department: 'Computer Science',
        semester: '7',
        batch: '2026-A',
        academicSessionId: sessionId,
      })
      .expect(201);
    const s5 = request.agent(app);
    await s5.post('/api/v1/auth/login').send({ email: 'student5@projexa.local', password: s5Created.body.data.temporaryPassword }).expect(200);
    await s5
      .post('/api/v1/auth/password/change')
      .send({ currentPassword: s5Created.body.data.temporaryPassword, password: 'FifthStudent!2026' })
      .expect(200);

    const m1 = request.agent(app);
    await m1.post('/api/v1/auth/login').send({ email: 'mentor1@projexa.local', password: 'MentorDev!2026#Change' }).expect(200);
    const m2 = request.agent(app);
    await m2.post('/api/v1/auth/login').send({ email: 'mentor2@projexa.local', password: 'MentorDev!2026#Change' }).expect(200);

    const dir = await m1.get('/api/v1/mentor/directory').expect(200);
    const byEmail = (email) => dir.body.data.items.find((i) => i.email === email).id;
    const ids = ['student1@projexa.local', 'student2@projexa.local', 'student3@projexa.local', 'student4@projexa.local'].map(byEmail);
    const s5Id = byEmail('student5@projexa.local');

    // Mentor 1 creates draft with 4 students, Mentor 2 also invites student1
    const team1 = (await m1.post('/api/v1/mentor/teams').send({ sessionId, name: 'Team Four', studentIds: ids }).expect(201)).body.data.id;
    await m2.post('/api/v1/mentor/teams').send({ sessionId, name: 'Competing Team', studentIds: [ids[0]] }).expect(201);

    // Have all 4 students accept Team Four
    for (const email of ['student1@projexa.local', 'student2@projexa.local', 'student3@projexa.local', 'student4@projexa.local']) {
      const ag = request.agent(app);
      await ag.post('/api/v1/auth/login').send({ email, password: 'StudentDev!2026#Change' }).expect(200);
      const tRes = await ag.get('/api/v1/student/team').expect(200);
      const teamFourInv = tRes.body.data.invitations.find((i) => i.teamId === team1);
      await ag
        .post(`/api/v1/student/invitations/${teamFourInv.id}/respond`)
        .send({ decision: 'accepted', leadershipWillingness: 'maybe' })
        .expect(200);

      // Student 1 cannot accept Competing Team's invite
      if (email === 'student1@projexa.local') {
        const compInv = tRes.body.data.invitations.find((i) => i.teamId !== team1);
        await ag
          .post(`/api/v1/student/invitations/${compInv.id}/respond`)
          .send({ decision: 'accepted', leadershipWillingness: 'yes' })
          .expect(409);
      }
    }

    // Inviting 5th student to already full 4-accepted team is rejected
    await m1.post(`/api/v1/mentor/teams/${team1}/invitations`).send({ studentId: s5Id }).expect(409);
  } finally {
    await pool.end();
  }
});

test('department/division filtering, automatic team codes (COA1/COB1/ITA1), disbandment reuse, concurrency, and mixed cohort rejection', async () => {
  const { pool, app, identity, config } = await setup();
  const app2 = createApp({ pool, identity, config });
  try {
    const admin = request.agent(app);
    await admin.post('/api/v1/auth/login').send({ email: 'admin@projexa.local', password: 'AdminDev!2026#Change' }).expect(200);
    const m1 = request.agent(app);
    await m1.post('/api/v1/auth/login').send({ email: 'mentor1@projexa.local', password: 'MentorDev!2026#Change' }).expect(200);

    // Create two independent active sessions supporting CO, IT, EJ
    const s1Res = await admin
      .post('/api/v1/admin/academic-sessions')
      .send({
        code: 'POLY-2026-S1',
        label: 'Polytechnic 2026 S1',
        academicYear: '2026-27',
        semester: '5',
        department: 'CO',
        eligibleDepartments: ['CO', 'IT', 'EJ'],
        eligibleBatches: ['2026-A'],
        startsOn: '2026-07-01',
        endsOn: '2027-06-30',
        state: 'active',
      })
      .expect(201);
    const sess1Id = s1Res.body.data.id;

    const s2Res = await admin
      .post('/api/v1/admin/academic-sessions')
      .send({
        code: 'POLY-2027-S2',
        label: 'Polytechnic 2027 S2',
        academicYear: '2027-28',
        semester: '6',
        department: 'CO',
        eligibleDepartments: ['CO', 'IT', 'EJ'],
        eligibleBatches: ['2026-A'],
        startsOn: '2027-07-01',
        endsOn: '2028-06-30',
        state: 'active',
      })
      .expect(201);
    const sess2Id = s2Res.body.data.id;

    async function mkStudent(email, name, enr, dept, div, sessId, sem = '5', useApp2 = false) {
      const created = await admin
        .post('/api/v1/admin/users')
        .send({
          role: 'student',
          email,
          fullName: name,
          enrollment: enr,
          department: dept,
          division: div,
          semester: sem,
          batch: '2026-A',
          academicSessionId: sessId,
        })
        .expect(201);
      const ag = request.agent(useApp2 ? app2 : app);
      await ag.post('/api/v1/auth/login').send({ email, password: created.body.data.temporaryPassword }).expect(200);
      await ag
        .post('/api/v1/auth/password/change')
        .send({ currentPassword: created.body.data.temporaryPassword, password: 'CampusPass!2026#99' })
        .expect(200);
      return { id: created.body.data.user.id, agent: ag };
    }

    // Session 1: 4 students in CO-A, 2 in CO-B, 2 in IT-A, plus 1 in Session 2 CO-A
    const coA1 = await mkStudent('coa1@projexa.local', 'CO A One', 'CO26A01', 'CO', 'A', sess1Id);
    const coA2 = await mkStudent('coa2@projexa.local', 'CO A Two', 'CO26A02', 'CO', 'A', sess1Id);
    const coA3 = await mkStudent('coa3@projexa.local', 'CO A Three', 'CO26A03', 'CO', 'A', sess1Id);
    const coA4 = await mkStudent('coa4@projexa.local', 'CO A Four', 'CO26A04', 'CO', 'A', sess1Id);
    const coB1 = await mkStudent('cob1@projexa.local', 'CO B One', 'CO26B01', 'CO', 'B', sess1Id);
    const coB2 = await mkStudent('cob2@projexa.local', 'CO B Two', 'CO26B02', 'CO', 'B', sess1Id);
    const itA1 = await mkStudent('ita1@projexa.local', 'IT A One', 'IT26A01', 'IT', 'A', sess1Id);
    const itA2 = await mkStudent('ita2@projexa.local', 'IT A Two', 'IT26A02', 'IT', 'A', sess1Id);
    const s2CoA1 = await mkStudent('s2coa1@projexa.local', 'S2 CO A One', 'S2CO26A01', 'CO', 'A', sess2Id, '6', true);
    const s2CoA2 = await mkStudent('s2coa2@projexa.local', 'S2 CO A Two', 'S2CO26A02', 'CO', 'A', sess2Id, '6', true);

    // Mentor directory combined filters (session + department + division)
    const dirCoA = await m1.get(`/api/v1/mentor/directory?sessionId=${sess1Id}&department=CO&division=A`).expect(200);
    assert.equal(dirCoA.body.data.items.length, 4);
    const dirCoB = await m1.get(`/api/v1/mentor/directory?sessionId=${sess1Id}&department=CO&division=B`).expect(200);
    assert.equal(dirCoB.body.data.items.length, 2);

    // Mixed department (CO + IT), mixed division (A + B), and session mismatch rejected
    await m1
      .post('/api/v1/mentor/teams')
      .send({ sessionId: sess1Id, name: 'Mixed Dept', studentIds: [coA1.id, itA1.id] })
      .expect(409);
    await m1
      .post('/api/v1/mentor/teams')
      .send({ sessionId: sess1Id, name: 'Mixed Div', studentIds: [coA1.id, coB1.id] })
      .expect(409);
    await m1
      .post('/api/v1/mentor/teams')
      .send({ sessionId: sess1Id, name: 'Wrong Sess', studentIds: [coA1.id, s2CoA1.id] })
      .expect(409);

    async function acceptAndPrepare(sess, name, st1, st2) {
      const tId = (await m1.post('/api/v1/mentor/teams').send({ sessionId: sess, name, studentIds: [st1.id, st2.id] }).expect(201)).body.data.id;
      for (const st of [st1, st2]) {
        const tm = await st.agent.get('/api/v1/student/team').expect(200);
        await st.agent
          .post(`/api/v1/student/invitations/${tm.body.data.invitations[0].id}/respond`)
          .send({ decision: 'accepted', leadershipWillingness: 'yes' })
          .expect(200);
      }
      await m1.post(`/api/v1/mentor/teams/${tId}/leader`).send({ studentId: st1.id }).expect(200);
      return tId;
    }

    // Concurrent finalization of two CO-A teams in sess1 -> distinct COA1 and COA2!
    const tCoA1 = await acceptAndPrepare(sess1Id, 'CO-A First', coA1, coA2);
    const tCoA2 = await acceptAndPrepare(sess1Id, 'CO-A Second', coA3, coA4);
    const [fin1, fin2] = await Promise.all([
      m1.post(`/api/v1/mentor/teams/${tCoA1}/finalize`).send({}),
      m1.post(`/api/v1/mentor/teams/${tCoA2}/finalize`).send({}),
    ]);
    assert.equal(fin1.status, 200);
    assert.equal(fin2.status, 200);
    const coaCodes = [fin1.body.data.groupNumber, fin2.body.data.groupNumber].sort();
    assert.deepEqual(coaCodes, ['COA1', 'COA2']);

    // Student dashboard displays generated team code
    const dash = await coA1.agent.get('/api/v1/student/dashboard').expect(200);
    assert.equal(dash.body.data.team.data.groupNumber, fin1.body.data.groupNumber);

    // CO-B -> COB1, IT-A -> ITA1, Session 2 CO-A -> COA1 (independent per session/dept/div)
    const tCoB = await acceptAndPrepare(sess1Id, 'CO-B First', coB1, coB2);
    const finCoB = await m1.post(`/api/v1/mentor/teams/${tCoB}/finalize`).send({}).expect(200);
    assert.equal(finCoB.body.data.groupNumber, 'COB1');

    const tItA = await acceptAndPrepare(sess1Id, 'IT-A First', itA1, itA2);
    const finItA = await m1.post(`/api/v1/mentor/teams/${tItA}/finalize`).send({}).expect(200);
    assert.equal(finItA.body.data.groupNumber, 'ITA1');

    const tS2CoA = await acceptAndPrepare(sess2Id, 'S2 CO-A First', s2CoA1, s2CoA2);
    const finS2 = await m1.post(`/api/v1/mentor/teams/${tS2CoA}/finalize`).send({}).expect(200);
    assert.equal(finS2.body.data.groupNumber, 'COA1');

    // Disband COA1 team -> historical row retains UUID + COA1, and new CO-A team reuses lowest available COA1!
    const coa1TeamId = fin1.body.data.groupNumber === 'COA1' ? tCoA1 : tCoA2;
    const freedStudents = fin1.body.data.groupNumber === 'COA1' ? [coA1, coA2] : [coA3, coA4];
    await admin
      .post(`/api/v1/admin/teams/${coa1TeamId}/disband`)
      .send({ reason: 'Restructuring division cohort' })
      .expect(200);

    const tReused = await acceptAndPrepare(sess1Id, 'CO-A Reused', freedStudents[0], freedStudents[1]);
    const finReused = await m1.post(`/api/v1/mentor/teams/${tReused}/finalize`).send({}).expect(200);
    assert.equal(finReused.body.data.groupNumber, 'COA1');
    assert.notEqual(tReused, coa1TeamId);

    // Admin monitoring filters by session, department, division, and team code
    const adminDisbanded = await admin.get(`/api/v1/admin/teams?sessionId=${sess1Id}&department=CO&division=A&state=disbanded`).expect(200);
    assert.equal(adminDisbanded.body.data.teams.length, 1);
    assert.equal(adminDisbanded.body.data.teams[0].id, coa1TeamId);
    assert.equal(adminDisbanded.body.data.teams[0].groupNumber, 'COA1');
  } finally {
    await pool.end();
  }
});
