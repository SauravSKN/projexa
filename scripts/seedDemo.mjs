import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureDevSeed } from '../server/src/devSeed.js';
import { runDemoSeed } from '../server/src/demoSeed.js';
import { loadConfig } from '../server/src/infrastructure/config.js';
import { applyMigrations, createPglitePool } from '../server/src/infrastructure/db.js';
import { createLocalStorage } from '../server/src/infrastructure/storage.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

async function main() {
  if (process.env.NODE_ENV === 'production') {
    console.error('Refusing to run seed:demo in production.');
    process.exit(1);
  }
  if (process.env.DATABASE_URL) {
    console.error('Refusing to run seed:demo against a hosted DATABASE_URL. Use local PGlite only.');
    process.exit(1);
  }

  const config = loadConfig();
  const dataDir = path.resolve(rootDir, config.localDataDir);
  const credentialsFile = path.resolve(rootDir, '.local-dev/dev-credentials.json');
  const storage = createLocalStorage(path.resolve(rootDir, '.local-dev/storage'));

  let pool;
  try {
    pool = await createPglitePool(dataDir);
    await applyMigrations(pool);
    await ensureDevSeed(pool, credentialsFile);
    const result = await runDemoSeed(pool, storage);
    console.log('PROJEXA demo seed completed:', JSON.stringify(result));
  } catch (err) {
    if (String(err?.message || '').toLowerCase().includes('lock')) {
      console.error('Database directory is locked. Stop the running dev server (node scripts/dev.mjs) before running npm run seed:demo.');
    } else {
      console.error('Failed to run demo seed:', err);
    }
    process.exit(1);
  } finally {
    if (pool) await pool.end().catch(() => {});
  }
}

main();
