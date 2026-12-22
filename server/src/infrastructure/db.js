import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const MIGRATIONS_DIR = path.resolve(__dirname, '../../../supabase/migrations');

function stripConflictingSslParams(databaseUrl) {
  try {
    const parsed = new URL(databaseUrl);
    if (parsed.searchParams.has('sslmode') || parsed.searchParams.has('sslrootcert')) {
      parsed.searchParams.delete('sslmode');
      parsed.searchParams.delete('sslrootcert');
      return parsed.toString();
    }
  } catch {
    // Non-URL connection strings are passed through untouched.
  }
  return databaseUrl;
}

export function createPgPool(databaseUrl, { ssl = false, connectionTimeoutMillis = 10_000 } = {}) {
  const effectiveUrl = ssl ? stripConflictingSslParams(databaseUrl) : databaseUrl;
  return new pg.Pool({
    connectionString: effectiveUrl,
    ...(ssl ? { ssl } : {}),
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis,
  });
}

/**
 * Creates a single-process embedded PGlite pool wrapper with serialized query/tx locking.
 * Intended strictly for local development and automated tests.
 */
export async function createPglitePool(dataDir = undefined) {
  const { PGlite } = await import('@electric-sql/pglite');
  if (dataDir) {
    await fs.mkdir(dataDir, { recursive: true });
  }
  const pgLite = dataDir ? new PGlite(dataDir) : new PGlite();
  await pgLite.waitReady;

  let chain = Promise.resolve();
  const serialize = (fn) => {
    const next = chain.then(fn, fn);
    chain = next.then(() => undefined, () => undefined);
    return next;
  };

  const clientApi = {
    async query(sql, params = []) {
      const res = await pgLite.query(sql, params);
      return { rows: res.rows ?? [], rowCount: res.affectedRows ?? res.rows?.length ?? 0 };
    },
    async exec(sql) {
      await pgLite.exec(sql);
    },
  };

  return {
    query(sql, params = []) {
      return serialize(() => clientApi.query(sql, params));
    },
    async connect() {
      let releaseLock;
      const acquired = new Promise((resolve) => {
        releaseLock = resolve;
      });
      const prev = chain;
      chain = prev.then(() => acquired, () => acquired);
      await prev;
      return {
        query: (sql, params = []) => clientApi.query(sql, params),
        exec: (sql) => clientApi.exec(sql),
        release() {
          releaseLock();
        },
      };
    },
    async end() {
      await serialize(() => pgLite.close());
    },
  };
}

export async function applyMigrations(pool, migrationsDir = MIGRATIONS_DIR) {
  const files = (await fs.readdir(migrationsDir))
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const client = await pool.connect();
  try {
    await client.query(`create schema if not exists projexa`);
    await client.query(`
      create table if not exists projexa.schema_migrations (
        filename text primary key,
        applied_at timestamptz not null default now()
      )
    `);
    const appliedRes = await client.query(`select filename from projexa.schema_migrations`);
    const applied = new Set(appliedRes.rows.map((r) => r.filename));

    for (const file of files) {
      if (applied.has(file)) continue;
      const sql = await fs.readFile(path.join(migrationsDir, file), 'utf8');
      await client.query('begin');
      try {
        if (typeof client.exec === 'function') {
          await client.exec(sql);
        } else {
          await client.query(sql);
        }
        await client.query(`insert into projexa.schema_migrations(filename) values($1)`, [file]);
        await client.query('commit');
      } catch (err) {
        await client.query('rollback');
        throw err;
      }
    }
    return files;
  } finally {
    client.release();
  }
}
