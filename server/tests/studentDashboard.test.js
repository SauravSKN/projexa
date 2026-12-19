import assert from 'node:assert/strict';
import test from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { ensureDevSeed } from '../src/devSeed.js';
import { loadConfig } from '../src/infrastructure/config.js';
import { applyMigrations, createPglitePool } from '../src/infrastructure/db.js';
import { createLocalIdentity } from '../src/infrastructure/supabase.js';
import { PROVISIONAL_POLICY, score } from '../src/modules/progress/calculation.js';
import { resolveStudentStage } from '../src/modules/studentDashboard/dashboardService.js';

async function setup() {
  const pool = await createPglitePool();
  await applyMigrations(pool);
  await ensureDevSeed(pool);
  const config = loadConfig({ NODE_ENV: 'test', WEB_ORIGIN: 'http://localhost:5173' });
  const identity = createLocalIdentity(pool);
  const app = createApp({ pool, identity, config });
  return { pool, app };
}

test('student dashboard requires student role and returns truthful unavailable boundaries on foundation schema', async () => {
  const { pool, app } = await setup();
  try {
    await request(app).get('/api/v1/student/dashboard').expect(401);

    const mentor = request.agent(app);
    await mentor
      .post('/api/v1/auth/login')
      .send({ email: 'mentor1@projexa.local', password: 'MentorDev!2026#Change' })
      .expect(200);
    await mentor.get('/api/v1/student/dashboard').expect(403);

    const admin = request.agent(app);
    await admin
      .post('/api/v1/auth/login')
      .send({ email: 'admin@projexa.local', password: 'AdminDev!2026#Change' })
      .expect(200);
    await admin.get('/api/v1/student/dashboard').expect(403);

    const student = request.agent(app);
    await student
      .post('/api/v1/auth/login')
      .send({ email: 'student1@projexa.local', password: 'StudentDev!2026#Change' })
      .expect(200);

    const res = await student.get('/api/v1/student/dashboard').expect(200);
    const d = res.body.data;
    assert.equal(d.student.email, 'student1@projexa.local');
    assert.equal(d.stage, 'no_team');
    assert.equal(d.team.available, true);
    assert.equal(d.team.data, null);
    assert.equal(d.project.available, true);
    assert.equal(d.project.data, null);
    assert.equal(d.progress.available, false);
    assert.equal(d.progress.team, null);
    assert.equal(d.progress.individual, null);
    assert.equal(d.tasks.available, false);
    assert.equal(d.milestone.available, false);
    assert.equal(d.meetings.available, false);
    assert.equal(d.activity.available, false);
  } finally {
    await pool.end();
  }
});

test('provisional 40/40/20 calculation preserves N/A without redistributing weights', () => {
  const s1 = '11111111-1111-1111-1111-111111111111';
  const s2 = '22222222-2222-2222-2222-222222222222';
  const tasks = [
    {
      points: 10,
      state: 'completed',
      requiresEvidence: false,
      eligible: false,
      taskOwners: [{ id: s1, share: 60 }, { id: s2, share: 40 }],
      evidenceOwners: [{ id: s1, share: 50 }, { id: s2, share: 50 }],
    },
    {
      points: 10,
      state: 'in_progress',
      requiresEvidence: true,
      eligible: false,
      taskOwners: [{ id: s1, share: 50 }, { id: s2, share: 50 }],
      evidenceOwners: [{ id: s1, share: 50 }, { id: s2, share: 50 }],
    },
  ];

  // Zero attendance -> attendance percent is null, overall is null (not redistributed), partial is computed
  const result = score(tasks, [], PROVISIONAL_POLICY, s1);
  assert.equal(result.provisional, true);
  assert.equal(result.overall, null);
  assert.equal(result.status, 'partial');
  assert.equal(result.coveredWeight, 80);
  assert.equal(result.components.attendance.percent, null);
  assert.ok(result.components.task.percent !== null);

  // Add complete attendance -> overall becomes available
  const full = score(tasks, [{ student_id: s1, status: 'present', has_pending_correction: false }], PROVISIONAL_POLICY, s1);
  assert.equal(full.status, 'complete');
  assert.ok(full.overall !== null);
  assert.equal(full.components.attendance.percent, 100);
});

test('resolveStudentStage transitions accurately across all lifecycle stages', () => {
  assert.equal(resolveStudentStage({ team: null, project: null }), 'no_team');
  assert.equal(resolveStudentStage({ team: { state: 'forming' }, project: null }), 'team_pending');
  assert.equal(resolveStudentStage({ team: { state: 'approved' }, project: null }), 'needs_project');
  assert.equal(resolveStudentStage({ team: { state: 'approved' }, project: { state: 'awaiting_review', completionState: null } }), 'proposal_pending');
  assert.equal(resolveStudentStage({ team: { state: 'approved' }, project: { state: 'approved', completionState: null } }), 'active');
  assert.equal(resolveStudentStage({ team: { state: 'approved' }, project: { state: 'approved', completionState: 'submitted' } }), 'final_pending');
  assert.equal(resolveStudentStage({ team: { state: 'approved' }, project: { state: 'approved', completionState: 'archived' } }), 'archived');
});

test('student dashboard isolates team data, computes overdue excluding completed tasks, and aggregates real workflow tables', async () => {
  const { pool, app } = await setup();
  try {
    // Create temporary project/task/meeting tables in test PGlite (teams & workflow_events exist from 0004)
    const client = await pool.connect();
    try {
      await client.exec(`
        create table projexa.meetings (
          id uuid primary key default gen_random_uuid(),
          title text not null,
          starts_at timestamptz not null,
          ends_at timestamptz not null,
          state text not null,
          location text
        );
        create table projexa.meeting_teams (
          meeting_id uuid references projexa.meetings(id),
          team_id uuid references projexa.teams(id)
        );
        create table projexa.attendance (
          meeting_id uuid references projexa.meetings(id),
          student_id uuid references projexa.profiles(id),
          status text not null
        );
      `);
    } finally {
      client.release();
    }

    const s1Row = (await pool.query(`select id from projexa.profiles where email = 'student1@projexa.local'`)).rows[0];
    const s2Row = (await pool.query(`select id from projexa.profiles where email = 'student2@projexa.local'`)).rows[0];
    const m1Row = (await pool.query(`select id from projexa.profiles where email = 'mentor1@projexa.local'`)).rows[0];
    const sessRow = (await pool.query(`select id from projexa.academic_sessions limit 1`)).rows[0];

    const t1 = (await pool.query(`insert into projexa.teams(session_id, name, group_number, state, mentor_id, leader_id) values($1, 'Alpha Team', 'G-01', 'approved', $2, $3) returning id`, [sessRow.id, m1Row.id, s1Row.id])).rows[0].id;
    const t2 = (await pool.query(`insert into projexa.teams(session_id, name, group_number, state, mentor_id, leader_id) values($1, 'Beta Team', 'G-02', 'approved', $2, $3) returning id`, [sessRow.id, m1Row.id, s2Row.id])).rows[0].id;
    await pool.query(`insert into projexa.team_memberships(team_id, session_id, student_id, slot) values($1, $2, $3, 1), ($4, $2, $5, 1)`, [t1, sessRow.id, s1Row.id, t2, s2Row.id]);

    const p1 = (await pool.query(`insert into projexa.projects(team_id, title, state, created_by) values($1, 'Smart Attendance', 'draft', $2) returning id`, [t1, s1Row.id])).rows[0].id;
    const v1 = (await pool.query(`insert into projexa.project_versions(project_id, number, proposal, group_number, team_context, submitted_by) values($1, 1, '{"title":"Smart Attendance"}'::jsonb, 'G-01', '{}'::jsonb, $2) returning id`, [p1, s1Row.id])).rows[0].id;
    await pool.query(`update projexa.projects set state = 'approved', approved_version_id = $2 where id = $1`, [p1, v1]);
    const p2 = (await pool.query(`insert into projexa.projects(team_id, title, state, created_by) values($1, 'Secret Beta Project', 'draft', $2) returning id`, [t2, s2Row.id])).rows[0].id;
    const v2 = (await pool.query(`insert into projexa.project_versions(project_id, number, proposal, group_number, team_context, submitted_by) values($1, 1, '{"title":"Secret Beta Project"}'::jsonb, 'G-02', '{}'::jsonb, $2) returning id`, [p2, s2Row.id])).rows[0].id;
    await pool.query(`update projexa.projects set state = 'approved', approved_version_id = $2 where id = $1`, [p2, v2]);

    const ownersS1 = JSON.stringify([{ id: s1Row.id, share: 100 }]);
    const certPayload = (title) =>
      JSON.stringify({
        title,
        description: 'Task desc',
        outcome: 'Outcome',
        effort: '2h',
        deliverables: 'Code',
        evidence: 'none',
        priority: 'normal',
        start: '',
        due: '2020-01-01',
        points: 10,
        owners: [{ id: s1Row.id, share: 100 }],
        dependencies: [],
      });

    for (const [title, state] of [
      ['Completed Past Task', 'completed'],
      ['Overdue Open Task', 'in_progress'],
    ]) {
      const payload = certPayload(title);
      const tp = (
        await pool.query(
          `insert into projexa.task_proposals(project_id, state, draft, author) values($1, 'certified', $2::jsonb, $3) returning id`,
          [p1, payload, m1Row.id],
        )
      ).rows[0].id;
      const tv = (
        await pool.query(
          `insert into projexa.task_versions(proposal_id, revision, body, actor) values($1, 1, $2::jsonb, $3) returning id`,
          [tp, payload, m1Row.id],
        )
      ).rows[0].id;
      await pool.query(
        `insert into projexa.task_decisions(version_id, actor, decision, certified) values($1, $2, 'certified', $3::jsonb)`,
        [tv, m1Row.id, payload],
      );
      await pool.query(
        `insert into projexa.official_tasks(id, project_id, certification, title, state, due_on, points, requires_evidence, task_owners, evidence_owners)
         values($1, $2, $3, $4, $5, '2020-01-01', 10, false, $6::jsonb, $6::jsonb)`,
        [tp, p1, tv, title, state, ownersS1],
      );
    }

    const agent1 = request.agent(app);
    await agent1.post('/api/v1/auth/login').send({ email: 'student1@projexa.local', password: 'StudentDev!2026#Change' }).expect(200);
    const d1 = (await agent1.get('/api/v1/student/dashboard').expect(200)).body.data;
    assert.equal(d1.stage, 'active');
    assert.equal(d1.team.data.name, 'Alpha Team');
    assert.equal(d1.project.data.title, 'Smart Attendance');
    assert.equal(d1.tasks.total, 2);
    assert.equal(d1.tasks.overdueCount, 1); // Completed past task is NOT overdue!
    assert.equal(d1.progress.available, true);
    assert.equal(d1.progress.individual.components.task.percent, 50);

    // Student 2 sees Beta Team, not Alpha Team
    const agent2 = request.agent(app);
    await agent2.post('/api/v1/auth/login').send({ email: 'student2@projexa.local', password: 'StudentDev!2026#Change' }).expect(200);
    const d2 = (await agent2.get('/api/v1/student/dashboard').expect(200)).body.data;
    assert.equal(d2.team.data.name, 'Beta Team');
    assert.equal(d2.project.data.title, 'Secret Beta Project');
  } finally {
    await pool.end();
  }
});
