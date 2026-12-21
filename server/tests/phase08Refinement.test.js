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

async function login(app, email, password) {
  const agent = request.agent(app);
  await agent.post('/api/v1/auth/login').send({ email, password }).expect(200);
  return agent;
}

async function setupEnv() {
  const storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'projexa-p812-'));
  const pool = await createPglitePool(path.join(storageDir, 'pgdata'));
  await applyMigrations(pool);
  await ensureDevSeed(pool, path.join(storageDir, 'creds.json'));

  const storage = createLocalStorage(path.join(storageDir, 'files'));
  const config = loadConfig({ NODE_ENV: 'test', WEB_ORIGIN: 'http://localhost:5173' });
  const identity = createLocalIdentity(pool, { outboxFile: path.join(storageDir, 'outbox.json'), webOrigin: config.webOrigin });
  const app = createApp({ pool, identity, config, storage });

  const admin = await login(app, 'admin@projexa.local', 'AdminDev!2026#Change');
  const m1 = await login(app, 'mentor1@projexa.local', 'MentorDev!2026#Change');
  const s1 = await login(app, 'student1@projexa.local', 'StudentDev!2026#Change');
  const s2 = await login(app, 'student2@projexa.local', 'StudentDev!2026#Change');
  const dir = (await m1.get('/api/v1/mentor/directory').expect(200)).body.data;

  return { storageDir, pool, app, admin, m1, s1, s2, dir };
}

test('Phase 08.1.2: Encrypted temporary credential reveal, replacement, revocation, and cleanup on password change', async () => {
  const ctx = await setupEnv();
  try {
    const { pool, app, admin, m1, s1, dir } = ctx;
    const sessionId = dir.sessions[0].id;

    // 1. Admin creates a student account
    const createRes = await admin.post('/api/v1/admin/users').send({
      fullName: 'Temp Cred Student',
      email: 'tempcred.student@projexa.local',
      role: 'student',
      enrollment: 'CS2026999',
      department: 'Computer Science',
      academicSessionId: sessionId,
      semester: '7',
      batch: '2026-A',
    }).expect(201);
    assert.ok(createRes.headers['cache-control']?.includes('no-store'));
    const userId = createRes.body.data.user.id;
    const initialTempPwd = createRes.body.data.temporaryPassword;

    // Ordinary account list must NEVER expose temporaryPassword, only tempCredentialStatus
    const listRes = await admin.get('/api/v1/admin/users?search=tempcred.student').expect(200);
    const listBody = listRes.body.data;
    const listed = (listBody.users ?? listBody.items ?? []).find((u) => u.id === userId);
    assert.equal(listed.tempCredentialStatus, 'pending_available');
    assert.equal(listed.temporaryPassword, undefined);

    // Non-admin and wrong admin password cannot reveal
    await m1.post(`/api/v1/admin/users/${userId}/temp-credential/reveal`).send({ adminPassword: 'MentorDev!2026#Change' }).expect(403);
    await s1.post(`/api/v1/admin/users/${userId}/temp-credential/reveal`).send({ adminPassword: 'StudentDev!2026#Change' }).expect(403);
    await admin.post(`/api/v1/admin/users/${userId}/temp-credential/reveal`).send({ adminPassword: 'WrongAdminPassword!' }).expect(403);

    // Valid Admin re-auth reveals temporary password with no-store and audit log (without secret)
    const revRes = await admin.post(`/api/v1/admin/users/${userId}/temp-credential/reveal`).send({ adminPassword: 'AdminDev!2026#Change' }).expect(200);
    assert.ok(revRes.headers['cache-control']?.includes('no-store'));
    assert.equal(revRes.body.data.temporaryPassword, initialTempPwd);

    const auditRows = (await pool.query(
      `select action, reason, metadata::text as meta from projexa.audit_events where target_id = $1 and action = 'ADMIN_TEMP_CREDENTIAL_REVEALED'`,
      [userId],
    )).rows;
    assert.equal(auditRows.length, 1);
    assert.ok(!auditRows[0].meta.includes(initialTempPwd), 'Audit log must never record credential value');

    // Reset password replaces encrypted credential
    const resetRes = await admin.post(`/api/v1/admin/users/${userId}/reset-password`).send({}).expect(200);
    const resetPwd = resetRes.body.data.temporaryPassword;
    assert.notEqual(resetPwd, initialTempPwd);
    const revAfterReset = await admin.post(`/api/v1/admin/users/${userId}/temp-credential/reveal`).send({ adminPassword: 'AdminDev!2026#Change' }).expect(200);
    assert.equal(revAfterReset.body.data.temporaryPassword, resetPwd);

    // Student logs in with temporary password and changes it -> credential permanently deleted!
    const tempAgent = request.agent(app);
    await tempAgent.post('/api/v1/auth/login').send({ email: 'tempcred.student@projexa.local', password: resetPwd }).expect(200);
    await tempAgent.post('/api/v1/auth/password/change').send({ currentPassword: resetPwd, password: 'BrandNewPassword!2026' }).expect(200);

    const remainingRows = (await pool.query(`select count(*)::int as c from projexa.temporary_credentials where profile_id = $1`, [userId])).rows[0].c;
    assert.equal(remainingRows, 0, 'Temporary credential must be permanently deleted after password change');
    await admin.post(`/api/v1/admin/users/${userId}/temp-credential/reveal`).send({ adminPassword: 'AdminDev!2026#Change' }).expect(409);

    // Deactivating a second pending account revokes its retrievable temporary credential
    const create2 = (await admin.post('/api/v1/admin/users').send({
      fullName: 'Revoked Cred Mentor',
      email: 'revoked.mentor@projexa.local',
      role: 'mentor',
      department: 'Computer Science',
    }).expect(201)).body.data;
    await admin.patch(`/api/v1/admin/users/${create2.user.id}/status`).send({ status: 'disabled', reason: 'Test revocation' }).expect(200);
    await admin.post(`/api/v1/admin/users/${create2.user.id}/temp-credential/reveal`).send({ adminPassword: 'AdminDev!2026#Change' }).expect(409);
  } finally {
    await ctx.pool.end();
    await fs.rm(ctx.storageDir, { recursive: true, force: true });
  }
});

test('Phase 08.1.2: Task workspace team readiness is true for finalized teams and Final Submission accepts repo link + files', async () => {
  const ctx = await setupEnv();
  try {
    const { m1, s1, s2, dir } = ctx;
    const sessionId = dir.sessions[0].id;
    const s1Id = dir.items.find((i) => i.email === 'student1@projexa.local').id;
    const s2Id = dir.items.find((i) => i.email === 'student2@projexa.local').id;

    const teamId = (await m1.post('/api/v1/mentor/teams').send({
      sessionId,
      name: 'P812 Readiness Team',
      studentIds: [s1Id, s2Id],
    }).expect(201)).body.data.id;

    const i1 = (await s1.get('/api/v1/student/team').expect(200)).body.data.invitations[0].id;
    const i2 = (await s2.get('/api/v1/student/team').expect(200)).body.data.invitations[0].id;
    await s1.post(`/api/v1/student/invitations/${i1}/respond`).send({ decision: 'accepted', leadershipWillingness: 'yes', preferredResponsibilities: ['Backend Development'] }).expect(200);
    await s2.post(`/api/v1/student/invitations/${i2}/respond`).send({ decision: 'accepted', leadershipWillingness: 'no', preferredResponsibilities: ['Testing and QA'] }).expect(200);
    await m1.post(`/api/v1/mentor/teams/${teamId}/leader`).send({ studentId: s1Id }).expect(200);
    await m1.post(`/api/v1/mentor/teams/${teamId}/finalize`).send({}).expect(200);

    const draftProj = (await s1.put('/api/v1/student/project/draft').send({
      proposal: {
        title: 'P812 Verification Project',
        domain: 'Systems',
        abstract: 'Verifying task workspace team readiness and final submission repository link persistence.',
        problem: 'Readiness check previously used project ID instead of team ID.',
        objectives: 'Confirm readiness.isReady is true and final submission succeeds.',
        solution: 'Fix getTeamReadiness and Final Submission api.ts double-stringify.',
        technology: 'React, Node.js, PostgreSQL',
        scope: 'Phase 08.1.2',
        outcomes: 'Zero false readiness blockers and clean final submission.',
      },
    }).expect(200)).body.data;
    const projId = draftProj.id;
    const subProj = (await s1.post(`/api/v1/student/project/${projId}/submit`).send({ revision: 1 }).expect(200)).body.data;
    await m1.post(`/api/v1/mentor/projects/${projId}/review`).send({ versionId: subProj.versionId, decision: 'approved', feedback: 'Approved' }).expect(200);

    // 1. Task workspace readiness must be true with 0 blockers
    const taskWs = (await s1.get(`/api/v1/tasks/${projId}`).expect(200)).body.data;
    assert.equal(taskWs.readiness.isReady, true, `Expected readiness.isReady=true, got blockers: ${JSON.stringify(taskWs.readiness.blockers)}`);
    assert.equal(taskWs.readiness.blockers.length, 0);

    // 2. Final submission: upload report + presentation + additional file, save HTTPS repo link, and submit
    const fsWs = (await s1.get(`/api/v1/final-submissions/${projId}`).expect(200)).body.data;
    const reportReq = fsWs.requirements.find((r) => r.reqKey === 'final_report');
    const presReq = fsWs.requirements.find((r) => r.reqKey === 'final_presentation');
    const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');

    await s1.put(`/api/v1/final-submissions/${projId}/files`)
      .set('Content-Type', 'application/octet-stream')
      .set('X-Document-Name', 'report.pdf')
      .set('X-Requirement-Id', reportReq.id)
      .send(pdfBytes)
      .expect(201);

    await s1.put(`/api/v1/final-submissions/${projId}/files`)
      .set('Content-Type', 'application/octet-stream')
      .set('X-Document-Name', 'slides.pdf')
      .set('X-Requirement-Id', presReq.id)
      .send(pdfBytes)
      .expect(201);

    const afterFiles = (await s1.put(`/api/v1/final-submissions/${projId}/files`)
      .set('Content-Type', 'application/octet-stream')
      .set('X-Document-Name', 'extra.pdf')
      .send(pdfBytes)
      .expect(201)).body.data;

    const saved = (await s1.put(`/api/v1/final-submissions/${projId}/draft`).send({
      revision: afterFiles.draft.revision,
      summary: 'Final deliverables ready for mentor review.',
      repositoryUrl: 'https://github.com/SauravSKN/projexa',
      demoUrl: '',
      videoUrl: '',
    }).expect(200)).body.data;

    assert.equal(saved.readiness.completedRequired, 3);
    assert.equal(saved.readiness.missingRequired.length, 0);
    assert.equal(saved.draft.repositoryUrl, 'https://github.com/SauravSKN/projexa');

    const submitted = (await s1.post(`/api/v1/final-submissions/${projId}/submit`).send({ revision: saved.draft.revision }).expect(200)).body.data;
    assert.equal(submitted.submission.state, 'submitted');
  } finally {
    await ctx.pool.end();
    await fs.rm(ctx.storageDir, { recursive: true, force: true });
  }
});
