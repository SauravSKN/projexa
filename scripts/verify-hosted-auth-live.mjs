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
import { createUnavailableStorage } from '../server/src/infrastructure/storage.js';
import { createIdentity } from '../server/src/infrastructure/supabase.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const envPath = path.resolve(rootDir, process.env.PROJEXA_ENV_FILE || '.env.hosted');

function extractCookie(setCookieHeaders, cookieName) {
  for (const raw of setCookieHeaders) {
    const first = raw.split(';')[0];
    if (first.startsWith(`${cookieName}=`)) {
      return { value: first.slice(cookieName.length + 1), raw };
    }
  }
  return null;
}

async function apiCall(baseUrl, origin, routePath, { method = 'GET', body, cookie } = {}) {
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
  const storage = createUnavailableStorage(config.storageMode);
  const app = createApp({ pool, identity, config, storage });
  const adminClient = createClient(config.supabaseUrl, config.secret, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;

  const runId = `${Date.now()}-${randomBytes(3).toString('hex')}`;
  const tempIds = [];

  try {
    // 0. Verify permanent admin@vpt.edu.in exists and will remain untouched
    const permRes = await pool.query("select id, email, status from projexa.profiles where email = 'admin@vpt.edu.in'");
    assert.equal(permRes.rows.length, 1, 'Permanent hosted admin@vpt.edu.in must exist');

    // Create isolated temporary Admin for live workflow testing
    const tempAdminEmail = `verify-admin-${runId}@projexa-test.local`;
    const tempAdminPass = `Adm!${randomBytes(8).toString('base64url')}9`;
    const tempAdminId = await identity.createAccount({
      email: tempAdminEmail,
      password: tempAdminPass,
      requestId: crypto.randomUUID(),
    });
    tempIds.push(tempAdminId);
    await pool.query(
      `insert into projexa.profiles (id, email, full_name, role, status, must_change_password)
       values ($1, $2, 'Verify Temp Admin', 'admin', 'active', false)`,
      [tempAdminId, tempAdminEmail],
    );

    // 1. Admin login & dashboard/admin access + __Host- Secure cookie check
    const adminLogin = await apiCall(baseUrl, testOrigin, '/auth/login', {
      method: 'POST',
      body: { email: tempAdminEmail, password: tempAdminPass },
    });
    assert.equal(adminLogin.status, 200, `Admin login failed: ${JSON.stringify(adminLogin.json)}`);
    assert.equal(adminLogin.json.data.role, 'admin');
    const adminCookieObj = extractCookie(adminLogin.setCookies, config.cookieName);
    assert.ok(adminCookieObj, 'Expected __Host-projexa_session cookie');
    assert.match(adminCookieObj.raw, /HttpOnly/i);
    assert.match(adminCookieObj.raw, /SameSite=Lax/i);
    assert.match(adminCookieObj.raw, /Secure/i);
    const adminCookie = `${config.cookieName}=${adminCookieObj.value}`;

    const adminMe = await apiCall(baseUrl, testOrigin, '/me', { cookie: adminCookie });
    assert.equal(adminMe.status, 200);
    assert.equal(adminMe.json.data.role, 'admin');
    const usersList = await apiCall(baseUrl, testOrigin, '/admin/users', { cookie: adminCookie });
    assert.equal(usersList.status, 200);
    console.log('[verify:hosted-auth-live] PASS 1: Admin login, __Host- Secure cookie, and /admin/users access.');

    // 2. Admin creates Student and Mentor accounts
    const studentEmail = `verify-student-${runId}@projexa-test.local`;
    const mentorEmail = `verify-mentor-${runId}@projexa-test.local`;

    const createStudent = await apiCall(baseUrl, testOrigin, '/admin/users', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        email: studentEmail,
        fullName: 'Verify Temp Student',
        role: 'student',
        enrollment: `VRF${runId.slice(-6)}`,
        rollNumber: `VR${runId.slice(-4)}`,
        department: 'Computer Science',
        semester: '7',
        batch: '2026-A',
      },
    });
    assert.equal(createStudent.status, 201, `Create student failed: ${JSON.stringify(createStudent.json)}`);
    const studentId = createStudent.json.data.user.id;
    const studentTempPass = createStudent.json.data.temporaryPassword;
    tempIds.push(studentId);
    assert.equal(createStudent.json.data.user.mustChangePassword, true);
    assert.equal(createStudent.json.data.user.tempCredentialStatus, 'pending_available');

    const createMentor = await apiCall(baseUrl, testOrigin, '/admin/users', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        email: mentorEmail,
        fullName: 'Verify Temp Mentor',
        role: 'mentor',
        department: 'Computer Science',
      },
    });
    assert.equal(createMentor.status, 201, `Create mentor failed: ${JSON.stringify(createMentor.json)}`);
    const mentorId = createMentor.json.data.user.id;
    const mentorTempPass = createMentor.json.data.temporaryPassword;
    tempIds.push(mentorId);

    const sAuth = await adminClient.auth.admin.getUserById(studentId);
    const mAuth = await adminClient.auth.admin.getUserById(mentorId);
    assert.ok(sAuth.data?.user && mAuth.data?.user, 'Supabase Auth users must exist for Student and Mentor');
    console.log('[verify:hosted-auth-live] PASS 2: Admin created Student & Mentor accounts linked to Supabase Auth.');

    // 3 & 5a. Temporary password retrieval (valid & invalid re-auth)
    const badReveal = await apiCall(baseUrl, testOrigin, `/admin/users/${studentId}/temp-credential/reveal`, {
      method: 'POST',
      cookie: adminCookie,
      body: { adminPassword: 'WrongAdminPassword!1' },
    });
    assert.equal(badReveal.status, 403);

    const goodReveal = await apiCall(baseUrl, testOrigin, `/admin/users/${studentId}/temp-credential/reveal`, {
      method: 'POST',
      cookie: adminCookie,
      body: { adminPassword: tempAdminPass },
    });
    assert.equal(goodReveal.status, 200);
    assert.equal(goodReveal.json.data.temporaryPassword, studentTempPass);
    assert.match(goodReveal.headers.get('cache-control') || '', /no-store/i);
    console.log('[verify:hosted-auth-live] PASS 3: Encrypted temporary password retrieval & re-auth verified.');

    // 4. Mandatory first-login password change + role-based workspace access (Student & Mentor)
    const sFirstLogin = await apiCall(baseUrl, testOrigin, '/auth/login', {
      method: 'POST',
      body: { email: studentEmail, password: studentTempPass },
    });
    assert.equal(sFirstLogin.status, 200);
    assert.equal(sFirstLogin.json.data.mustChangePassword, true);
    let studentCookie = `${config.cookieName}=${extractCookie(sFirstLogin.setCookies, config.cookieName).value}`;

    const sBlockedMe = await apiCall(baseUrl, testOrigin, '/me', { cookie: studentCookie });
    assert.equal(sBlockedMe.status, 403);
    assert.equal(sBlockedMe.json.error.code, 'PASSWORD_CHANGE_REQUIRED');

    const studentNewPass = `Stu!${randomBytes(8).toString('base64url')}8`;
    const sChange = await apiCall(baseUrl, testOrigin, '/auth/password/change', {
      method: 'POST',
      cookie: studentCookie,
      body: { currentPassword: studentTempPass, password: studentNewPass },
    });
    assert.equal(sChange.status, 200);
    assert.equal(sChange.json.data.mustChangePassword, false);
    studentCookie = `${config.cookieName}=${extractCookie(sChange.setCookies, config.cookieName).value}`;

    const sMe = await apiCall(baseUrl, testOrigin, '/me', { cookie: studentCookie });
    assert.equal(sMe.status, 200);
    assert.equal(sMe.json.data.role, 'student');
    const sDash = await apiCall(baseUrl, testOrigin, '/student/dashboard', { cookie: studentCookie });
    assert.equal(sDash.status, 200);

    // Reveal must now fail (temp credential invalidated & deleted after password change)
    const revealAfterChange = await apiCall(baseUrl, testOrigin, `/admin/users/${studentId}/temp-credential/reveal`, {
      method: 'POST',
      cookie: adminCookie,
      body: { adminPassword: tempAdminPass },
    });
    assert.equal(revealAfterChange.status, 409);

    // Mentor first-login & password change
    const mFirstLogin = await apiCall(baseUrl, testOrigin, '/auth/login', {
      method: 'POST',
      body: { email: mentorEmail, password: mentorTempPass },
    });
    assert.equal(mFirstLogin.status, 200);
    let mentorCookie = `${config.cookieName}=${extractCookie(mFirstLogin.setCookies, config.cookieName).value}`;
    const mentorNewPass = `Men!${randomBytes(8).toString('base64url')}7`;
    const mChange = await apiCall(baseUrl, testOrigin, '/auth/password/change', {
      method: 'POST',
      cookie: mentorCookie,
      body: { currentPassword: mentorTempPass, password: mentorNewPass },
    });
    assert.equal(mChange.status, 200);
    mentorCookie = `${config.cookieName}=${extractCookie(mChange.setCookies, config.cookieName).value}`;
    const mMe = await apiCall(baseUrl, testOrigin, '/me', { cookie: mentorCookie });
    assert.equal(mMe.status, 200);
    assert.equal(mMe.json.data.role, 'mentor');
    console.log('[verify:hosted-auth-live] PASS 4: Mandatory first-login password change, temp-cred invalidation, and role routing.');

    // 5. Login with changed passwords & rejection of old temporary password
    const sOldFail = await apiCall(baseUrl, testOrigin, '/auth/login', {
      method: 'POST',
      body: { email: studentEmail, password: studentTempPass },
    });
    assert.equal(sOldFail.status, 401);
    const sNewLogin = await apiCall(baseUrl, testOrigin, '/auth/login', {
      method: 'POST',
      body: { email: studentEmail, password: studentNewPass },
    });
    assert.equal(sNewLogin.status, 200);
    studentCookie = `${config.cookieName}=${extractCookie(sNewLogin.setCookies, config.cookieName).value}`;
    console.log('[verify:hosted-auth-live] PASS 5: Changed password login succeeds; old temporary password rejected.');

    // 6. Cross-role authorization boundaries
    assert.equal((await apiCall(baseUrl, testOrigin, '/admin/users', { cookie: studentCookie })).status, 403);
    assert.equal((await apiCall(baseUrl, testOrigin, '/mentor/profile', { cookie: studentCookie })).status, 403);
    assert.equal((await apiCall(baseUrl, testOrigin, '/admin/users', { cookie: mentorCookie })).status, 403);
    assert.equal((await apiCall(baseUrl, testOrigin, '/student/dashboard', { cookie: mentorCookie })).status, 403);
    console.log('[verify:hosted-auth-live] PASS 6: Cross-role authorization boundaries enforced.');

    // 7. Account deactivation & session revocation
    const deactivate = await apiCall(baseUrl, testOrigin, `/admin/users/${studentId}/status`, {
      method: 'PATCH',
      cookie: adminCookie,
      body: { status: 'disabled', reason: 'Hosted auth verification deactivation check' },
    });
    assert.equal(deactivate.status, 200);
    assert.equal((await apiCall(baseUrl, testOrigin, '/me', { cookie: studentCookie })).status, 401);
    assert.equal((await apiCall(baseUrl, testOrigin, '/auth/login', {
      method: 'POST',
      body: { email: studentEmail, password: studentNewPass },
    })).status, 403);
    console.log('[verify:hosted-auth-live] PASS 7: Account deactivation revokes active session and blocks login.');

    // 8. Account reactivation
    const reactivate = await apiCall(baseUrl, testOrigin, `/admin/users/${studentId}/status`, {
      method: 'PATCH',
      cookie: adminCookie,
      body: { status: 'active', reason: 'Hosted auth verification reactivation check' },
    });
    assert.equal(reactivate.status, 200);
    const sReLogin = await apiCall(baseUrl, testOrigin, '/auth/login', {
      method: 'POST',
      body: { email: studentEmail, password: studentNewPass },
    });
    assert.equal(sReLogin.status, 200);
    studentCookie = `${config.cookieName}=${extractCookie(sReLogin.setCookies, config.cookieName).value}`;
    console.log('[verify:hosted-auth-live] PASS 8: Account reactivation restores login.');

    // 9. Admin password reset
    const resetRes = await apiCall(baseUrl, testOrigin, `/admin/users/${studentId}/reset-password`, {
      method: 'POST',
      cookie: adminCookie,
      body: {},
    });
    assert.equal(resetRes.status, 200);
    const resetTempPass = resetRes.json.data.temporaryPassword;
    assert.equal((await apiCall(baseUrl, testOrigin, '/me', { cookie: studentCookie })).status, 401);
    const sResetLogin = await apiCall(baseUrl, testOrigin, '/auth/login', {
      method: 'POST',
      body: { email: studentEmail, password: resetTempPass },
    });
    assert.equal(sResetLogin.status, 200);
    assert.equal(sResetLogin.json.data.mustChangePassword, true);
    studentCookie = `${config.cookieName}=${extractCookie(sResetLogin.setCookies, config.cookieName).value}`;
    console.log('[verify:hosted-auth-live] PASS 9: Admin password reset revokes session and issues working temporary password.');

    // 10. Logout
    const logoutRes = await apiCall(baseUrl, testOrigin, '/auth/logout', {
      method: 'POST',
      cookie: studentCookie,
      body: {},
    });
    assert.equal(logoutRes.status, 200);
    assert.equal((await apiCall(baseUrl, testOrigin, '/auth/session', { cookie: studentCookie })).status, 401);
    console.log('[verify:hosted-auth-live] PASS 10: Logout clears session and invalidates subsequent /auth/session.');
  } finally {
    const cleanupErrors = [];
    if (tempIds.length > 0) {
      for (const [label, sql] of [
        ['temporary_credentials', 'delete from projexa.temporary_credentials where profile_id = any($1::uuid[])'],
        ['notifications', 'delete from projexa.notifications where recipient_id = any($1::uuid[])'],
        ['audit_events', 'delete from projexa.audit_events where actor_id = any($1::uuid[]) or target_id = any($1::uuid[])'],
        ['student_academics', 'delete from projexa.student_academics where profile_id = any($1::uuid[])'],
        ['profiles', 'delete from projexa.profiles where id = any($1::uuid[])'],
      ]) {
        try {
          await pool.query(sql, [tempIds]);
        } catch (err) {
          cleanupErrors.push(`${label}: ${err?.message || err}`);
        }
      }
      for (const id of tempIds) {
        const { error } = await adminClient.auth.admin.deleteUser(id);
        if (error) {
          cleanupErrors.push(`auth.deleteUser(${id}): ${error.message}`);
        }
      }
      if (cleanupErrors.length > 0) {
        console.error('[verify:hosted-auth-live] INCOMPLETE CLEANUP:', cleanupErrors.join(' | '));
        process.exitCode = 1;
      } else {
        console.log(`[verify:hosted-auth-live] CLEANUP: Removed ${tempIds.length} temporary test account(s) from DB and Supabase Auth.`);
      }
    }
    const permCheck = await pool.query("select id, email, status from projexa.profiles where email = 'admin@vpt.edu.in'");
    assert.equal(permCheck.rows.length, 1, 'Permanent hosted admin@vpt.edu.in preserved');
    await new Promise((resolve) => server.close(resolve));
    await pool.end();
  }
}

main().catch((err) => {
  console.error('[verify:hosted-auth-live] FAIL:', err?.message || err);
  process.exit(1);
});
