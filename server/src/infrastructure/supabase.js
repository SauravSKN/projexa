import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { ApiError } from '../modules/accounts/validation.js';

const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
const unavailable = () => new ApiError(503, 'AUTH_UNAVAILABLE', 'Authentication is temporarily unavailable.');

export function hashLocalPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyLocalPassword(password, stored) {
  if (typeof stored !== 'string' || !stored.includes(':')) return false;
  const [salt, hexHash] = stored.split(':');
  const derived = scryptSync(password, salt, 64);
  const expected = Buffer.from(hexHash, 'hex');
  if (derived.length !== expected.length) return false;
  return timingSafeEqual(derived, expected);
}

/**
 * Supabase Auth identity adapter for production / hosted Supabase.
 */
export function createIdentity(config) {
  const admin = createClient(config.supabaseUrl, config.secret, options).auth.admin;
  const client = () => createClient(config.supabaseUrl, config.publishable, options).auth;

  return {
    async login(email, password) {
      const { data, error } = await client().signInWithPassword({ email, password });
      if (error?.code === 'invalid_credentials' || error?.code === 'email_not_confirmed') return null;
      if (error || !data.user || !data.session) throw unavailable();
      return data.user.id;
    },
    async createAccount({ email, password, requestId }) {
      const { data, error } = await admin.createUser({
        email,
        password,
        email_confirm: true,
        app_metadata: { projexa_request_id: requestId },
      });
      if (error?.code === 'email_exists' || error?.code === 'user_already_exists') {
        throw new ApiError(409, 'EMAIL_IN_USE', 'An account already uses this email address.');
      }
      if (error || !data.user) throw unavailable();
      return data.user.id;
    },
    async setPassword(id, password) {
      const { error } = await admin.updateUserById(id, { password });
      if (error?.code === 'same_password') throw new ApiError(400, 'SAME_PASSWORD', 'Choose a different password.');
      if (error?.code === 'weak_password') throw new ApiError(400, 'WEAK_PASSWORD', 'Use a stronger password.');
      if (error) throw unavailable();
    },
    async sendRecovery(email) {
      const { error } = await client().resetPasswordForEmail(email, {
        redirectTo: config.webOrigin + '/reset-password',
      });
      if (error && error.code !== 'over_email_send_rate_limit') throw unavailable();
    },
    async verifyRecovery(token) {
      const { data, error } = await client().verifyOtp({ token_hash: token, type: 'recovery' });
      if (error?.status >= 500 || (error && !error.status)) throw unavailable();
      return error ? null : data.user?.id ?? null;
    },
    async deleteAccount(id) {
      if (!id) return;
      const { error } = await admin.deleteUser(id);
      if (error) throw unavailable();
    },
  };
}

/**
 * Local scrypt identity adapter for non-production development & automated testing.
 */
export function createLocalIdentity(pool, { outboxFile = null, webOrigin = 'http://localhost:5173' } = {}) {
  const recoveryTokens = new Map();
  let lastToken = null;

  return {
    async login(email, password) {
      const res = await pool.query(
        `select p.id, c.password_hash
         from projexa.profiles p
         join projexa.local_credentials c on c.profile_id = p.id
         where p.email = $1`,
        [email.toLowerCase()],
      );
      const row = res.rows[0];
      if (!row || !verifyLocalPassword(password, row.password_hash)) return null;
      return row.id;
    },
    async createAccount({ email, password }) {
      const id = crypto.randomUUID();
      const existing = await pool.query(`select 1 from projexa.profiles where email = $1`, [email.toLowerCase()]);
      if (existing.rows.length > 0) {
        throw new ApiError(409, 'EMAIL_IN_USE', 'An account already uses this email address.');
      }
      this._pendingHashes = this._pendingHashes || new Map();
      this._pendingHashes.set(id, hashLocalPassword(password));
      return id;
    },
    async commitCredential(id) {
      const hash = this._pendingHashes?.get(id);
      if (!hash) return;
      this._pendingHashes.delete(id);
      await pool.query(
        `insert into projexa.local_credentials(profile_id, password_hash)
         values($1, $2)
         on conflict (profile_id) do update set password_hash = excluded.password_hash, updated_at = now()`,
        [id, hash],
      );
    },
    async setPassword(id, password, tx = null) {
      const db = tx || pool;
      const hash = hashLocalPassword(password);
      await db.query(
        `insert into projexa.local_credentials(profile_id, password_hash)
         values($1, $2)
         on conflict (profile_id) do update set password_hash = excluded.password_hash, updated_at = now()`,
        [id, hash],
      );
    },
    async sendRecovery(email) {
      const res = await pool.query(`select id from projexa.profiles where email = $1 and status = 'active'`, [email.toLowerCase()]);
      if (!res.rows[0]) return null;
      const token = randomBytes(24).toString('base64url');
      lastToken = token;
      recoveryTokens.set(token, { userId: res.rows[0].id, expiresAt: Date.now() + 60 * 60 * 1000 });
      if (outboxFile) {
        await fs.mkdir(path.dirname(outboxFile), { recursive: true });
        await fs.writeFile(
          outboxFile,
          JSON.stringify({
            email: email.toLowerCase(),
            resetUrl: `${webOrigin}/reset-password#token_hash=${token}&type=recovery`,
            createdAt: new Date().toISOString(),
          }, null, 2),
          'utf8',
        );
      }
      return token;
    },
    getLastRecoveryTokenForTest() {
      return lastToken;
    },
    async verifyRecovery(token) {
      const entry = recoveryTokens.get(token);
      if (!entry || entry.expiresAt < Date.now()) return null;
      recoveryTokens.delete(token);
      return entry.userId;
    },
  };
}
