import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { createClient } from '@supabase/supabase-js';
import { loadConfig } from '../server/src/infrastructure/config.js';
import { createPgPool } from '../server/src/infrastructure/db.js';
import { createIdentity } from '../server/src/infrastructure/supabase.js';
import { createTempCredentialVault } from '../server/src/infrastructure/tempCredentialVault.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const envPath = path.resolve(rootDir, process.env.PROJEXA_ENV_FILE || '.env.hosted');

function fail(message) {
  console.error(`[verify:hosted] FAIL: ${message}`);
  process.exit(1);
}

async function main() {
  if (!fs.existsSync(envPath)) {
    fail(`Hosted environment file not found at ${envPath}`);
  }

  const parsed = dotenv.parse(fs.readFileSync(envPath, 'utf8'));
  const hostedEnv = { ...process.env, ...parsed };

  if (hostedEnv.HOSTED_MODE !== 'true' && hostedEnv.NODE_ENV !== 'production') {
    fail('HOSTED_MODE=true (or NODE_ENV=production) is required; refusing local/PGlite fallback.');
  }

  let config;
  try {
    config = loadConfig(hostedEnv);
  } catch (err) {
    fail(err.message);
  }

  if (config.authMode !== 'supabase') {
    fail(`AUTH_MODE must be "supabase" for hosted verification (received "${config.authMode}").`);
  }
  if (!config.databaseSsl) {
    fail('DATABASE_SSL must not be disabled for hosted Supabase PostgreSQL verification.');
  }
  if (!/^postgres(ql)?:\/\//i.test(config.databaseUrl)) {
    fail('DATABASE_URL must be a valid postgres:// or postgresql:// connection string.');
  }
  if (!/^https:\/\//i.test(config.supabaseUrl)) {
    fail('SUPABASE_URL must be an https:// Supabase project URL.');
  }

  const vault = createTempCredentialVault(hostedEnv);
  if (!vault.isConfigured()) {
    fail('TEMP_CREDENTIAL_ENCRYPTION_KEY is missing or invalid.');
  }
  const caNote = config.databaseSsl?.ca ? 'with trusted CA cert' : 'system CA store';
  console.log(`[verify:hosted] OK: Hosted config & encryption key format verified (${caNote}; no secrets printed).`);

  // 1. Verify PostgreSQL + TLS connection (strictly read-only)
  const pool = createPgPool(config.databaseUrl, {
    ssl: config.databaseSsl,
    connectionTimeoutMillis: 10_000,
  });

  try {
    const infoRes = await pool.query(
      'select current_database() as db_name, current_user as db_user, version() as pg_version',
    );
    const info = infoRes.rows[0];
    let tlsStatus = 'enabled (client TLS verified)';
    try {
      const sslRes = await pool.query(
        'select ssl, version as tls_version from pg_stat_ssl where pid = pg_backend_pid()',
      );
      if (sslRes.rows[0]) {
        tlsStatus = sslRes.rows[0].ssl
          ? `active (${sslRes.rows[0].tls_version || 'TLS'})`
          : 'INACTIVE';
      }
    } catch {
      // pg_stat_ssl may be restricted on some pooler roles; client TLS handshake already succeeded.
    }
    if (tlsStatus === 'INACTIVE') {
      fail('PostgreSQL connection succeeded without active TLS.');
    }
    console.log(
      `[verify:hosted] OK: PostgreSQL connected (db=${info.db_name}, user=${info.db_user}, tls=${tlsStatus}).`,
    );
  } finally {
    await pool.end();
  }

  // 2. Verify Supabase Auth API + Publishable key
  const healthRes = await fetch(`${config.supabaseUrl}/auth/v1/health`, {
    headers: { apikey: config.publishable },
    signal: AbortSignal.timeout(8_000),
  });
  if (!healthRes.ok) {
    fail(`Supabase Auth health endpoint returned HTTP ${healthRes.status}.`);
  }
  console.log(`[verify:hosted] OK: Supabase Auth API reachable (HTTP ${healthRes.status}) with publishable key.`);

  // 3. Verify Secret key + hosted Auth adapter compatibility (strictly read-only)
  const adminClient = createClient(config.supabaseUrl, config.secret, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { error: adminError } = await adminClient.auth.admin.listUsers({ page: 1, perPage: 1 });
  if (adminError) {
    fail(`Supabase Auth admin API check failed (${adminError.code || adminError.status || 'unknown error'}).`);
  }
  createIdentity(config);
  console.log('[verify:hosted] OK: Hosted Auth admin adapter compatibility verified (read-only listUsers).');
  console.log('[verify:hosted] PASS: All hosted Supabase connectivity checks succeeded.');
}

main().catch((err) => {
  fail(err?.message || 'Unexpected connectivity error.');
});
