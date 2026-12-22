import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { createApp } from '../server/src/app.js';
import { loadConfig } from '../server/src/infrastructure/config.js';
import { createPgPool } from '../server/src/infrastructure/db.js';
import { createSupabaseStorage } from '../server/src/infrastructure/storage.js';
import { createIdentity } from '../server/src/infrastructure/supabase.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const envPath = path.resolve(rootDir, process.env.PROJEXA_ENV_FILE || '.env.hosted');
const checkOnly = process.argv.includes('--check-only');

function fail(message) {
  console.error(`[hosted-auth-env] FAIL: ${message}`);
  process.exit(1);
}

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
  if (!fs.existsSync(envPath)) {
    fail(`Hosted environment file not found at ${envPath}`);
  }

  const parsed = dotenv.parse(fs.readFileSync(envPath, 'utf8'));
  const hostedEnv = { ...process.env, ...parsed };

  if (hostedEnv.HOSTED_MODE !== 'true' && hostedEnv.NODE_ENV !== 'production') {
    fail('HOSTED_MODE=true (or NODE_ENV=production) is required; refusing local/PGlite fallback.');
  }

  const apiPort = Number(process.env.PORT || parsed.PORT || 5055);
  const clientPort = Number(process.env.CLIENT_PORT || 5173);
  const localWebOrigin = `http://localhost:${clientPort}`;

  const config = loadConfig({
    ...hostedEnv,
    PORT: String(apiPort),
    API_HOST: '127.0.0.1',
    WEB_ORIGIN: checkOnly ? hostedEnv.WEB_ORIGIN : localWebOrigin,
  });

  if (config.authMode !== 'supabase') {
    fail(`AUTH_MODE must be "supabase" (received "${config.authMode}").`);
  }
  if (config.storageMode !== 'supabase') {
    fail(`STORAGE_MODE must be "supabase" (received "${config.storageMode}").`);
  }
  if (!config.databaseSsl) {
    fail('DATABASE_SSL must not be disabled.');
  }

  if (!checkOnly) {
    const apiFree = await checkPortFree('127.0.0.1', apiPort);
    if (!apiFree) {
      fail(`Port 127.0.0.1:${apiPort} is already in use. Set PORT to an available port.`);
    }
    const clientFree = await checkPortFree('127.0.0.1', clientPort);
    if (!clientFree) {
      fail(`Port 127.0.0.1:${clientPort} is already in use. Set CLIENT_PORT to an available port.`);
    }
  }

  const pool = createPgPool(config.databaseUrl, {
    ssl: config.databaseSsl,
    connectionTimeoutMillis: 10_000,
  });
  const identity = createIdentity(config);
  const storage = createSupabaseStorage(config);
  const app = createApp({ pool, identity, config, storage });

  const listenPort = checkOnly ? 0 : apiPort;
  const server = await new Promise((resolve) => {
    const s = app.listen(listenPort, '127.0.0.1', () => resolve(s));
  });

  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}/api/v1`;

  if (checkOnly) {
    const shutdownCheck = async () => {
      await new Promise((resolve) => server.close(resolve));
      await pool.end();
    };
    try {
      const healthRes = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(8_000) });
      const healthJson = await healthRes.json();
      if (healthRes.status !== 200 || healthJson?.data?.database !== 'connected') {
        fail(`Health endpoint failed (HTTP ${healthRes.status}).`);
      }

      const sessionRes = await fetch(`${baseUrl}/auth/session`, { signal: AbortSignal.timeout(8_000) });
      if (sessionRes.status !== 401) {
        fail(`Expected 401 on unauthenticated /auth/session, got HTTP ${sessionRes.status}.`);
      }

      const originRes = await fetch(`${baseUrl}/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://untrusted.example.com',
        },
        body: JSON.stringify({ email: 'nobody@example.com', password: 'invalid-password-123' }),
        signal: AbortSignal.timeout(8_000),
      });
      if (originRes.status !== 403) {
        fail(`Expected 403 ORIGIN_MISMATCH on untrusted Origin, got HTTP ${originRes.status}.`);
      }

      console.log(`[hosted-auth-env] OK: Health HTTP 200 (db=${healthJson.data.database}), cookie=${config.cookieName}, storage=${storage.mode} (bucket=${storage.bucket}).`);
      console.log('[hosted-auth-env] OK: Unauthenticated /auth/session -> 401, untrusted Origin -> 403.');
    } finally {
      await shutdownCheck();
    }
    return;
  }

  const viteBin = path.resolve(rootDir, 'node_modules/vite/bin/vite.js');
  const viteProc = spawn(
    process.execPath,
    [viteBin, '--port', String(clientPort), '--strictPort'],
    {
      cwd: path.resolve(rootDir, 'client'),
      stdio: 'inherit',
      env: {
        ...process.env,
        CLIENT_PORT: String(clientPort),
        API_PROXY_TARGET: `http://127.0.0.1:${apiPort}`,
      },
    },
  );

  console.log('PROJEXA hosted local-to-cloud auth runtime running:');
  console.log(`  Web:     ${localWebOrigin}`);
  console.log(`  API:     ${baseUrl}`);
  console.log(`  Auth:    Supabase Auth (${new URL(config.supabaseUrl).hostname})`);
  console.log(`  Cookie:  ${config.cookieName} (production=${config.production})`);
  console.log(`  Storage: Supabase Storage (bucket=${storage.bucket}, private)`);

  let closing = false;
  const shutdown = async (signal) => {
    if (closing) return;
    closing = true;
    console.log(`\n[hosted-auth-env] Shutting down (${signal})...`);
    if (!viteProc.killed) {
      viteProc.kill('SIGTERM');
    }
    await new Promise((resolve) => server.close(resolve));
    await pool.end();
    process.exit(0);
  };

  viteProc.on('exit', (code) => {
    if (!closing) {
      console.error(`[hosted-auth-env] Vite exited with code ${code ?? 'unknown'}.`);
      void shutdown('VITE_EXIT');
    }
  });

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  fail(err?.message || 'Unexpected error.');
});
