import { createApp } from './app.js';
import { loadConfig } from './infrastructure/config.js';
import { applyMigrations, createPgPool } from './infrastructure/db.js';
import { createIdentity } from './infrastructure/supabase.js';

const config = loadConfig();
const pool = createPgPool(config.databaseUrl);
await applyMigrations(pool);

const identity = createIdentity(config);
const app = createApp({ pool, identity, config });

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
