import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../server/src/app.js';
import { ensureDevSeed } from '../server/src/devSeed.js';
import { loadConfig } from '../server/src/infrastructure/config.js';
import { applyMigrations, createPglitePool } from '../server/src/infrastructure/db.js';
import { createLocalStorage } from '../server/src/infrastructure/storage.js';
import { createLocalIdentity } from '../server/src/infrastructure/supabase.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function checkPortFree(host, port) {
  return new Promise((resolve) => {
    const tester = net.createServer();
    tester.once('error', () => resolve(false));
    tester.once('listening', () => {
      tester.close(() => resolve(true));
    });
    tester.listen(port, host);
  });
}

async function main() {
  const config = loadConfig();
  const clientPort = Number(process.env.CLIENT_PORT || 5173);

  const apiFree = await checkPortFree(config.host, config.port);
  if (!apiFree) {
    console.error(`Port ${config.host}:${config.port} is already in use. Stop the conflicting process or set PORT.`);
    process.exit(1);
  }
  const clientFree = await checkPortFree('127.0.0.1', clientPort);
  if (!clientFree) {
    console.error(`Port 127.0.0.1:${clientPort} is already in use. Stop the conflicting process or set CLIENT_PORT.`);
    process.exit(1);
  }

  const dataDir = path.resolve(rootDir, config.localDataDir);
  const credentialsFile = path.resolve(rootDir, '.local-dev/dev-credentials.json');

  const pool = await createPglitePool(dataDir);
  await applyMigrations(pool);
  const seedResult = await ensureDevSeed(pool, credentialsFile);

  const outboxFile = path.resolve(rootDir, '.local-dev/recovery-outbox.json');
  const storage = createLocalStorage(path.resolve(rootDir, '.local-dev/storage'));
  const identity = createLocalIdentity(pool, { outboxFile, webOrigin: config.webOrigin });
  const app = createApp({ pool, identity, config, storage });

  const server = await new Promise((resolve) => {
    const s = app.listen(config.port, config.host, () => resolve(s));
  });

  const viteBin = path.resolve(rootDir, 'node_modules/vite/bin/vite.js');
  const viteProc = spawn(
    process.execPath,
    [viteBin, '--port', String(clientPort), '--strictPort'],
    {
      cwd: path.resolve(rootDir, 'client'),
      stdio: 'inherit',
      env: { ...process.env, CLIENT_PORT: String(clientPort), API_PROXY_TARGET: `http://${config.host}:${config.port}` },
    },
  );

  console.log(`PROJEXA local dev running:`);
  console.log(`  Web: http://localhost:${clientPort}`);
  console.log(`  API: http://${config.host}:${config.port}/api/v1`);
  console.log(`  DB:  PGlite (${dataDir}) — ${seedResult.seeded ? `seeded ${seedResult.count} accounts` : `${seedResult.count} accounts present`}`);
  console.log(`  Dev credentials file: ${credentialsFile}`);

  let closing = false;
  async function shutdown(signal) {
    if (closing) return;
    closing = true;
    console.log(`\nShutting down (${signal})...`);
    if (!viteProc.killed) {
      viteProc.kill('SIGTERM');
    }
    await new Promise((resolve) => server.close(resolve));
    await pool.end();
    process.exit(0);
  }

  viteProc.on('exit', (code) => {
    if (!closing) {
      console.error(`Vite exited unexpectedly with code ${code ?? 'unknown'}.`);
      void shutdown('VITE_EXIT');
    }
  });

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('Failed to start PROJEXA local dev environment:', err);
  process.exit(1);
});
