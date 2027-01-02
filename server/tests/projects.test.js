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
  const storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'projexa-proj-test-'));
  const storage = createLocalStorage(storageDir);
  const config = loadConfig({ NODE_ENV: 'test', WEB_ORIGIN: 'http://localhost:5173' });
  const identity = createLocalIdentity(pool);
  const app = createApp({ pool, identity, config, storage });
  return { pool, app, storageDir };
}

async function loginAgent(app, email, password) {
  const agent = request.agent(app);
  await agent.post('/api/v1/auth/login').send({ email, password }).expect(200);
  return agent;
}

const COMPLETE_PROPOSAL = {
  title: 'Smart Academic Attendance Analytics',
  domain: 'Academic Systems',
  abstract: 'A deterministic platform for managing academic project proposals and supervision.',
  problem: 'Manual spreadsheets lack version history, auditability, and structured mentor review.',
  objectives: 'Provide collaborative drafting, immutable versions, and structured mentor approvals.',
  solution: 'Build a role-scoped REST API backed by PostgreSQL immutable version tables.',
  technology: 'React, TypeScript, Node.js, Express, PostgreSQL',
  scope: 'Covers proposal drafting, review, modifications, and institutional monitoring.',
  outcomes: 'Reliable academic governance with complete auditability.',
};

test('complete proposal lifecycle: drafts, concurrency, similarity, attachments, leader submit, corrections, approval, modification, membership & admin monitoring', async () => {
  const { pool, app, storageDir } = await setup();
  try {
    const admin = await loginAgent(app, 'admin@projexa.local', 'AdminDev!2026#Change');
    const m1 = await loginAgent(app, 'mentor1@projexa.local', 'MentorDev!2026#Change');
    const m2 = await loginAgent(app, 'mentor2@projexa.local', 'MentorDev!2026#Change');
    const s1 = await loginAgent(app, 'student1@projexa.local', 'StudentDev!2026#Change');
    const s2 = await loginAgent(app, 'student2@projexa.local', 'StudentDev!2026#Change');
    const s3 = await loginAgent(app, 'student3@projexa.local', 'StudentDev!2026#Change');
    const s4 = await loginAgent(app, 'student4@projexa.local', 'StudentDev!2026#Change');

    // Student without finalized team cannot save proposal draft
    await s1.put('/api/v1/student/project/draft').send({ proposal: { title: 'Blocked Draft' } }).expect(403);

    // Form and finalize team (s1 leader, s2, s3)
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
        .send({ sessionId, name: 'Project Alpha', studentIds: [s1Id, s2Id, s3Id] })
        .expect(201)
    ).body.data.id;

    for (const ag of [s1, s2, s3]) {
      const t = await ag.get('/api/v1/student/team').expect(200);
      const invId = t.body.data.invitations.find((i) => i.state === 'pending').id;
      await ag
        .post(`/api/v1/student/invitations/${invId}/respond`)
        .send({ decision: 'accepted', leadershipWillingness: 'maybe', preferredResponsibilities: ['Backend Development'] })
        .expect(200);
    }
    await m1.post(`/api/v1/mentor/teams/${teamId}/leader`).send({ studentId: s1Id }).expect(200);
    await m1.post(`/api/v1/mentor/teams/${teamId}/finalize`).expect(200);

    // Dashboard stage is needs_project before draft
    const dashBefore = await s1.get('/api/v1/student/dashboard').expect(200);
    assert.equal(dashBefore.body.data.stage, 'needs_project');

    // Non-leader (s2) creates incomplete draft
    const d1 = await s2
      .put('/api/v1/student/project/draft')
      .send({ proposal: { title: 'Smart Academic Attendance Analytics' } })
      .expect(200);
    const projectId = d1.body.data.id;
    assert.equal(d1.body.data.draft.revision, 1);

    // s1 updates draft with revision 1 -> revision 2; stale revision 1 fails with 409
    const d2 = await s1
      .put('/api/v1/student/project/draft')
      .send({ revision: 1, proposal: COMPLETE_PROPOSAL })
      .expect(200);
    assert.equal(d2.body.data.draft.revision, 2);

    await s2
      .put('/api/v1/student/project/draft')
      .send({ revision: 1, proposal: { title: 'Stale overwrite' } })
      .expect(409);

    // Self-match excluded from similarity
    const simSelf = await s1
      .get('/api/v1/student/project/similarity?title=Smart+Academic+Attendance+Analytics')
      .expect(200);
    assert.equal(simSelf.body.data.matches.length, 0);

    // Upload valid PDF attachment & reject invalid executable/text upload
    await s1
      .post(`/api/v1/projects/${projectId}/documents`)
      .set('Content-Type', 'application/pdf')
      .set('X-Filename', 'bad.pdf')
      .set('X-Draft-Revision', '2')
      .send(Buffer.from('NOT-A-PDF'))
      .expect(400);

    const pdfUpload = await s1
      .post(`/api/v1/projects/${projectId}/documents`)
      .set('Content-Type', 'application/pdf')
      .set('X-Filename', 'synopsis.pdf')
      .set('X-Draft-Revision', '2')
      .send(Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n'))
      .expect(201);
    const docId = pdfUpload.body.data.id;
    assert.equal(pdfUpload.body.data.revision, 3);

    // Non-team student (s4) cannot download document
    await s4.get(`/api/v1/projects/${projectId}/documents/${docId}`).expect(403);
    // Active member (s2) can download document
    await s2.get(`/api/v1/projects/${projectId}/documents/${docId}`).expect(200);

    // Non-leader (s2) cannot submit proposal
    await s2.post(`/api/v1/student/project/${projectId}/submit`).send({ revision: 3 }).expect(403);

    // Leader (s1) submits v1
    const sub1 = await s1.post(`/api/v1/student/project/${projectId}/submit`).send({ revision: 3 }).expect(200);
    assert.equal(sub1.body.data.versionNumber, 1);

    // Cross-mentor (m2) cannot review
    await m2
      .post(`/api/v1/mentor/projects/${projectId}/review`)
      .send({ versionId: sub1.body.data.versionId, decision: 'approved' })
      .expect(403);

    // m1 requests corrections on v1
    await m1
      .post(`/api/v1/mentor/projects/${projectId}/review`)
      .send({
        versionId: sub1.body.data.versionId,
        decision: 'corrections',
        feedback: 'Expand objectives with measurable milestones.',
      })
      .expect(200);

    // Detach attachment from v2 draft, then verify v1 STILL retains its attachment!
    await s1.delete(`/api/v1/projects/${projectId}/documents/${docId}`).send({ revision: 4 }).expect(200);
    const wsAfterDetach = await s1.get('/api/v1/student/project').expect(200);
    assert.equal(wsAfterDetach.body.data.project.draft.attachments.length, 0);
    assert.equal(wsAfterDetach.body.data.project.versions[0].attachments.length, 1);

    // Leader resubmits v2 and mentor approves v2
    const sub2 = await s1.post(`/api/v1/student/project/${projectId}/submit`).send({ revision: 5 }).expect(200);
    assert.equal(sub2.body.data.versionNumber, 2);

    await m1
      .post(`/api/v1/mentor/projects/${projectId}/review`)
      .send({ versionId: sub2.body.data.versionId, decision: 'approved', feedback: 'Approved for execution.' })
      .expect(200);

    // Duplicate review on already approved version fails
    await m1
      .post(`/api/v1/mentor/projects/${projectId}/review`)
      .send({ versionId: sub2.body.data.versionId, decision: 'rejected', feedback: 'Too late' })
      .expect(409);

    // Student Dashboard reflects active project stage
    const dashActive = await s1.get('/api/v1/student/dashboard').expect(200);
    assert.equal(dashActive.body.data.stage, 'active');
    assert.equal(dashActive.body.data.project.data.currentVersionNumber, 2);

    // Modification lifecycle: s2 saves modification draft, leader s1 submits, approved v2 stays active while pending, m1 approves -> v3
    const modDraft = await s2
      .put(`/api/v1/student/project/${projectId}/modifications/draft`)
      .send({
        reason: 'Adding PostgreSQL indexing scope',
        proposal: { ...COMPLETE_PROPOSAL, technology: 'React, TypeScript, Node.js, Express, PostgreSQL, PGlite' },
      })
      .expect(200);

    await s1
      .post(`/api/v1/student/project/${projectId}/modifications/${modDraft.body.data.modificationId}/submit`)
      .send({ revision: modDraft.body.data.revision })
      .expect(200);

    // Existing v2 remains approved while modification is awaiting_review
    const whilePending = await s1.get('/api/v1/student/project').expect(200);
    assert.equal(whilePending.body.data.project.approvedVersion.number, 2);
    assert.equal(whilePending.body.data.project.openModification.state, 'awaiting_review');

    const modApprove = await m1
      .post(`/api/v1/mentor/projects/${projectId}/modifications/${modDraft.body.data.modificationId}/review`)
      .send({ decision: 'approved', feedback: 'Scope update approved.' })
      .expect(200);
    assert.ok(modApprove.body.data.newVersionId);

    const afterMod = await s1.get('/api/v1/student/project').expect(200);
    assert.equal(afterMod.body.data.project.approvedVersion.number, 3);
    assert.equal(afterMod.body.data.project.versions.length, 3);

    // Membership integration: removing s3 revokes project & attachment access; inviting s4 grants access
    await m1
      .post(`/api/v1/mentor/teams/${teamId}/members/${s3Id}/remove`)
      .send({ reason: 'Moving to another team' })
      .expect(200);
    await s3.get(`/api/v1/projects/${projectId}/documents/${docId}`).expect(403);
    const s3Proj = await s3.get('/api/v1/student/project').expect(200);
    assert.equal(s3Proj.body.data.project, null);

    await m1.post(`/api/v1/mentor/teams/${teamId}/invitations`).send({ studentId: s4Id }).expect(201);
    const s4Team = await s4.get('/api/v1/student/team').expect(200);
    await s4
      .post(`/api/v1/student/invitations/${s4Team.body.data.invitations[0].id}/respond`)
      .send({ decision: 'accepted', leadershipWillingness: 'no', preferredResponsibilities: ['Documentation'] })
      .expect(200);
    const s4Proj = await s4.get('/api/v1/student/project').expect(200);
    assert.equal(s4Proj.body.data.project.id, projectId);

    // Notifications category 'project' & Admin monitoring + Audit
    const s2Notifs = await s2.get('/api/v1/notifications?category=project').expect(200);
    assert.ok(s2Notifs.body.data.items.some((n) => n.eventType === 'PROPOSAL_APPROVED'));

    await s1.get('/api/v1/admin/projects').expect(403);
    const adminProj = await admin.get('/api/v1/admin/projects').expect(200);
    assert.equal(adminProj.body.data.stats.approvedProjects, 1);
    assert.equal(adminProj.body.data.items[0].versions.length, 3);

    const audit = await admin.get('/api/v1/admin/audit/history?action=PROPOSAL_APPROVED').expect(200);
    assert.equal(audit.body.data.items.length, 1);

    // Historical 9-field proposal JSON preserved intact
    assert.equal(adminProj.body.data.items[0].versions[0].proposal.objectives, COMPLETE_PROPOSAL.objectives);
    assert.equal(adminProj.body.data.items[0].versions[0].proposal.outcomes, COMPLETE_PROPOSAL.outcomes);
  } finally {
    await pool.end();
    await fs.rm(storageDir, { recursive: true, force: true });
  }
});

test('simplified 6-required + optional technology proposal validation and resubmission', async () => {
  const { pool, app, storageDir } = await setup();
  try {
    const m1 = await loginAgent(app, 'mentor1@projexa.local', 'MentorDev!2026#Change');
    const s1 = await loginAgent(app, 'student1@projexa.local', 'StudentDev!2026#Change');
    const s2 = await loginAgent(app, 'student2@projexa.local', 'StudentDev!2026#Change');

    const dir = await m1.get('/api/v1/mentor/directory').expect(200);
    const sessionId = dir.body.data.sessions[0].id;
    const byEmail = (email) => dir.body.data.items.find((i) => i.email === email).id;
    const s1Id = byEmail('student1@projexa.local');
    const s2Id = byEmail('student2@projexa.local');

    const teamId = (
      await m1.post('/api/v1/mentor/teams').send({ sessionId, name: 'Simplified Beta', studentIds: [s1Id, s2Id] }).expect(201)
    ).body.data.id;
    for (const ag of [s1, s2]) {
      const t = await ag.get('/api/v1/student/team').expect(200);
      await ag
        .post(`/api/v1/student/invitations/${t.body.data.invitations[0].id}/respond`)
        .send({ decision: 'accepted', leadershipWillingness: 'yes', preferredResponsibilities: ['Frontend Development'] })
        .expect(200);
    }
    await m1.post(`/api/v1/mentor/teams/${teamId}/leader`).send({ studentId: s1Id }).expect(200);
    await m1.post(`/api/v1/mentor/teams/${teamId}/finalize`).expect(200);

    // 6 required fields without optional technology succeeds
    const sixFieldProposal = {
      title: 'Offline First Attendance Ledger',
      domain: 'Campus Automation',
      abstract: 'Deterministic attendance ledger with zero external AI dependencies.',
      problem: 'Manual attendance registers are slow and error-prone for faculty.',
      solution: 'Build a structured REST workflow with immutable audit trails and clear review steps.',
      scope: 'Covers student teams, mentor approvals, and institutional reporting for one semester.',
      technology: '',
    };
    const draft = await s1.put('/api/v1/student/project/draft').send({ proposal: sixFieldProposal }).expect(200);
    const projectId = draft.body.data.id;

    // Submitting with missing required scope fails 400
    await s1
      .put('/api/v1/student/project/draft')
      .send({ revision: 1, proposal: { ...sixFieldProposal, scope: '' } })
      .expect(200);
    await s1.post(`/api/v1/student/project/${projectId}/submit`).send({ revision: 2 }).expect(400);

    // Restore scope without technology -> submit succeeds
    await s1
      .put('/api/v1/student/project/draft')
      .send({ revision: 2, proposal: sixFieldProposal })
      .expect(200);
    const sub = await s1.post(`/api/v1/student/project/${projectId}/submit`).send({ revision: 3 }).expect(200);
    assert.ok(sub.body.data.versionId);

    // Mentor requests corrections, student resubmits, mentor approves
    await m1
      .post(`/api/v1/mentor/projects/${projectId}/review`)
      .send({ versionId: sub.body.data.versionId, decision: 'corrections', feedback: 'Add deployment target in scope.' })
      .expect(200);
    await s1
      .put('/api/v1/student/project/draft')
      .send({ revision: 4, proposal: { ...sixFieldProposal, scope: `${sixFieldProposal.scope} Includes web deployment.` } })
      .expect(200);
    const resub = await s1.post(`/api/v1/student/project/${projectId}/submit`).send({ revision: 5 }).expect(200);
    await m1
      .post(`/api/v1/mentor/projects/${projectId}/review`)
      .send({ versionId: resub.body.data.versionId, decision: 'approved', feedback: 'Approved.' })
      .expect(200);
  } finally {
    await pool.end();
    await fs.rm(storageDir, { recursive: true, force: true });
  }
});
