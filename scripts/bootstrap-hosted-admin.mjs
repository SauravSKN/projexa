import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { createClient } from '@supabase/supabase-js';
import { loadConfig } from '../server/src/infrastructure/config.js';
import { createPgPool } from '../server/src/infrastructure/db.js';
import { createIdentity } from '../server/src/infrastructure/supabase.js';
import { emailAddress, field, passwordValue } from '../server/src/modules/accounts/validation.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const envPath = path.resolve(rootDir, process.env.PROJEXA_ENV_FILE || '.env.hosted');

function fail(message) {
  console.error(`[bootstrap:hosted-admin] FAIL: ${message}`);
  process.exit(1);
}

function parseArg(flag) {
  const idx = process.argv.indexOf(flag);
  return idx !== -1 && idx + 1 < process.argv.length ? process.argv[idx + 1] : '';
}

function promptLine(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

function promptHidden(question) {
  return new Promise((resolve) => {
    if (!process.stdin.isTTY) {
      fail('Password must be provided via interactive TTY prompt or BOOTSTRAP_ADMIN_PASSWORD.');
    }
    process.stdout.write(question);
    const chars = [];
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding('utf8');
    const onData = (ch) => {
      if (ch === '\r' || ch === '\n' || ch === '\u0004') {
        process.stdin.setRawMode(false);
        process.stdin.pause();
        process.stdin.removeListener('data', onData);
        process.stdout.write('\n');
        resolve(chars.join(''));
      } else if (ch === '\u0003') {
        process.stdin.setRawMode(false);
        process.stdout.write('\n');
        process.exit(1);
      } else if (ch === '\u007f' || ch === '\b') {
        if (chars.length > 0) chars.pop();
      } else {
        chars.push(ch);
      }
    };
    process.stdin.on('data', onData);
  });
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

  const config = loadConfig(hostedEnv);
  if (config.authMode !== 'supabase') {
    fail(`AUTH_MODE must be "supabase" (received "${config.authMode}").`);
  }
  if (!config.databaseSsl) {
    fail('DATABASE_SSL must not be disabled for hosted Supabase PostgreSQL.');
  }

  if (process.argv.includes('--check-admin')) {
    const pool = createPgPool(config.databaseUrl, { ssl: config.databaseSsl, connectionTimeoutMillis: 15_000 });
    const adminClient = createClient(config.supabaseUrl, config.secret, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    try {
      const res = await pool.query(
        "select id, email, full_name, role, status, must_change_password from projexa.profiles where role = 'admin'",
      );
      console.log(`[bootstrap:hosted-admin] Admin profiles found: ${res.rows.length}`);
      for (const row of res.rows) {
        const authRes = await adminClient.auth.admin.getUserById(row.id);
        console.log(
          `  - id=${row.id}, email=${row.email}, status=${row.status}, mustChangePassword=${row.must_change_password}, supabaseAuthFound=${Boolean(authRes.data?.user)}`,
        );
      }
      return;
    } finally {
      await pool.end();
    }
  }

  const rawEmail = parseArg('--email') || process.env.BOOTSTRAP_ADMIN_EMAIL || await promptLine('Admin Email: ');
  const rawName = parseArg('--name') || process.env.BOOTSTRAP_ADMIN_NAME || await promptLine('Admin Full Name: ');
  const rawPassword = process.env.BOOTSTRAP_ADMIN_PASSWORD || await promptHidden('Admin Password (min 10 chars, upper/lower/digit): ');

  const adminEmail = emailAddress(rawEmail);
  const adminName = field(rawName, 'Full name', 2, 120);
  const adminPassword = passwordValue(rawPassword, true);

  const pool = createPgPool(config.databaseUrl, {
    ssl: config.databaseSsl,
    connectionTimeoutMillis: 15_000,
  });
  const identity = createIdentity(config);

  try {
    const existing = await pool.query(
      "select id, email, role, status from projexa.profiles where email = $1 or role = 'admin'",
      [adminEmail],
    );
    const sameEmail = existing.rows.find((r) => r.email === adminEmail);
    if (sameEmail) {
      fail(`A profile already exists for ${adminEmail} (role=${sameEmail.role}, status=${sameEmail.status}).`);
    }
    const existingAdmin = existing.rows.find((r) => r.role === 'admin');
    if (existingAdmin && !process.argv.includes('--allow-additional-admin')) {
      fail(`An admin account already exists (${existingAdmin.email}). Pass --allow-additional-admin only if intentional.`);
    }

    const requestId = crypto.randomUUID();
    const userId = await identity.createAccount({
      email: adminEmail,
      password: adminPassword,
      requestId,
    });

    const client = await pool.connect();
    try {
      await client.query('begin');
      await client.query(
        `insert into projexa.profiles (id, email, full_name, role, status, must_change_password)
         values ($1, $2, $3, 'admin', 'active', false)`,
        [userId, adminEmail, adminName],
      );
      await client.query(
        `insert into projexa.audit_events (actor_id, target_id, action, reason, metadata)
         values ($1, $1, 'ADMIN_BOOTSTRAPPED', 'Hosted administrator bootstrap', $2::jsonb)`,
        [userId, JSON.stringify({ requestId })],
      );
      await client.query('commit');
      console.log(`[bootstrap:hosted-admin] OK: Created hosted Admin profile (${adminEmail}, id=${userId}).`);
    } catch (dbErr) {
      await client.query('rollback').catch(() => {});
      await identity.deleteAccount(userId).catch(() => {});
      throw dbErr;
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  fail(err?.message || 'Bootstrap failed.');
});
