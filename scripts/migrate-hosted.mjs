import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { loadConfig } from '../server/src/infrastructure/config.js';
import { applyMigrations, createPgPool } from '../server/src/infrastructure/db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const envPath = path.resolve(rootDir, process.env.PROJEXA_ENV_FILE || '.env.hosted');
const dryInspectOnly = process.argv.includes('--inspect-only');
const auditStateOnly = process.argv.includes('--audit-state');

function fail(message) {
  console.error(`[migrate:hosted] FAIL: ${message}`);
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
    fail(`AUTH_MODE must be "supabase" for hosted migration (received "${config.authMode}").`);
  }
  if (!config.databaseSsl) {
    fail('DATABASE_SSL must not be disabled for hosted Supabase PostgreSQL.');
  }
  if (!/^postgres(ql)?:\/\//i.test(config.databaseUrl)) {
    fail('DATABASE_URL must be a valid postgres:// or postgresql:// connection string.');
  }

  const pool = createPgPool(config.databaseUrl, {
    ssl: config.databaseSsl,
    connectionTimeoutMillis: 15_000,
  });

  try {
    const verRes = await pool.query(
      'select current_database() as db_name, current_user as db_user, version() as pg_version',
    );
    const { db_name: dbName, db_user: dbUser, pg_version: pgVersion } = verRes.rows[0];
    const supaHost = new URL(config.supabaseUrl).hostname;
    console.log(`[migrate:hosted] Target: supabase=${supaHost}, db=${dbName}, user=${dbUser}`);
    console.log(`[migrate:hosted] PostgreSQL: ${pgVersion}`);

    const schemasRes = await pool.query(
      'select schema_name from information_schema.schemata order by schema_name',
    );
    console.log(
      `[migrate:hosted] Existing schemas: ${schemasRes.rows.map((r) => r.schema_name).join(', ')}`,
    );

    const existingTablesRes = await pool.query(
      "select table_name from information_schema.tables where table_schema = 'projexa' order by table_name",
    );
    console.log(`[migrate:hosted] Pre-migration projexa tables: ${existingTablesRes.rows.length}`);

    if (dryInspectOnly) {
      return;
    }

    if (auditStateOnly) {
      const sess = await pool.query('select code, label, state from projexa.academic_sessions order by created_at');
      const profSummary = await pool.query('select role, count(*)::int as cnt from projexa.profiles group by role order by role');
      const testProfs = await pool.query("select email, role from projexa.profiles where email like '%projexa-test.local' order by created_at");
      const teamCnt = await pool.query('select count(*)::int as cnt from projexa.teams');
      const projCnt = await pool.query('select count(*)::int as cnt from projexa.projects');
      console.log('[audit-state] SESSIONS:', JSON.stringify(sess.rows));
      console.log('[audit-state] PROFILES_BY_ROLE:', JSON.stringify(profSummary.rows));
      console.log('[audit-state] TEST_PROFILES:', testProfs.rows.length, JSON.stringify(testProfs.rows));
      console.log('[audit-state] TEAMS:', teamCnt.rows[0].cnt, 'PROJECTS:', projCnt.rows[0].cnt);
      return;
    }

    const migrationFiles = await applyMigrations(pool);
    console.log(`[migrate:hosted] Migration runner completed (${migrationFiles.length} total files in directory).`);

    const recordedRes = await pool.query(
      'select filename, applied_at from projexa.schema_migrations order by filename',
    );
    console.log(`[migrate:hosted] Recorded migrations in projexa.schema_migrations: ${recordedRes.rows.length}`);
    for (const row of recordedRes.rows) {
      console.log(`  - ${row.filename}`);
    }

    const postTablesRes = await pool.query(
      "select table_type, table_name from information_schema.tables where table_schema = 'projexa' order by table_type, table_name",
    );
    const baseTables = postTablesRes.rows.filter((r) => r.table_type === 'BASE TABLE');
    const views = postTablesRes.rows.filter((r) => r.table_type === 'VIEW');
    console.log(`[migrate:hosted] Post-migration projexa base tables: ${baseTables.length}, views: ${views.length}`);

    const present = new Set(baseTables.map((r) => r.table_name));
    const expectedModules = [
      'profiles', 'student_academics', 'mentor_profiles', 'academic_sessions',
      'teams', 'team_memberships', 'projects', 'project_versions',
      'task_proposals', 'official_tasks', 'task_versions', 'evidence_items',
      'evidence_versions', 'meetings', 'meeting_attendance', 'progress_snapshots',
      'final_submissions', 'notifications', 'audit_events', 'temporary_credentials',
    ];
    const missing = expectedModules.filter((t) => !present.has(t));
    if (missing.length > 0) {
      fail(`Missing expected module tables: ${missing.join(', ')}`);
    }

    const fnRes = await pool.query(
      "select count(*)::int as cnt from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'projexa'",
    );
    const trigRes = await pool.query(
      "select count(*)::int as cnt from information_schema.triggers where trigger_schema = 'projexa'",
    );
    const idxRes = await pool.query(
      "select count(*)::int as cnt from pg_indexes where schemaname = 'projexa'",
    );
    console.log(
      `[migrate:hosted] Schema objects: functions=${fnRes.rows[0].cnt}, triggers=${trigRes.rows[0].cnt}, indexes=${idxRes.rows[0].cnt}`,
    );

    const schemaPrivs = await pool.query(
      "select has_schema_privilege('anon', 'projexa', 'USAGE') as anon_usage, has_schema_privilege('authenticated', 'projexa', 'USAGE') as auth_usage",
    );
    const tblPrivs = await pool.query(
      "select count(*)::int as cnt from information_schema.role_table_grants where table_schema = 'projexa' and grantee in ('anon', 'authenticated', 'PUBLIC')",
    );
    const { anon_usage: anonUsage, auth_usage: authUsage } = schemaPrivs.rows[0];
    console.log(
      `[migrate:hosted] Privileges: anon_schema_usage=${anonUsage}, authenticated_schema_usage=${authUsage}, exposed_table_grants=${tblPrivs.rows[0].cnt}`,
    );
    if (anonUsage || authUsage || tblPrivs.rows[0].cnt > 0) {
      fail('Unauthorized anon/authenticated/PUBLIC privileges detected on projexa schema.');
    }

    const restRes = await fetch(`${config.supabaseUrl}/rest/v1/profiles?select=id&limit=1`, {
      headers: {
        apikey: config.publishable,
        Authorization: `Bearer ${config.publishable}`,
        'Accept-Profile': 'projexa',
      },
      signal: AbortSignal.timeout(8_000),
    });
    console.log(`[migrate:hosted] Anonymous Supabase REST probe (/rest/v1/profiles, Accept-Profile=projexa): HTTP ${restRes.status}`);
    if (restRes.status === 200) {
      fail('Confidential projexa.profiles table was readable via anonymous Supabase REST API.');
    }
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  fail(err?.message || 'Unexpected migration error.');
});
