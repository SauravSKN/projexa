import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { createClient } from '@supabase/supabase-js';
import { loadConfig } from '../server/src/infrastructure/config.js';
import { createPgPool } from '../server/src/infrastructure/db.js';
import { createSupabaseStorage } from '../server/src/infrastructure/storage.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const envPath = path.resolve(rootDir, process.env.PROJEXA_ENV_FILE || '.env.hosted');
const isExecute = process.argv.includes('--execute');
const isMaintenancePlan = process.argv.includes('--maintenance-plan');
const isExecuteMaintenance = process.argv.includes('--execute-maintenance');

const PROTECTED_ADMIN_EMAIL = 'admin@vpt.edu.in';
const PROTECTED_ADMIN_ID = '6757ddab-5114-4911-b5da-06a7a10786a2';

function fail(message) {
  console.error(`[cleanup:hosted-test] FAIL: ${message}`);
  process.exit(1);
}

async function listAllBucketObjects(adminClient, bucket, prefix = '') {
  const keys = [];
  const { data, error } = await adminClient.storage.from(bucket).list(prefix, { limit: 200 });
  if (error) throw new Error(`Storage list failed for "${prefix}": ${error.message}`);
  for (const item of data || []) {
    const fullPath = prefix ? `${prefix}/${item.name}` : item.name;
    if (item.id === null) {
      const nested = await listAllBucketObjects(adminClient, bucket, fullPath);
      keys.push(...nested);
    } else {
      keys.push(fullPath);
    }
  }
  return keys;
}

async function main() {
  if (!fs.existsSync(envPath)) {
    fail(`Hosted environment file not found at ${envPath}`);
  }
  const parsed = dotenv.parse(fs.readFileSync(envPath, 'utf8'));
  const hostedEnv = { ...process.env, ...parsed };
  const config = loadConfig(hostedEnv);
  if (!config.hostedMode || config.authMode !== 'supabase' || config.storageMode !== 'supabase') {
    fail('Hosted mode (HOSTED_MODE=true, AUTH_MODE=supabase, STORAGE_MODE=supabase) is required.');
  }

  const pool = createPgPool(config.databaseUrl, {
    ssl: config.databaseSsl,
    connectionTimeoutMillis: 15_000,
  });
  const storage = createSupabaseStorage(config);
  const adminClient = createClient(config.supabaseUrl, config.secret, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

  try {
    // 1. Identify confirmed temporary profiles & sessions using provenance markers
    const permRes = await pool.query(
      'select id, email, role, status from projexa.profiles where email = $1',
      [PROTECTED_ADMIN_EMAIL],
    );
    if (permRes.rows.length !== 1 || permRes.rows[0].id !== PROTECTED_ADMIN_ID) {
      fail('Protected permanent Admin account admin@vpt.edu.in not found or ID mismatch.');
    }

    const tempProfilesRes = await pool.query(
      `select id, email, full_name, role, status, created_at
       from projexa.profiles
       where id <> $1
         and email <> $2
         and (email like 'verify-%@projexa-test.local' or email like 'stor-%@projexa-test.local')
       order by created_at`,
      [PROTECTED_ADMIN_ID, PROTECTED_ADMIN_EMAIL],
    );
    const tempUserIds = tempProfilesRes.rows.map((r) => r.id);

    const tempSessionsRes = await pool.query(
      `select id, code, label, state, created_at
       from projexa.academic_sessions
       where code like 'STOR-%' and label = 'Storage Verify Session'
       order by created_at`,
    );
    const tempSessionIds = tempSessionsRes.rows.map((r) => r.id);

    const tempTeamsRes = tempSessionIds.length > 0
      ? await pool.query(
          `select id, name, session_id, state
           from projexa.teams
           where session_id = any($1::uuid[])`,
          [tempSessionIds],
        )
      : { rows: [] };
    const tempTeamIds = tempTeamsRes.rows.map((r) => r.id);

    const tempProjectsRes = tempTeamIds.length > 0
      ? await pool.query(
          `select id, title, team_id, state
           from projexa.projects
           where team_id = any($1::uuid[])`,
          [tempTeamIds],
        )
      : { rows: [] };
    const tempProjectIds = tempProjectsRes.rows.map((r) => r.id);

    // 2. Identify Supabase Auth users belonging to test accounts (excluding protected admin)
    const authRes = await adminClient.auth.admin.listUsers({ page: 1, perPage: 200 });
    const allAuthUsers = authRes.data?.users || [];
    const tempAuthUsers = allAuthUsers.filter(
      (u) =>
        u.id !== PROTECTED_ADMIN_ID &&
        u.email !== PROTECTED_ADMIN_EMAIL &&
        (tempUserIds.includes(u.id) || (u.email || '').endsWith('@projexa-test.local')),
    );

    // 3. Identify Supabase Storage objects in private bucket belonging to test profiles/projects
    const allBucketKeys = await listAllBucketObjects(adminClient, config.storageBucket);
    const tempStorageKeys = allBucketKeys.filter((k) => {
      const parts = k.split('/');
      return (
        (parts[0] === 'projects' && tempProjectIds.includes(parts[1])) ||
        (parts[0] === 'students' && tempUserIds.includes(parts[1])) ||
        (parts[0] === 'mentors' && tempUserIds.includes(parts[1])) ||
        (parts[0] === 'avatars' && tempUserIds.includes(parts[1])) ||
        parts[0] === 'evidence' ||
        parts[0] === 'meetings' ||
        parts[0] === 'final-submissions'
      );
    });

    // Check immutability counts on those temp projects
    let immutableCounts = { project_versions: 0, project_reviews: 0, task_versions: 0, task_decisions: 0, evidence_versions: 0, progress_snapshots: 0 };
    if (tempProjectIds.length > 0) {
      const [pv, pr, tv, td, ev, ps] = await Promise.all([
        pool.query('select count(*)::int as c from projexa.project_versions where project_id = any($1::uuid[])', [tempProjectIds]),
        pool.query('select count(*)::int as c from projexa.project_reviews r join projexa.project_versions v on v.id = r.version_id where v.project_id = any($1::uuid[])', [tempProjectIds]),
        pool.query('select count(*)::int as c from projexa.task_versions v join projexa.task_proposals p on p.id = v.proposal_id where p.project_id = any($1::uuid[])', [tempProjectIds]),
        pool.query('select count(*)::int as c from projexa.task_decisions d join projexa.task_versions v on v.id = d.version_id join projexa.task_proposals p on p.id = v.proposal_id where p.project_id = any($1::uuid[])', [tempProjectIds]),
        pool.query('select count(*)::int as c from projexa.evidence_versions ev join projexa.evidence_items ei on ei.id = ev.evidence_id where ei.project_id = any($1::uuid[])', [tempProjectIds]),
        pool.query('select count(*)::int as c from projexa.progress_snapshots where project_id = any($1::uuid[])', [tempProjectIds]),
      ]);
      immutableCounts = {
        project_versions: pv.rows[0].c,
        project_reviews: pr.rows[0].c,
        task_versions: tv.rows[0].c,
        task_decisions: td.rows[0].c,
        evidence_versions: ev.rows[0].c,
        progress_snapshots: ps.rows[0].c,
      };
    }

    const inventory = {
      generatedAt: new Date().toISOString(),
      mode: isExecute ? 'execute' : 'dry-run',
      protectedAdmin: { id: PROTECTED_ADMIN_ID, email: PROTECTED_ADMIN_EMAIL },
      tempProfiles: tempProfilesRes.rows,
      tempSessions: tempSessionsRes.rows,
      tempTeams: tempTeamsRes.rows,
      tempProjects: tempProjectsRes.rows,
      tempAuthUsers: tempAuthUsers.map((u) => ({ id: u.id, email: u.email })),
      tempStorageKeys,
      allBucketKeysCount: allBucketKeys.length,
      immutableCounts,
    };

    // Write gitignored recovery backup before any deletion
    const backupDir = path.resolve(rootDir, '.local-dev/backups');
    fs.mkdirSync(backupDir, { recursive: true });
    const backupFile = path.join(backupDir, `hosted-test-cleanup-${Date.now()}.json`);
    fs.writeFileSync(backupFile, JSON.stringify(inventory, null, 2), 'utf8');

    console.log(`[cleanup:hosted-test] Backup saved: ${path.relative(rootDir, backupFile)}`);
    console.log(`[cleanup:hosted-test] Inventory: profiles=${tempUserIds.length}, sessions=${tempSessionIds.length}, teams=${tempTeamIds.length}, projects=${tempProjectIds.length}, authUsers=${tempAuthUsers.length}, storageKeys=${tempStorageKeys.length}`);
    console.log(`[cleanup:hosted-test] Immutable history rows on temp projects: ${JSON.stringify(immutableCounts)}`);

    if (isMaintenancePlan) {
      const allProfs = await pool.query('select id, email, role, status, must_change_password, created_at from projexa.profiles order by created_at');
      const nonTestOther = allProfs.rows.filter((r) => !r.email.endsWith('@projexa-test.local') && r.id !== PROTECTED_ADMIN_ID);
      const otherAuth = allAuthUsers.filter((u) => u.id !== PROTECTED_ADMIN_ID);
      const extraCounts = {};
      if (tempProjectIds.length > 0) {
        const [pvf, pd, tp, sa, ae] = await Promise.all([
          pool.query('select count(*)::int as c from projexa.project_version_files where project_id = any($1::uuid[])', [tempProjectIds]),
          pool.query('select count(*)::int as c from projexa.project_documents where project_id = any($1::uuid[])', [tempProjectIds]),
          pool.query('select count(*)::int as c from projexa.task_proposals where project_id = any($1::uuid[])', [tempProjectIds]),
          pool.query('select count(*)::int as c from projexa.student_academics where profile_id = any($1::uuid[])', [tempUserIds]),
          pool.query('select count(*)::int as c from projexa.audit_events where actor_id = any($1::uuid[]) or target_id = any($1::uuid[])', [tempUserIds]),
        ]);
        extraCounts.project_version_files = pvf.rows[0].c;
        extraCounts.project_documents = pd.rows[0].c;
        extraCounts.task_proposals = tp.rows[0].c;
        extraCounts.student_academics = sa.rows[0].c;
        extraCounts.audit_events = ae.rows[0].c;
      }
      console.log('[cleanup:hosted-test] NON_TEST_OTHER_PROFILES (no PII):', JSON.stringify(nonTestOther.map((r) => ({ role: r.role, status: r.status, mustChangePassword: r.must_change_password, created_at: r.created_at, inAuth: otherAuth.some((u) => u.id === r.id) }))));
      console.log('[cleanup:hosted-test] OTHER_AUTH_USERS (no PII):', JSON.stringify(otherAuth.map((u) => ({ created_at: u.created_at, hasProfile: allProfs.rows.some((p) => p.id === u.id) }))));
      console.log('[cleanup:hosted-test] EXTRA_DEPENDENT_COUNTS:', JSON.stringify(extraCounts));
      console.log('[cleanup:hosted-test] MAINTENANCE PLAN DRY-RUN complete. No records modified.');
      return;
    }

    if (isExecuteMaintenance) {
      // Revalidate protected accounts and strict provenance scope
      const allProfsBefore = await pool.query('select id, email, role, status from projexa.profiles');
      const nonTestOther = allProfsBefore.rows.filter(
        (r) => !r.email.endsWith('@projexa-test.local') && r.id !== PROTECTED_ADMIN_ID,
      );
      if (nonTestOther.length !== 1 || nonTestOther[0].role !== 'student') {
        fail(`Protected non-test account check failed (found ${nonTestOther.length} non-test profiles).`);
      }
      const protectedNonTestId = nonTestOther[0].id;
      if (tempUserIds.includes(PROTECTED_ADMIN_ID) || tempUserIds.includes(protectedNonTestId)) {
        fail('Scope safety violation: protected account ID found in target list.');
      }
      if (tempUserIds.length !== 25 || tempSessionIds.length !== 10 || tempTeamIds.length !== 10 || tempProjectIds.length !== 10) {
        fail(`Expected dry-run scope (25 profiles, 10 sessions, 10 teams, 10 projects), got (${tempUserIds.length}, ${tempSessionIds.length}, ${tempTeamIds.length}, ${tempProjectIds.length}). Aborting.`);
      }

      const triggers = [
        ['projexa.project_versions', 'immutable_proposal'],
        ['projexa.project_version_files', 'immutable_proposal_files'],
        ['projexa.project_reviews', 'immutable_proposal_review'],
        ['projexa.task_versions', 'immutable_task_version'],
        ['projexa.task_decisions', 'immutable_task_review'],
        ['projexa.progress_snapshots', 'progress_snapshots_immutable'],
      ];

      const client = await pool.connect();
      const deletedCounts = {};
      try {
        await client.query('begin');

        for (const [tbl, trg] of triggers) {
          await client.query(`alter table ${tbl} disable trigger ${trg}`);
        }

        const del = async (name, sql, param) => {
          const r = await client.query(sql, [param]);
          deletedCounts[name] = r.rowCount || 0;
        };

        await del('project_reviews', 'delete from projexa.project_reviews r using projexa.project_versions v where r.version_id = v.id and v.project_id = any($1::uuid[])', tempProjectIds);
        await del('project_version_files', 'delete from projexa.project_version_files where project_id = any($1::uuid[])', tempProjectIds);
        await client.query("update projexa.projects set state = 'draft', pending_version_id = null, approved_version_id = null where id = any($1::uuid[])", [tempProjectIds]);
        await del('project_versions', 'delete from projexa.project_versions where project_id = any($1::uuid[])', tempProjectIds);
        await del('project_documents', 'delete from projexa.project_documents where project_id = any($1::uuid[])', tempProjectIds);

        await del('task_decisions', 'delete from projexa.task_decisions d using projexa.task_versions v, projexa.task_proposals p where d.version_id = v.id and v.proposal_id = p.id and p.project_id = any($1::uuid[])', tempProjectIds);
        await del('task_versions', 'delete from projexa.task_versions v using projexa.task_proposals p where v.proposal_id = p.id and p.project_id = any($1::uuid[])', tempProjectIds);
        await del('task_proposals', 'delete from projexa.task_proposals where project_id = any($1::uuid[])', tempProjectIds);

        await del('progress_snapshots', 'delete from projexa.progress_snapshots where project_id = any($1::uuid[])', tempProjectIds);
        await del('projects', 'delete from projexa.projects where id = any($1::uuid[])', tempProjectIds);
        await del('teams', 'delete from projexa.teams where id = any($1::uuid[])', tempTeamIds);
        await del('profiles', 'delete from projexa.profiles where id = any($1::uuid[])', tempUserIds);
        await del('academic_sessions', 'delete from projexa.academic_sessions where id = any($1::uuid[])', tempSessionIds);

        for (const [tbl, trg] of triggers) {
          await client.query(`alter table ${tbl} enable trigger ${trg}`);
        }

        const trgRes = await client.query(
          `select c.relname as table_name, t.tgname as trigger_name, t.tgenabled
           from pg_trigger t
           join pg_class c on c.oid = t.tgrelid
           join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'projexa'
             and t.tgname = any($1::text[])
           order by c.relname, t.tgname`,
          [triggers.map(([, trg]) => trg)],
        );
        if (trgRes.rows.length !== triggers.length || trgRes.rows.some((r) => r.tgenabled !== 'O')) {
          throw new Error(`Trigger restoration verification failed: ${JSON.stringify(trgRes.rows)}`);
        }

        const remainingProfs = await client.query('select id, email, role, status from projexa.profiles order by created_at');
        if (remainingProfs.rows.length !== 2) {
          throw new Error(`Expected exactly 2 remaining profiles (Admin + non-test student), got ${remainingProfs.rows.length}`);
        }

        await client.query('commit');
        console.log('[cleanup:hosted-test] MAINTENANCE COMMITTED:', JSON.stringify(deletedCounts));
        console.log('[cleanup:hosted-test] TRIGGERS RESTORED:', JSON.stringify(trgRes.rows));
      } catch (err) {
        await client.query('rollback').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
      return;
    }

    if (!isExecute) {
      console.log('[cleanup:hosted-test] DRY-RUN complete. No records or objects were modified.');
      return;
    }

    // 4. Execute safe cleanup respecting FK constraints and immutability triggers
    const results = {
      deletedStorageKeys: [],
      failedStorageKeys: [],
      deletedAuthUsers: [],
      failedAuthUsers: [],
      deletedDbSteps: [],
      blockedByImmutability: [],
    };

    // 4a. Remove temporary storage objects
    for (const key of tempStorageKeys) {
      try {
        await storage.remove(key);
        results.deletedStorageKeys.push(key);
      } catch (err) {
        results.failedStorageKeys.push({ key, error: err?.message || String(err) });
      }
    }

    // 4b. Remove temporary Supabase Auth users
    for (const u of tempAuthUsers) {
      try {
        const { error } = await adminClient.auth.admin.deleteUser(u.id);
        if (error) throw new Error(error.message);
        results.deletedAuthUsers.push(u.email);
      } catch (err) {
        results.failedAuthUsers.push({ id: u.id, email: u.email, error: err?.message || String(err) });
      }
    }

    // 4c. Transactional/stepwise DB cleanup (never disables triggers or constraints)
    const runDeleteStep = async (label, sql, params) => {
      try {
        const r = await pool.query(sql, params);
        results.deletedDbSteps.push({ label, rowCount: r.rowCount });
      } catch (err) {
        results.blockedByImmutability.push({ label, code: err?.code, message: err?.message });
      }
    };

    if (tempUserIds.length > 0) {
      await runDeleteStep('temporary_credentials', 'delete from projexa.temporary_credentials where profile_id = any($1::uuid[])', [tempUserIds]);
      await runDeleteStep('notifications', 'delete from projexa.notifications where recipient_id = any($1::uuid[])', [tempUserIds]);
      await runDeleteStep('audit_events', 'delete from projexa.audit_events where actor_id = any($1::uuid[]) or target_id = any($1::uuid[])', [tempUserIds]);
      await runDeleteStep('student_profiles', 'delete from projexa.student_profiles where student_id = any($1::uuid[])', [tempUserIds]);
    }
    if (tempProjectIds.length > 0) {
      await runDeleteStep('project_draft_files', 'delete from projexa.project_draft_files where project_id = any($1::uuid[])', [tempProjectIds]);
      await runDeleteStep('project_documents', 'delete from projexa.project_documents where project_id = any($1::uuid[])', [tempProjectIds]);
      await runDeleteStep('evidence_files', 'delete from projexa.evidence_files ef using projexa.evidence_items ei where ef.evidence_id = ei.id and ei.project_id = any($1::uuid[])', [tempProjectIds]);
      await runDeleteStep('evidence_items', 'delete from projexa.evidence_items where project_id = any($1::uuid[])', [tempProjectIds]);
      await runDeleteStep('official_tasks', 'delete from projexa.official_tasks where project_id = any($1::uuid[])', [tempProjectIds]);
      await runDeleteStep('project_drafts', 'delete from projexa.project_drafts where project_id = any($1::uuid[])', [tempProjectIds]);
    }

    const deletePerId = async (label, sql, ids) => {
      let deleted = 0;
      let blocked = 0;
      let lastBlockedReason = null;
      for (const id of ids) {
        try {
          const r = await pool.query(sql, [id]);
          deleted += r.rowCount || 0;
        } catch (err) {
          blocked += 1;
          lastBlockedReason = { code: err?.code, message: err?.message };
        }
      }
      results.deletedDbSteps.push({ label, rowCount: deleted });
      if (blocked > 0) {
        results.blockedByImmutability.push({ label, blockedCount: blocked, ...lastBlockedReason });
      }
    };

    if (tempProjectIds.length > 0) {
      await deletePerId('task_proposals', 'delete from projexa.task_proposals where project_id = $1', tempProjectIds);
      await deletePerId('projects', 'delete from projexa.projects where id = $1', tempProjectIds);
    }
    if (tempTeamIds.length > 0) {
      await runDeleteStep('workflow_events', 'delete from projexa.workflow_events where team_id = any($1::uuid[])', [tempTeamIds]);
      await runDeleteStep('team_memberships', 'delete from projexa.team_memberships where team_id = any($1::uuid[])', [tempTeamIds]);
      await deletePerId('teams', 'delete from projexa.teams where id = $1', tempTeamIds);
    }
    if (tempUserIds.length > 0) {
      await deletePerId('student_academics', 'delete from projexa.student_academics where profile_id = $1', tempUserIds);
      await deletePerId('profiles', 'delete from projexa.profiles where id = $1', tempUserIds);
    }
    if (tempSessionIds.length > 0) {
      await deletePerId('academic_sessions', 'delete from projexa.academic_sessions where id = $1', tempSessionIds);
    }

    console.log('[cleanup:hosted-test] EXECUTE RESULTS:', JSON.stringify(results, null, 2));
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  fail(err?.message || 'Unexpected cleanup error.');
});
