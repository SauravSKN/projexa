import { createApp } from './app.js';
import { loadConfig } from './infrastructure/config.js';
import { applyMigrations, createPgPool } from './infrastructure/db.js';
import { createSupabaseStorage } from './infrastructure/storage.js';
import { createIdentity } from './infrastructure/supabase.js';

const config = loadConfig();
if (config.authMode !== 'supabase') {
  throw new Error('Hosted/production entrypoint requires AUTH_MODE=supabase (no local fallback).');
}
if (config.storageMode !== 'supabase') {
  throw new Error('Hosted/production entrypoint requires STORAGE_MODE=supabase (no local disk fallback).');
}
const pool = createPgPool(config.databaseUrl, { ssl: config.databaseSsl });
await applyMigrations(pool);

const identity = createIdentity(config);
const storage = createSupabaseStorage(config);
const app = createApp({ pool, identity, config, storage });

const server = app.listen(config.port, config.host, () => {
  console.log(`PROJEXA API listening at http://${config.host}:${config.port}/api/v1`);
});

async function shutdown() {
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
