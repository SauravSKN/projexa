import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { createClient } from '@supabase/supabase-js';
import { createApp } from '../server/src/app.js';
import { loadConfig } from '../server/src/infrastructure/config.js';
import { createPgPool } from '../server/src/infrastructure/db.js';
import { createSupabaseStorage } from '../server/src/infrastructure/storage.js';
import { createIdentity } from '../server/src/infrastructure/supabase.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const envPath = path.resolve(rootDir, process.env.PROJEXA_ENV_FILE || '.env.hosted');

// Valid 1x1 PNG (67 bytes)
const VALID_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
);
const VALID_PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n', 'utf8');

function extractCookie(setCookieHeaders, cookieName) {
  for (const raw of setCookieHeaders) {
    const first = raw.split(';')[0];
    if (first.startsWith(`${cookieName}=`)) {
      return first.slice(cookieName.length + 1);
    }
  }
  return null;
}

async function apiJson(baseUrl, origin, routePath, { method = 'GET', body, cookie } = {}) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (method !== 'GET') {
    headers.Origin = origin;
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(`${baseUrl}${routePath}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(15_000),
  });
  const setCookies = typeof res.headers.getSetCookie === 'function'
    ? res.headers.getSetCookie()
    : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')] : []);
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  return { status: res.status, headers: res.headers, setCookies, json };
}

async function apiRaw(baseUrl, origin, routePath, { method = 'PUT', body, cookie, headers = {} } = {}) {
  const reqHeaders = { ...headers };
  if (cookie) reqHeaders.Cookie = cookie;
  if (method !== 'GET') reqHeaders.Origin = origin;
  const res = await fetch(`${baseUrl}${routePath}`, {
    method,
    headers: reqHeaders,
    ...(body !== undefined ? { body } : {}),
    signal: AbortSignal.timeout(15_000),
  });
  const buf = Buffer.from(await res.arrayBuffer());
  let json = null;
  if ((res.headers.get('content-type') || '').includes('application/json')) {
    try {
      json = JSON.parse(buf.toString('utf8'));
    } catch {
      json = null;
    }
  }
  return { status: res.status, headers: res.headers, buffer: buf, json };
}

async function main() {
  if (!fs.existsSync(envPath)) {
    throw new Error(`Hosted env file not found: ${envPath}`);
  }
  const parsed = dotenv.parse(fs.readFileSync(envPath, 'utf8'));
  const hostedEnv = { ...process.env, ...parsed };
  const testOrigin = 'http://localhost:5179';

  const config = loadConfig({
    ...hostedEnv,
    HOSTED_MODE: 'true',
    NODE_ENV: 'production',
    PORT: '0',
    API_HOST: '127.0.0.1',
    WEB_ORIGIN: testOrigin,
  });

  const pool = createPgPool(config.databaseUrl, {
    ssl: config.databaseSsl,
    connectionTimeoutMillis: 15_000,
  });
  const identity = createIdentity(config);
  const storage = createSupabaseStorage(config);
  const app = createApp({ pool, identity, config, storage });
  const adminClient = createClient(config.supabaseUrl, config.secret, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;

  const runId = `${Date.now()}-${randomBytes(3).toString('hex')}`;
  const tempUserIds = [];
  const uploadedObjectKeys = [];
  let tempSessionId = null;
  let tempTeamId = null;
  let tempProjectId = null;

  try {
    // 1. Verify private bucket configuration & path-traversal rejection
    const { data: bucketInfo } = await adminClient.storage.getBucket(config.storageBucket);
    assert.equal(bucketInfo?.public, false, 'Bucket must be private');
    await assert.rejects(() => storage.put('../evil.txt', Buffer.from('x')), { status: 400, code: 'VALIDATION_ERROR' });
    console.log(`[verify:hosted-storage-live] PASS 1: Private bucket (${config.storageBucket}, public=false) & path-traversal rejection.`);

    // 2. Provision temporary test accounts + Academic Session + Approved Team
    const createAuthUser = async (email, password, fullName, role) => {
      const id = await identity.createAccount({ email, password, requestId: crypto.randomUUID() });
      tempUserIds.push(id);
      await pool.query(
        `insert into projexa.profiles (id, email, full_name, role, status, must_change_password)
         values ($1, $2, $3, $4::projexa.account_role, 'active', false)`,
        [id, email, fullName, role],
      );
      return id;
    };

    const s1Pass = `Stu1!${randomBytes(6).toString('base64url')}9`;
    const s1bPass = `Stu1b!${randomBytes(6).toString('base64url')}9`;
    const s2Pass = `Stu2!${randomBytes(6).toString('base64url')}9`;
    const mPass = `Men1!${randomBytes(6).toString('base64url')}9`;
    const s1Id = await createAuthUser(`stor-s1-${runId}@projexa-test.local`, s1Pass, 'Storage Student 1', 'student');
    const s1bId = await createAuthUser(`stor-s1b-${runId}@projexa-test.local`, s1bPass, 'Storage Student 1B', 'student');
    const s2Id = await createAuthUser(`stor-s2-${runId}@projexa-test.local`, s2Pass, 'Storage Student 2', 'student');
    const mId = await createAuthUser(`stor-m1-${runId}@projexa-test.local`, mPass, 'Storage Mentor 1', 'mentor');

    const sessRes = await pool.query(
      `insert into projexa.academic_sessions (code, label, academic_year, semester, department, eligible_batches, state, starts_on, ends_on)
       values ($1, 'Storage Verify Session', '2026-27', '7', 'Computer Science', array['2026-A'], 'active', current_date - 5, current_date + 60)
       returning id`,
      [`STOR-${runId.slice(-8)}`],
    );
    tempSessionId = sessRes.rows[0].id;

    await pool.query(
      `insert into projexa.student_academics (profile_id, enrollment, roll_number, department, semester, batch, academic_session_id)
       values
         ($1, $2, $3, 'Computer Science', '7', '2026-A', $4),
         ($5, $6, $7, 'Computer Science', '7', '2026-A', $4),
         ($8, $9, $10, 'Computer Science', '7', '2026-A', $4)`,
      [
        s1Id, `ST1${runId.slice(-6)}`, `R1${runId.slice(-4)}`, tempSessionId,
        s1bId, `STB${runId.slice(-6)}`, `RB${runId.slice(-4)}`,
        s2Id, `ST2${runId.slice(-6)}`, `R2${runId.slice(-4)}`,
      ],
    );

    const teamRes = await pool.query(
      `insert into projexa.teams (session_id, name, state, mentor_id, leader_id, group_number, finalized_at)
       values ($1, 'Storage Verify Team', 'approved', $2, $3, 'G991', now())
       returning id`,
      [tempSessionId, mId, s1Id],
    );
    tempTeamId = teamRes.rows[0].id;
    await pool.query(
      `insert into projexa.team_memberships (team_id, session_id, student_id, slot)
       values ($1, $2, $3, 1), ($1, $2, $4, 2)`,
      [tempTeamId, tempSessionId, s1Id, s1bId],
    );

    const loginCookie = async (email, password) => {
      const r = await apiJson(baseUrl, testOrigin, '/auth/login', { method: 'POST', body: { email, password } });
      assert.equal(r.status, 200, `Login failed for ${email}`);
      return `${config.cookieName}=${extractCookie(r.setCookies, config.cookieName)}`;
    };

    const s1Cookie = await loginCookie(`stor-s1-${runId}@projexa-test.local`, s1Pass);
    const s2Cookie = await loginCookie(`stor-s2-${runId}@projexa-test.local`, s2Pass);
    const mCookie = await loginCookie(`stor-m1-${runId}@projexa-test.local`, mPass);

    // 3. Profile photo upload, retrieval, content integrity, and invalid rejection
    const badAvatar = await apiRaw(baseUrl, testOrigin, '/me/profile/avatar', {
      method: 'PUT',
      cookie: s1Cookie,
      headers: { 'Content-Type': 'text/plain' },
      body: Buffer.from('not-an-image'),
    });
    assert.ok([400, 415].includes(badAvatar.status), `Expected 400/415 for bad avatar, got ${badAvatar.status}`);

    const putAvatar = await apiRaw(baseUrl, testOrigin, '/me/profile/avatar', {
      method: 'PUT',
      cookie: s1Cookie,
      headers: { 'Content-Type': 'image/png' },
      body: VALID_PNG,
    });
    assert.equal(putAvatar.status, 200, `Avatar upload failed: ${putAvatar.buffer.toString()}`);
    const avRow = await pool.query('select avatar_object_key from projexa.student_profiles where student_id = $1', [s1Id]);
    assert.ok(avRow.rows[0]?.avatar_object_key);
    uploadedObjectKeys.push(avRow.rows[0].avatar_object_key);

    const getAvatar = await apiRaw(baseUrl, testOrigin, '/me/profile/avatar', { method: 'GET', cookie: s1Cookie });
    assert.equal(getAvatar.status, 200);
    assert.ok(getAvatar.buffer.equals(VALID_PNG), 'Downloaded avatar bytes must match uploaded PNG');
    assert.equal((await apiRaw(baseUrl, testOrigin, '/me/profile/avatar', { method: 'GET' })).status, 401);
    console.log('[verify:hosted-storage-live] PASS 2: Profile photo upload, metadata, integrity, and unauthenticated block.');

    // 4. Project proposal draft -> document upload -> submit -> mentor approve
    const saveDraft = await apiJson(baseUrl, testOrigin, '/student/project/draft', {
      method: 'PUT',
      cookie: s1Cookie,
      body: {
        title: `Storage Verify Project ${runId}`,
        domain: 'Cloud Systems',
        abstract: 'Verification of private Supabase Storage integration across PROJEXA.',
        problem: 'Local disk storage does not persist across stateless cloud deployments.',
        objectives: 'Verify private bucket upload, retrieval, and strict access controls.',
        solution: 'Use backend-authorized Supabase Storage adapter with private buckets.',
        technology: 'Node.js, Express, PostgreSQL, Supabase Storage',
        scope: 'All five file upload workflows in PROJEXA.',
        outcomes: 'Reliable private cloud file persistence and authorization.',
      },
    });
    assert.ok([200, 201].includes(saveDraft.status), `Save project draft failed: ${JSON.stringify(saveDraft.json)}`);
    const projDb = await pool.query(
      'select p.id, d.revision from projexa.projects p join projexa.project_drafts d on d.project_id = p.id where p.team_id = $1',
      [tempTeamId],
    );
    tempProjectId = projDb.rows[0].id;
    const draftRev = projDb.rows[0].revision;

    const putProjDoc = await apiRaw(baseUrl, testOrigin, `/projects/${tempProjectId}/documents`, {
      method: 'POST',
      cookie: s1Cookie,
      headers: { 'Content-Type': 'application/pdf', 'x-filename': 'proposal-spec.pdf', 'x-draft-revision': String(draftRev) },
      body: VALID_PDF,
    });
    assert.equal(putProjDoc.status, 201, `Proposal doc upload failed: ${putProjDoc.buffer.toString()}`);
    const docRow = await pool.query('select id, object_key from projexa.project_documents where project_id = $1 limit 1', [tempProjectId]);
    const docId = docRow.rows[0].id;
    uploadedObjectKeys.push(docRow.rows[0].object_key);

    const getProjDoc = await apiRaw(baseUrl, testOrigin, `/projects/${tempProjectId}/documents/${docId}`, { method: 'GET', cookie: s1Cookie });
    assert.equal(getProjDoc.status, 200);
    assert.ok(getProjDoc.buffer.equals(VALID_PDF), 'Proposal PDF bytes must match');
    assert.equal((await apiRaw(baseUrl, testOrigin, `/projects/${tempProjectId}/documents/${docId}`, { method: 'GET', cookie: s2Cookie })).status, 403);
    assert.equal((await apiRaw(baseUrl, testOrigin, `/projects/${tempProjectId}/documents/${docId}`, { method: 'GET' })).status, 401);
    console.log('[verify:hosted-storage-live] PASS 3: Project proposal attachment upload, retrieval, integrity, cross-team & unauth block.');

    // Submit & approve project so task/evidence/final-submission workflows are unlocked
    const revRow = await pool.query('select revision from projexa.project_drafts where project_id = $1', [tempProjectId]);
    const submitProj = await apiJson(baseUrl, testOrigin, `/student/project/${tempProjectId}/submit`, {
      method: 'POST',
      cookie: s1Cookie,
      body: { revision: revRow.rows[0].revision },
    });
    assert.equal(submitProj.status, 200, `Project submit failed: ${JSON.stringify(submitProj.json)}`);
    const pendRow = await pool.query('select pending_version_id from projexa.projects where id = $1', [tempProjectId]);
    const approveProj = await apiJson(baseUrl, testOrigin, `/mentor/projects/${tempProjectId}/review`, {
      method: 'POST',
      cookie: mCookie,
      body: { versionId: pendRow.rows[0].pending_version_id, decision: 'approved', remarks: 'Approved for storage check' },
    });
    assert.equal(approveProj.status, 200, `Project approve failed: ${JSON.stringify(approveProj.json)}`);

    // 5. Create & approve task -> evidence upload, invalid/oversize rejection, retrieval, cross-team block
    const propTask = await apiJson(baseUrl, testOrigin, `/tasks/${tempProjectId}/actions`, {
      method: 'POST',
      cookie: s1Cookie,
      body: {
        action: 'createAndSubmit',
        body: { title: 'Verify Evidence Upload', description: 'Upload cloud evidence file', owners: [{ id: s1Id }] },
      },
    });
    assert.equal(propTask.status, 200, `Task propose failed: ${JSON.stringify(propTask.json)}`);
    const propId = propTask.json.data.id;
    const verRow = await pool.query(
      'select p.revision, v.id as version_id from projexa.task_proposals p join projexa.task_versions v on v.proposal_id = p.id where p.id = $1 order by v.revision desc limit 1',
      [propId],
    );
    const approveTask = await apiJson(baseUrl, testOrigin, `/tasks/${tempProjectId}/actions`, {
      method: 'POST',
      cookie: mCookie,
      body: {
        action: 'review',
        id: propId,
        revision: verRow.rows[0].revision,
        versionId: verRow.rows[0].version_id,
        decision: 'modify_approve',
        reason: 'Approved for storage check',
        body: {
          title: 'Verify Evidence Upload',
          description: 'Upload cloud evidence file',
          points: 10,
          owners: [{ id: s1Id, share: 100 }],
        },
      },
    });
    assert.equal(approveTask.status, 200, `Task approve failed: ${JSON.stringify(approveTask.json)}`);
    const taskDb = await pool.query('select id from projexa.official_tasks where project_id = $1 limit 1', [tempProjectId]);
    const taskId = taskDb.rows[0].id;

    const evCreate = await apiJson(baseUrl, testOrigin, `/tasks/${taskId}/evidence`, {
      method: 'POST',
      cookie: s1Cookie,
      body: { title: 'Storage Evidence', description: 'Verify cloud evidence upload', contributorIds: [s1Id] },
    });
    assert.ok([200, 201].includes(evCreate.status), `Evidence create failed: ${JSON.stringify(evCreate.json)}`);
    const evDb = await pool.query('select id from projexa.evidence_items where task_id = $1 limit 1', [taskId]);
    const evidenceId = evDb.rows[0].id;

    const badEvFile = await apiRaw(baseUrl, testOrigin, `/evidence/${evidenceId}/files`, {
      method: 'PUT',
      cookie: s1Cookie,
      headers: { 'Content-Type': 'application/octet-stream', 'X-Document-Name': 'malware.exe' },
      body: Buffer.from('MZbad'),
    });
    assert.equal(badEvFile.status, 400);

    const oversizedEv = await apiRaw(baseUrl, testOrigin, `/evidence/${evidenceId}/files`, {
      method: 'PUT',
      cookie: s1Cookie,
      headers: { 'Content-Type': 'application/octet-stream', 'X-Document-Name': 'huge.pdf', 'X-Draft-Revision': '1' },
      body: Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(6 * 1024 * 1024, 0x41)]),
    });
    assert.ok([400, 413].includes(oversizedEv.status), `Expected 400/413 for oversized evidence, got ${oversizedEv.status}`);

    const putEvFile = await apiRaw(baseUrl, testOrigin, `/evidence/${evidenceId}/files`, {
      method: 'PUT',
      cookie: s1Cookie,
      headers: { 'Content-Type': 'application/octet-stream', 'X-Document-Name': 'evidence-proof.pdf', 'X-Draft-Revision': '1' },
      body: VALID_PDF,
    });
    assert.equal(putEvFile.status, 201, `Evidence file upload failed: ${putEvFile.buffer.toString()}`);
    const evFileRow = await pool.query('select id, object_key from projexa.evidence_files where evidence_id = $1 limit 1', [evidenceId]);
    const evFileId = evFileRow.rows[0].id;
    uploadedObjectKeys.push(evFileRow.rows[0].object_key);

    const getEvFile = await apiRaw(baseUrl, testOrigin, `/evidence/${evidenceId}/files/${evFileId}`, { method: 'GET', cookie: s1Cookie });
    assert.equal(getEvFile.status, 200);
    assert.ok(getEvFile.buffer.equals(VALID_PDF));
    assert.equal((await apiRaw(baseUrl, testOrigin, `/evidence/${evidenceId}/files/${evFileId}`, { method: 'GET', cookie: s2Cookie })).status, 403);
    assert.equal((await apiRaw(baseUrl, testOrigin, `/evidence/${evidenceId}/files/${evFileId}`, { method: 'GET' })).status, 401);
    console.log('[verify:hosted-storage-live] PASS 4: Evidence upload, invalid/oversize rejection, integrity, cross-team & unauth block.');

    // 6. Meeting attachment upload, retrieval, cross-team block
    const createMeet = await apiJson(baseUrl, testOrigin, '/meetings/actions', {
      method: 'POST',
      cookie: mCookie,
      body: {
        action: 'createMeeting',
        teamId: tempTeamId,
        body: { title: 'Storage Verify Meeting', agenda: 'Verify attachment', meetingDate: '2027-01-10', startTime: '10:00', durationMinutes: 30, mode: 'offline', venue: 'Lab 1' },
      },
    });
    assert.ok([200, 201].includes(createMeet.status), `Meeting create failed: ${JSON.stringify(createMeet.json)}`);
    const meetDb = await pool.query('select id from projexa.meetings where team_id = $1 limit 1', [tempTeamId]);
    const meetingId = meetDb.rows[0].id;

    const putMeetAtt = await apiRaw(baseUrl, testOrigin, `/meetings/${meetingId}/attachments`, {
      method: 'PUT',
      cookie: mCookie,
      headers: { 'Content-Type': 'application/octet-stream', 'X-Document-Name': 'meeting-notes.pdf' },
      body: VALID_PDF,
    });
    assert.ok([200, 201].includes(putMeetAtt.status), `Meeting attachment upload failed: ${putMeetAtt.buffer.toString()}`);
    const attRow = await pool.query('select id, storage_key from projexa.meeting_attachments where meeting_id = $1 limit 1', [meetingId]);
    const attId = attRow.rows[0].id;
    uploadedObjectKeys.push(attRow.rows[0].storage_key);

    const getMeetAtt = await apiRaw(baseUrl, testOrigin, `/meetings/${meetingId}/attachments/${attId}`, { method: 'GET', cookie: s1Cookie });
    assert.equal(getMeetAtt.status, 200);
    assert.ok(getMeetAtt.buffer.equals(VALID_PDF));
    assert.equal((await apiRaw(baseUrl, testOrigin, `/meetings/${meetingId}/attachments/${attId}`, { method: 'GET', cookie: s2Cookie })).status, 403);
    console.log('[verify:hosted-storage-live] PASS 5: Meeting attachment upload, retrieval, integrity, and cross-team block.');

    // 7. Final submission file upload, retrieval, cross-team block & direct public URL block
    const finalWs = await apiJson(baseUrl, testOrigin, `/final-submissions/${tempProjectId}`, { method: 'GET', cookie: s1Cookie });
    assert.equal(finalWs.status, 200, `Final submission workspace failed: ${JSON.stringify(finalWs.json)}`);
    const reqId = finalWs.json.data.requirements[0].id;

    const putFinal = await apiRaw(baseUrl, testOrigin, `/final-submissions/${tempProjectId}/files`, {
      method: 'PUT',
      cookie: s1Cookie,
      headers: { 'Content-Type': 'application/octet-stream', 'X-Document-Name': 'final-report.pdf', 'X-Requirement-Id': reqId },
      body: VALID_PDF,
    });
    assert.ok([200, 201].includes(putFinal.status), `Final submission upload failed: ${putFinal.buffer.toString()}`);
    const fFileRow = await pool.query('select id, object_key from projexa.final_submission_files where project_id = $1 limit 1', [tempProjectId]);
    const fFileId = fFileRow.rows[0].id;
    const finalObjectKey = fFileRow.rows[0].object_key;
    uploadedObjectKeys.push(finalObjectKey);

    const getFinal = await apiRaw(baseUrl, testOrigin, `/final-submissions/${tempProjectId}/files/${fFileId}`, { method: 'GET', cookie: s1Cookie });
    assert.equal(getFinal.status, 200);
    assert.ok(getFinal.buffer.equals(VALID_PDF));
    assert.equal((await apiRaw(baseUrl, testOrigin, `/final-submissions/${tempProjectId}/files/${fFileId}`, { method: 'GET', cookie: s2Cookie })).status, 403);

    const pubObjectProbe = await fetch(`${config.supabaseUrl}/storage/v1/object/public/${config.storageBucket}/${finalObjectKey}`, {
      signal: AbortSignal.timeout(8_000),
    });
    assert.notEqual(pubObjectProbe.status, 200, 'Direct public URL to uploaded object must be blocked');
    console.log(`[verify:hosted-storage-live] PASS 6: Final submission upload, retrieval, cross-team block & direct public URL blocked (HTTP ${pubObjectProbe.status}).`);
  } finally {
    const cleanupErrors = [];
    for (const key of uploadedObjectKeys) {
      try {
        await storage.remove(key);
      } catch (err) {
        cleanupErrors.push(`storage.remove(${key}): ${err?.message || err}`);
      }
    }
    const safeDbCleanup = async (label, sql, params) => {
      try {
        await pool.query(sql, params);
      } catch (err) {
        cleanupErrors.push(`${label}: ${err?.message || err}`);
      }
    };
    if (tempProjectId) {
      await safeDbCleanup('project_draft_files', 'delete from projexa.project_draft_files where project_id = $1', [tempProjectId]);
      await safeDbCleanup('project_documents', 'delete from projexa.project_documents where project_id = $1', [tempProjectId]);
      await safeDbCleanup('evidence_files', 'delete from projexa.evidence_files ef using projexa.evidence_items ei where ef.evidence_id = ei.id and ei.project_id = $1', [tempProjectId]);
      await safeDbCleanup('evidence_items', 'delete from projexa.evidence_items where project_id = $1', [tempProjectId]);
      await safeDbCleanup('official_tasks', 'delete from projexa.official_tasks where project_id = $1', [tempProjectId]);
      await safeDbCleanup('task_proposals', 'delete from projexa.task_proposals where project_id = $1', [tempProjectId]);
      await safeDbCleanup('project_drafts', 'delete from projexa.project_drafts where project_id = $1', [tempProjectId]);
      await safeDbCleanup('projects', 'delete from projexa.projects where id = $1', [tempProjectId]);
    }
    if (tempTeamId) {
      await safeDbCleanup('workflow_events', 'delete from projexa.workflow_events where team_id = $1', [tempTeamId]);
      await safeDbCleanup('team_memberships', 'delete from projexa.team_memberships where team_id = $1', [tempTeamId]);
      await safeDbCleanup('teams', 'delete from projexa.teams where id = $1', [tempTeamId]);
    }
    if (tempSessionId) {
      await safeDbCleanup('student_academics', 'delete from projexa.student_academics where academic_session_id = $1', [tempSessionId]);
      await safeDbCleanup('academic_sessions', 'delete from projexa.academic_sessions where id = $1', [tempSessionId]);
    }
    if (tempUserIds.length > 0) {
      await safeDbCleanup('student_profiles', 'delete from projexa.student_profiles where student_id = any($1::uuid[])', [tempUserIds]);
      await safeDbCleanup('notifications', 'delete from projexa.notifications where recipient_id = any($1::uuid[])', [tempUserIds]);
      await safeDbCleanup('audit_events', 'delete from projexa.audit_events where actor_id = any($1::uuid[]) or target_id = any($1::uuid[])', [tempUserIds]);
      await safeDbCleanup('profiles', 'delete from projexa.profiles where id = any($1::uuid[])', [tempUserIds]);
      for (const id of tempUserIds) {
        const { error } = await adminClient.auth.admin.deleteUser(id);
        if (error) {
          cleanupErrors.push(`auth.deleteUser(${id}): ${error.message}`);
        }
      }
    }
    if (cleanupErrors.length > 0) {
      console.error(`[verify:hosted-storage-live] INCOMPLETE CLEANUP (${cleanupErrors.length} item(s)):`, cleanupErrors.join(' | '));
    } else {
      console.log(`[verify:hosted-storage-live] CLEANUP: Removed ${uploadedObjectKeys.length} cloud object(s) and ${tempUserIds.length} temp user(s).`);
    }
    const permCheck = await pool.query("select id, email, status from projexa.profiles where email = 'admin@vpt.edu.in'");
    assert.equal(permCheck.rows.length, 1, 'Permanent hosted admin@vpt.edu.in preserved');
    await new Promise((resolve) => server.close(resolve));
    await pool.end();
  }
}

main().catch((err) => {
  console.error('[verify:hosted-storage-live] FAIL:', err?.stack || err?.message || err);
  process.exit(1);
});
