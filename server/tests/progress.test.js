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
import { calculateAuthoritativeProgress } from '../src/modules/progress/progressCalculator.js';

const PNG_BYTES = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
const PNG_BYTES_2 = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 83]);

async function loginAgent(app, email, password) {
  const agent = request.agent(app);
  await agent.post('/api/v1/auth/login').send({ email, password }).expect(200);
  return agent;
}

function makeProposal(title) {
  return {
    title,
    domain: 'Software Engineering',
    abstract: 'Progress tracking and 40/40/20 weighted calculation.',
    problem: 'Need accurate individual and team progress.',
    objectives: 'Combine certified tasks, verified evidence, and attendance.',
    solution: 'Deterministic integer-rational progress engine.',
    technology: 'React, TypeScript, Node.js, PostgreSQL',
    scope: 'Phase 03.9',
    outcomes: 'Verified progress metrics and snapshots.',
  };
}

test('Progress calculator: required numeric fixtures (70% team workload, 78% weighted, 60/80 provisional, 80% collaborative evidence)', () => {
  // 1. Team task workload fixture: A 80/100, B 100/200, C 50/50, D 120/150 -> 350/500 = 70% (not 77.5%)
  const teamTasks = [
    { id: 'tA1', title: 'A cert', state: 'completed', completionCertification: 'c1', points: 80, pinnedOwners: [{ id: 'A', share: 100 }], eligibleEvidenceContributors: [] },
    { id: 'tA2', title: 'A open', state: 'in_progress', completionCertification: null, points: 20, taskOwners: [{ id: 'A', share: 100 }], eligibleEvidenceContributors: [] },
    { id: 'tB1', title: 'B cert', state: 'completed', completionCertification: 'c2', points: 100, pinnedOwners: [{ id: 'B', share: 100 }], eligibleEvidenceContributors: [] },
    { id: 'tB2', title: 'B open', state: 'todo', completionCertification: null, points: 100, taskOwners: [{ id: 'B', share: 100 }], eligibleEvidenceContributors: [] },
    { id: 'tC1', title: 'C cert', state: 'completed', completionCertification: 'c3', points: 50, pinnedOwners: [{ id: 'C', share: 100 }], eligibleEvidenceContributors: [] },
    { id: 'tD1', title: 'D cert', state: 'completed', completionCertification: 'c4', points: 120, pinnedOwners: [{ id: 'D', share: 100 }], eligibleEvidenceContributors: [] },
    { id: 'tD2', title: 'D open', state: 'todo', completionCertification: null, points: 30, taskOwners: [{ id: 'D', share: 100 }], eligibleEvidenceContributors: [] },
  ];
  const teamCalc = calculateAuthoritativeProgress({ tasks: teamTasks, attendance: [], studentId: null });
  assert.equal(teamCalc.components.task.earned, 350);
  assert.equal(teamCalc.components.task.possible, 500);
  assert.equal(teamCalc.components.task.percent, 70);

  // 2. Individual weighted example: 80% tasks, 70% evidence, 90% attendance -> 78%
  const indTasks = [
    { id: 't1', title: 'Done+Ev', state: 'completed', completionCertification: 'c1', points: 70, pinnedOwners: [{ id: 'S', share: 100 }], eligibleEvidenceContributors: ['S'] },
    { id: 't2', title: 'Done-NoEv', state: 'completed', completionCertification: 'c2', points: 10, pinnedOwners: [{ id: 'S', share: 100 }], eligibleEvidenceContributors: [] },
    { id: 't3', title: 'Open', state: 'in_progress', completionCertification: null, points: 20, taskOwners: [{ id: 'S', share: 100 }], eligibleEvidenceContributors: [] },
  ];
  const indAtt = [
    ...Array.from({ length: 9 }, (_, i) => ({ student_id: 'S', meeting_id: `m${i}`, status: 'present', eligible_record: true })),
    { student_id: 'S', meeting_id: 'm9', status: 'absent', eligible_record: true },
  ];
  const completeCalc = calculateAuthoritativeProgress({ tasks: indTasks, attendance: indAtt, studentId: 'S' });
  assert.equal(completeCalc.components.task.percent, 80);
  assert.equal(completeCalc.components.evidence.percent, 70);
  assert.equal(completeCalc.components.attendance.percent, 90);
  assert.equal(completeCalc.overallPercent, 78);
  assert.equal(completeCalc.calculationState, 'complete');

  // 3. Missing attendance example: 80% task, 70% evidence, N/A attendance -> 60 earned, 80 assessable, overall null, provisional
  const provisionalCalc = calculateAuthoritativeProgress({ tasks: indTasks, attendance: [], studentId: 'S' });
  assert.equal(provisionalCalc.earnedAvailablePoints, 60);
  assert.equal(provisionalCalc.assessableWeight, 80);
  assert.equal(provisionalCalc.overallPercent, null);
  assert.equal(provisionalCalc.calculationState, 'provisional');
  assert.deepEqual(provisionalCalc.missingComponents, ['attendance']);

  // 4. Collaborative evidence example: 100 pts (A=50, B=30, C=20), evidence covers A and B only -> 80%
  const collabTasks = [
    {
      id: 'tCol',
      title: 'Collab',
      state: 'completed',
      completionCertification: 'c1',
      points: 100,
      pinnedOwners: [
        { id: 'A', share: 50 },
        { id: 'B', share: 30 },
        { id: 'C', share: 20 },
      ],
      eligibleEvidenceContributors: ['A', 'B'],
    },
  ];
  const collabTeam = calculateAuthoritativeProgress({ tasks: collabTasks, attendance: [], studentId: null });
  assert.equal(collabTeam.components.evidence.earned, 80);
  assert.equal(collabTeam.components.evidence.possible, 100);
  assert.equal(collabTeam.components.evidence.percent, 80);
  assert.equal(calculateAuthoritativeProgress({ tasks: collabTasks, attendance: [], studentId: 'A' }).components.evidence.earned, 50);
  assert.equal(calculateAuthoritativeProgress({ tasks: collabTasks, attendance: [], studentId: 'C' }).components.evidence.earned, 0);

  // 5. Zero denominator -> unavailable / N/A
  const emptyCalc = calculateAuthoritativeProgress({ tasks: [], attendance: [], studentId: 'S' });
  assert.equal(emptyCalc.calculationState, 'unavailable');
  assert.equal(emptyCalc.overallPercent, null);
  assert.equal(emptyCalc.components.task.percent, null);
});

async function setupTwoTeamScenario() {
  const pool = await createPglitePool();
  await applyMigrations(pool);
  await ensureDevSeed(pool);
  const storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'projexa-prog-test-'));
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
  const idOf = (email) => dir.body.data.items.find((i) => i.email === email).id;
  const s1Id = idOf('student1@projexa.local');
  const s2Id = idOf('student2@projexa.local');
  const s3Id = idOf('student3@projexa.local');
  const s4Id = idOf('student4@projexa.local');

  // Team Alpha (s1 leader, s2, s3) under mentor1
  const teamAlphaId = (
    await m1
      .post('/api/v1/mentor/teams')
      .send({ sessionId, name: 'Team Alpha', studentIds: [s1Id, s2Id, s3Id] })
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
  await m1.post(`/api/v1/mentor/teams/${teamAlphaId}/leader`).send({ studentId: s1Id }).expect(200);
  await m1.post(`/api/v1/mentor/teams/${teamAlphaId}/finalize`).expect(200);

  const pAlpha = (await s1.put('/api/v1/student/project/draft').send({ proposal: makeProposal('Alpha System') }).expect(200)).body.data.id;
  const subA = (await s1.post(`/api/v1/student/project/${pAlpha}/submit`).send({ revision: 1 }).expect(200)).body.data.versionId;
  await m1.post(`/api/v1/mentor/projects/${pAlpha}/review`).send({ versionId: subA, decision: 'approved', feedback: 'OK' }).expect(200);

  // Team Beta (s3/s4? s3 is already on Alpha, so use s4? Team needs 2+ members: provision student5)
  await admin
    .post('/api/v1/admin/users')
    .send({
      fullName: 'Student Five',
      email: 'student5@projexa.local',
      role: 'student',
      enrollment: 'ENR-2026-005',
      rollNumber: 'CS26005',
      department: 'Computer Science',
      academicSessionId: sessionId,
      batch: 'A1',
    })
    .expect(201);
  // Find temp password? Not needed for mentor/team formation since we can just check s4 & s5? No, invitation needs acceptance.
  // Actually mentor2 can create a forming/finalized team? Let's just create Beta as forming with s4 so it still appears in getOtherTeamsProgress!
  const teamBetaId = (
    await m2
      .post('/api/v1/mentor/teams')
      .send({ sessionId, name: 'Team Beta', studentIds: [s4Id] })
      .expect(201)
  ).body.data.id;

  return {
    pool,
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
    teamAlphaId,
    teamBetaId,
    pAlpha,
  };
}

async function cleanupScenario(ctx) {
  await fs.rm(ctx.storageDir, { recursive: true, force: true }).catch(() => {});
  await ctx.pool.end().catch(() => {});
}

test('Progress lifecycle, evidence reopen regression, snapshots, dashboards & cross-team/internal visibility', async () => {
  const ctx = await setupTwoTeamScenario();
  try {
    // 1. Create official collaborative task (100 pts: s1 60%, s2 40%)
    const tProp = await ctx.s2
      .post(`/api/v1/tasks/${ctx.pAlpha}/actions`)
      .send({
        action: 'create',
        body: {
          title: 'Build Progress Engine',
          description: 'Implement 40/40/20 engine',
          outcome: 'Engine tested',
          effort: '10 hours',
          deliverables: 'Code + tests',
          evidence: 'Verified code + diagram',
          priority: 'high',
          start: '2026-12-19',
          due: '2026-12-28',
          points: 100,
          owners: [{ id: ctx.s1Id, share: 60 }, { id: ctx.s2Id, share: 40 }],
        },
      })
      .expect(200);
    await ctx.s2.post(`/api/v1/tasks/${ctx.pAlpha}/actions`).send({ action: 'submit', id: tProp.body.data.id, revision: 1 }).expect(200);
    const tWs = (await ctx.m1.get(`/api/v1/tasks/${ctx.pAlpha}`).expect(200)).body.data;
    const tVerId = tWs.versions.find((v) => v.proposal_id === tProp.body.data.id).id;
    const taskId = (
      await ctx.m1
        .post(`/api/v1/tasks/${ctx.pAlpha}/actions`)
        .send({ action: 'review', id: tProp.body.data.id, revision: 2, versionId: tVerId, decision: 'approve', reason: 'Approved', points: 100, owners: [{ id: ctx.s1Id, share: 60 }, { id: ctx.s2Id, share: 40 }] })
        .expect(200)
    ).body.data.id;

    // Move task to in_progress; s1 uploads & submits evidence with 2 files; mentor verifies BEFORE completion
    let task = (await ctx.s1.get(`/api/v1/tasks/${ctx.pAlpha}`).expect(200)).body.data.tasks[0];
    await ctx.s1.post(`/api/v1/tasks/${ctx.pAlpha}/actions`).send({ action: 'move', id: taskId, revision: task.revision, state: 'in_progress' }).expect(200);

    const evDraft = await ctx.s1
      .post(`/api/v1/tasks/${taskId}/evidence`)
      .send({
        title: 'S1 Implementation Proof',
        category: 'Source Code',
        description: 'Implemented progress service.',
        kind: 'individual',
        links: ['https://github.com/example/projexa/pull/99'],
      })
      .expect(201);
    const evId = evDraft.body.data.id;
    await ctx.s1.put(`/api/v1/evidence/${evId}/files`).set('Content-Type', 'application/octet-stream').set('X-Draft-Revision', '1').set('X-Document-Name', 'f1.png').send(PNG_BYTES).expect(201);
    await ctx.s1.put(`/api/v1/evidence/${evId}/files`).set('Content-Type', 'application/octet-stream').set('X-Draft-Revision', '2').set('X-Document-Name', 'f2.png').send(PNG_BYTES_2).expect(201);
    const evSub = await ctx.s1.post(`/api/v1/evidence/${evId}/submit`).send({ revision: 3 }).expect(200);
    await ctx.m1.post(`/api/v1/evidence/${evId}/review`).send({ revision: 4, versionId: evSub.body.data.versionId, decision: 'verified', feedback: 'Verified.' }).expect(200);

    // Before task certification: task=0%, evidence=0% (provisional 0/80)
    let pS1 = (await ctx.s1.get('/api/v1/progress').expect(200)).body.data;
    assert.equal(pS1.individual.components.task.percent, 0);
    assert.equal(pS1.individual.components.evidence.percent, 0);

    // Submit & certify task completion with s1's evidence selected
    task = (await ctx.s1.get(`/api/v1/tasks/${ctx.pAlpha}`).expect(200)).body.data.tasks[0];
    await ctx.s1
      .post(`/api/v1/tasks/${ctx.pAlpha}/actions`)
      .send({ action: 'submitCompletion', id: taskId, revision: task.revision, summary: 'Done.', evidenceVersionIds: [evSub.body.data.versionId] })
      .expect(200);
    task = (await ctx.m1.get(`/api/v1/tasks/${ctx.pAlpha}`).expect(200)).body.data.tasks[0];
    await ctx.m1
      .post(`/api/v1/tasks/${ctx.pAlpha}/actions`)
      .send({ action: 'reviewCompletion', id: taskId, revision: task.revision, decision: 'certify', feedback: 'Certified.' })
      .expect(200);

    // Now: s1 has 100% task, 100% evidence (capped at 60/60 even with 2 files); s2 has 100% task, 0% evidence (not attributed!)
    // Team: 100% task, 60% evidence!
    pS1 = (await ctx.s1.get('/api/v1/progress').expect(200)).body.data;
    const pS2 = (await ctx.s2.get('/api/v1/progress').expect(200)).body.data;
    assert.equal(pS1.individual.components.task.percent, 100);
    assert.equal(pS1.individual.components.evidence.percent, 100);
    assert.equal(pS2.individual.components.task.percent, 100);
    assert.equal(pS2.individual.components.evidence.percent, 0);
    assert.equal(pS1.teamDetail.teamProgress.components.evidence.percent, 60);

    // Mark past meeting attendance (s1 present, s2 absent) -> s1 overall = 100%, s2 attendance = 0%
    const mtgId = (
      await ctx.m1
        .post('/api/v1/meetings/actions')
        .send({
          action: 'createMeeting',
          teamId: ctx.teamAlphaId,
          body: { title: 'Sprint Review', agenda: 'Check progress', meetingDate: '2026-12-10', startTime: '10:00', durationMinutes: 30, mode: 'offline', venue: 'Lab 1', participantIds: [ctx.s1Id, ctx.s2Id] },
        })
        .expect(200)
    ).body.data.id;
    await ctx.m1
      .post('/api/v1/meetings/actions')
      .send({
        action: 'markAttendance',
        id: mtgId,
        description: 'Sprint review completed with attendance recorded.',
        entries: [{ studentId: ctx.s1Id, status: 'present' }, { studentId: ctx.s2Id, status: 'absent' }],
      })
      .expect(200);

    pS1 = (await ctx.s1.get('/api/v1/progress').expect(200)).body.data;
    assert.equal(pS1.individual.overallPercent, 100);
    assert.equal(pS1.individual.calculationState, 'complete');
    assert.ok(pS1.individualHistory.length >= 2);

    // Dashboard matches authoritative progress
    const sDash = (await ctx.s1.get('/api/v1/student/dashboard').expect(200)).body.data;
    assert.equal(sDash.progress.individual.overall, 100);
    assert.ok(sDash.otherTeamsProgress.some((ot) => ot.teamName === 'Team Beta'));

    // Internal team visibility: regular member s2 sees teammates' progress & contributions equally to leader s1
    const pS2Full = (await ctx.s2.get('/api/v1/progress').expect(200)).body.data;
    assert.equal(pS2Full.teamDetail.teammates.length, 3);
    assert.ok(pS2Full.teamDetail.teammates.some((tm) => tm.studentId === ctx.s1Id && tm.overallPercent === 100));

    // Other Teams Progress contains NO individual or component breakdowns
    const otherAlpha = pS2Full.otherTeamsProgress.find((ot) => ot.teamId === ctx.teamBetaId);
    assert.ok(otherAlpha);
    assert.equal(otherAlpha.teammates, undefined);
    assert.equal(otherAlpha.components, undefined);

    // Mentor isolation: m1 cannot inspect Team Beta; Admin read-only; manual POST blocked
    await ctx.m1.get(`/api/v1/progress?teamId=${ctx.teamBetaId}`).expect(403);
    await ctx.admin.post('/api/v1/progress').send({}).expect(403);
    const adminProg = (await ctx.admin.get('/api/v1/admin/progress').expect(200)).body.data;
    assert.equal(adminProg.stats.totalTeams, 2);

    // Reopen certified task -> task & evidence credit invalidated, historical snapshot preserved!
    const snapCountBefore = pS1.individualHistory.length;
    task = (await ctx.m1.get(`/api/v1/tasks/${ctx.pAlpha}`).expect(200)).body.data.tasks[0];
    await ctx.m1.post(`/api/v1/tasks/${ctx.pAlpha}/actions`).send({ action: 'reopen', id: taskId, revision: task.revision, state: 'in_progress', reason: 'Needs refactor.' }).expect(200);

    const pS1Reopened = (await ctx.s1.get('/api/v1/progress').expect(200)).body.data;
    assert.equal(pS1Reopened.individual.components.task.percent, 0);
    assert.equal(pS1Reopened.individual.components.evidence.percent, 0);
    assert.equal(pS1Reopened.individual.overallPercent, 20); // 0.4*0 + 0.4*0 + 0.2*100 = 20%
    assert.ok(pS1Reopened.individualHistory.length >= snapCountBefore);
    assert.ok(pS1Reopened.individualHistory.some((h) => h.overallPercent === 100));

    // Recertifying task WITHOUT reverifying evidence does NOT restore stale evidence credit!
    const ev2Draft = await ctx.s1
      .post(`/api/v1/tasks/${taskId}/evidence`)
      .send({
        title: 'S1 Resubmitted Proof (Unverified)',
        category: 'Source Code',
        description: 'Refactored code awaiting verification.',
        kind: 'individual',
        links: ['https://github.com/example/projexa/pull/100'],
      })
      .expect(201);
    const ev2Sub = await ctx.s1.post(`/api/v1/evidence/${ev2Draft.body.data.id}/submit`).send({ revision: 1 }).expect(200);

    task = (await ctx.s1.get(`/api/v1/tasks/${ctx.pAlpha}`).expect(200)).body.data.tasks[0];
    await ctx.s1
      .post(`/api/v1/tasks/${ctx.pAlpha}/actions`)
      .send({ action: 'submitCompletion', id: taskId, revision: task.revision, summary: 'Resubmitted.', evidenceVersionIds: [ev2Sub.body.data.versionId] })
      .expect(200);
    task = (await ctx.m1.get(`/api/v1/tasks/${ctx.pAlpha}`).expect(200)).body.data.tasks[0];
    await ctx.m1
      .post(`/api/v1/tasks/${ctx.pAlpha}/actions`)
      .send({ action: 'reviewCompletion', id: taskId, revision: task.revision, decision: 'certify', feedback: 'Recertified.' })
      .expect(200);

    const pS1Recert = (await ctx.s1.get('/api/v1/progress').expect(200)).body.data;
    assert.equal(pS1Recert.individual.components.task.percent, 100);
    assert.equal(pS1Recert.individual.components.evidence.percent, 0); // Stale verification stays ineligible!

    // Removing s2 revokes s2's internal teammate access immediately
    await ctx.m1.post(`/api/v1/mentor/teams/${ctx.teamAlphaId}/members/${ctx.s2Id}/remove`).send({ reason: 'Left team.' }).expect(200);
    const pS2Removed = (await ctx.s2.get('/api/v1/progress').expect(200)).body.data;
    assert.equal(pS2Removed.teamDetail, null);
  } finally {
    await cleanupScenario(ctx);
  }
});
