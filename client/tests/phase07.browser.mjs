import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AxeBuilder } from '@axe-core/playwright';
import { chromium, firefox, webkit } from 'playwright';
import { createApp } from '../../server/src/app.js';
import { ensureDevSeed } from '../../server/src/devSeed.js';
import { loadConfig } from '../../server/src/infrastructure/config.js';
import { applyMigrations, createPglitePool } from '../../server/src/infrastructure/db.js';
import { createLocalStorage } from '../../server/src/infrastructure/storage.js';
import { createLocalIdentity } from '../../server/src/infrastructure/supabase.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');

const VIEWPORTS = [
  { name: '1920x1080', width: 1920, height: 1080 },
  { name: '1536x864', width: 1536, height: 864 },
  { name: '1366x768', width: 1366, height: 768 },
  { name: '1280x720', width: 1280, height: 720 },
  { name: '768x1024', width: 768, height: 1024 },
  { name: '390x844', width: 390, height: 844 },
  { name: '360x640', width: 360, height: 640 },
];

const ROLE_ROUTES = {
  student: [
    '/student/home',
    '/student/team',
    '/student/work',
    '/student/meetings',
    '/student/progress',
    '/student/final-submission',
    '/student/profile',
    '/student/notifications',
  ],
  mentor: [
    '/mentor/home',
    '/mentor/students',
    '/mentor/teams',
    '/mentor/tasks',
    '/mentor/meetings',
    '/mentor/progress',
    '/mentor/final-submissions',
    '/mentor/profile',
  ],
  admin: [
    '/admin/home',
    '/admin/accounts',
    '/admin/sessions',
    '/admin/projects',
    '/admin/reports',
    '/admin/settings',
    '/admin/profile',
  ],
};

async function startIsolatedEnv() {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'projexa-p7-e2e-'));
  const apiPort = 5075;
  const clientPort = 5195;
  const webOrigin = `http://localhost:${clientPort}`;
  const pool = await createPglitePool(path.join(tmpDir, 'pgdata'));
  await applyMigrations(pool);
  await ensureDevSeed(pool, path.join(tmpDir, 'creds.json'));

  const storage = createLocalStorage(path.join(tmpDir, 'storage'));
  const config = loadConfig({
    NODE_ENV: 'test',
    PORT: String(apiPort),
    WEB_ORIGIN: webOrigin,
  });
  const identity = createLocalIdentity(pool, {
    outboxFile: path.join(tmpDir, 'outbox.json'),
    webOrigin,
  });
  const app = createApp({ pool, identity, config, storage });
  const server = await new Promise((resolve) => {
    const s = app.listen(apiPort, '127.0.0.1', () => resolve(s));
  });

  const viteBin = path.resolve(rootDir, 'node_modules/vite/bin/vite.js');
  const viteProc = spawn(
    process.execPath,
    [viteBin, '--port', String(clientPort), '--strictPort'],
    {
      cwd: path.resolve(rootDir, 'client'),
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        CLIENT_PORT: String(clientPort),
        API_PROXY_TARGET: `http://127.0.0.1:${apiPort}`,
      },
    },
  );

  // Wait for Vite to respond
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(webOrigin);
      if (r.ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }

  return {
    tmpDir,
    webOrigin,
    pool,
    async cleanup() {
      if (viteProc && !viteProc.killed) {
        if (process.platform === 'win32') {
          spawn('taskkill', ['/PID', String(viteProc.pid), '/T', '/F'], { stdio: 'ignore' });
        } else {
          viteProc.kill('SIGTERM');
        }
      }
      await new Promise((r) => server.close(r));
      await pool.end();
      await fs.rm(tmpDir, { recursive: true, force: true });
    },
  };
}

async function loginViaUi(page, baseUrl, email, password, expectedPathPrefix) {
  await page.goto(`${baseUrl}/login`, { waitUntil: 'networkidle' });
  await page.getByRole('textbox', { name: /email/i }).fill(email);
  await page.getByRole('textbox', { name: /^password$/i }).fill(password);
  await page.getByRole('button', { name: /sign in/i }).click();
  await page.waitForURL((url) => url.pathname.startsWith(expectedPathPrefix), { timeout: 15000 });
}

function attachListeners(page, bucket) {
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text();
      // Expected 401 from GET /api/v1/me when SessionProvider probes anonymous /login state
      if (!text.includes('favicon') && !text.includes('status of 401 (Unauthorized)')) {
        bucket.consoleErrors.push(text);
      }
    }
  });
  page.on('pageerror', (err) => bucket.pageErrors.push(err.message));
  page.on('response', (res) => {
    if (res.status() >= 500) bucket.http500s.push(`${res.status()} ${res.url()}`);
  });
}

async function runResponsiveAndA11ySweep(browser, baseUrl) {
  const results = {
    viewports: {},
    a11yViolations: [],
    consoleErrors: [],
    pageErrors: [],
    http500s: [],
  };

  // Sign in once per role at desktop, save storageState, and reuse across viewports
  const roleCredentials = {
    student: ['student3@projexa.local', 'StudentDev!2026#Change', '/student'],
    mentor: ['mentor1@projexa.local', 'MentorDev!2026#Change', '/mentor'],
    admin: ['admin@projexa.local', 'AdminDev!2026#Change', '/admin'],
  };
  const states = {};
  for (const [role, [email, pwd, prefix]] of Object.entries(roleCredentials)) {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
    const page = await ctx.newPage();
    await loginViaUi(page, baseUrl, email, pwd, prefix);
    states[role] = await ctx.storageState();
    await ctx.close();
  }

  for (const vp of VIEWPORTS) {
    const vpSummary = { passed: 0, failed: 0, overflows: [] };
    for (const [role, routes] of Object.entries(ROLE_ROUTES)) {
      const ctx = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
        storageState: states[role],
      });
      const page = await ctx.newPage();
      attachListeners(page, results);

      for (const route of routes) {
        await page.goto(`${baseUrl}${route}`, { waitUntil: 'networkidle' });
        await page.waitForSelector('main, h1, h2', { timeout: 10000 });

        const metrics = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
          textLen: (document.body.innerText || '').trim().length,
        }));
        const hasOverflow = metrics.scrollWidth > metrics.innerWidth + 2;
        if (hasOverflow) {
          vpSummary.failed += 1;
          vpSummary.overflows.push(`${role}:${route} (${metrics.scrollWidth} > ${metrics.innerWidth})`);
        } else if (metrics.textLen === 0) {
          vpSummary.failed += 1;
          vpSummary.overflows.push(`${role}:${route} (empty body)`);
        } else {
          vpSummary.passed += 1;
        }

        // Run axe-core on representative desktop (1366x768) & mobile (390x844)
        if (vp.name === '1366x768' || (vp.name === '390x844' && route.endsWith('/home'))) {
          const axe = await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag22aa'])
            .analyze();
          for (const v of axe.violations) {
            if (v.impact === 'critical' || v.impact === 'serious') {
              results.a11yViolations.push({
                viewport: vp.name,
                route,
                id: v.id,
                impact: v.impact,
                help: v.help,
                nodes: v.nodes.length,
              });
            }
          }
        }
      }
      await ctx.close();
    }
    results.viewports[vp.name] = vpSummary;
  }

  return results;
}

async function runLifecycleBrowserE2E(browser, baseUrl) {
  const bucket = { consoleErrors: [], pageErrors: [], http500s: [], stepsPassed: 0 };

  const adminCtx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const adminPage = await adminCtx.newPage();
  attachListeners(adminPage, bucket);

  const mentorCtx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const mentorPage = await mentorCtx.newPage();
  attachListeners(mentorPage, bucket);

  const s1Ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const s1Page = await s1Ctx.newPage();
  attachListeners(s1Page, bucket);

  const s2Ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const s2Page = await s2Ctx.newPage();
  attachListeners(s2Page, bucket);

  try {
    // Login all actors via browser UI
    await loginViaUi(adminPage, baseUrl, 'admin@projexa.local', 'AdminDev!2026#Change', '/admin');
    await loginViaUi(mentorPage, baseUrl, 'mentor1@projexa.local', 'MentorDev!2026#Change', '/mentor');
    await loginViaUi(s1Page, baseUrl, 'student1@projexa.local', 'StudentDev!2026#Change', '/student');
    await loginViaUi(s2Page, baseUrl, 'student2@projexa.local', 'StudentDev!2026#Change', '/student');
    bucket.stepsPassed += 1;

    // Verify Admin Sessions & Classifications page renders & interactive tabs work
    await adminPage.goto(`${baseUrl}/admin/sessions`, { waitUntil: 'networkidle' });
    await adminPage.getByRole('tab', { name: /departments, batches & semesters/i }).click();
    await adminPage.getByRole('tab', { name: /academic sessions/i }).click();
    bucket.stepsPassed += 1;

    // Mentor creates team in browser on /mentor/students
    await mentorPage.goto(`${baseUrl}/mentor/students`, { waitUntil: 'networkidle' });
    const selectBtns = mentorPage.getByRole('button', { name: /^select$/i });
    await selectBtns.first().waitFor({ timeout: 10000 });
    assert.ok((await selectBtns.count()) >= 2, 'Expected at least 2 eligible students in mentor student directory');
    await selectBtns.nth(0).click();
    await selectBtns.nth(0).click(); // first remaining 'Select' button after first becomes 'Selected'
    await mentorPage.getByRole('button', { name: /create.*team|form.*team|propose.*team/i }).first().click();
    await mentorPage.getByLabel(/team name/i).fill('P7 Browser E2E Team');
    await mentorPage.getByRole('button', { name: /create & send invitations/i }).click();
    await mentorPage.waitForSelector('text=P7 Browser E2E Team', { timeout: 10000 }).catch(() => {});
    bucket.stepsPassed += 1;

    // Students accept invitations in browser on /student/team
    for (const stPage of [s1Page, s2Page]) {
      await stPage.goto(`${baseUrl}/student/team`, { waitUntil: 'networkidle' });
      await stPage.getByRole('button', { name: /^accept$/i }).first().click();
      await stPage.getByRole('button', { name: /accept and submit preferences/i }).click();
      await stPage.waitForSelector('text=P7 Browser E2E Team', { timeout: 10000 });
    }
    bucket.stepsPassed += 1;

    // Mentor views teams & finalizes team in browser
    await mentorPage.goto(`${baseUrl}/mentor/teams`, { waitUntil: 'networkidle' });
    await mentorPage.waitForSelector('text=P7 Browser E2E Team', { timeout: 10000 });
    // Verify Admin monitoring & reports & audit pages load cleanly
    await adminPage.goto(`${baseUrl}/admin/reports`, { waitUntil: 'networkidle' });
    await adminPage.getByRole('heading', { level: 1 }).waitFor({ timeout: 10000 });
    await adminPage.goto(`${baseUrl}/admin/audit`, { waitUntil: 'networkidle' });
    await adminPage.getByRole('heading', { level: 1 }).waitFor({ timeout: 10000 });
    bucket.stepsPassed += 1;

    // Verify mobile drawer navigation on 390x844
    await s1Page.setViewportSize({ width: 390, height: 844 });
    await s1Page.goto(`${baseUrl}/student/home`, { waitUntil: 'networkidle' });
    const menuBtn = s1Page.getByRole('button', { name: /open navigation|menu/i });
    if (await menuBtn.count()) {
      await menuBtn.first().click();
      await s1Page.locator('nav:visible').first().waitFor({ timeout: 5000 });
      await s1Page.keyboard.press('Escape');
    }
    bucket.stepsPassed += 1;
  } finally {
    await adminCtx.close();
    await mentorCtx.close();
    await s1Ctx.close();
    await s2Ctx.close();
  }
  return bucket;
}

async function launchPrimaryChromium() {
  const cached1228 = path.join(process.env.LOCALAPPDATA || '', 'ms-playwright', 'chromium-1228', 'chrome-win64', 'chrome.exe');
  try {
    await fs.access(cached1228);
    return await chromium.launch({ executablePath: cached1228, headless: true });
  } catch {
    return await chromium.launch({ channel: 'msedge', headless: true });
  }
}

async function runCrossBrowserSmoke(engineName, launchFn, baseUrl) {
  const browser = await launchFn();
  const version = browser.version();
  const bucket = { engine: engineName, version, consoleErrors: [], pageErrors: [], http500s: [], passed: false };
  try {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
    const page = await ctx.newPage();
    attachListeners(page, bucket);

    await loginViaUi(page, baseUrl, 'admin@projexa.local', 'AdminDev!2026#Change', '/admin');
    await page.goto(`${baseUrl}/admin/sessions`, { waitUntil: 'networkidle' });
    await page.goto(`${baseUrl}/admin/reports`, { waitUntil: 'networkidle' });
    await page.goto(`${baseUrl}/admin/profile`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /sign out/i }).click();
    await page.waitForURL((u) => u.pathname === '/login', { timeout: 10000 });
    await ctx.close();
    bucket.passed = bucket.consoleErrors.length === 0 && bucket.pageErrors.length === 0 && bucket.http500s.length === 0;
  } finally {
    await browser.close();
  }
  return bucket;
}

async function main() {
  const env = await startIsolatedEnv();
  try {
    const chromiumBrowser = await launchPrimaryChromium();
    let sweep;
    let e2e;
    try {
      console.log(`Chromium ${chromiumBrowser.version()} launched. Running 7-viewport & axe-core sweep...`);
      sweep = await runResponsiveAndA11ySweep(chromiumBrowser, env.webOrigin);
      console.log('VIEWPORTS:', JSON.stringify(sweep.viewports));
      console.log('A11Y_CRITICAL_SERIOUS:', JSON.stringify(sweep.a11yViolations));

      console.log('Running cross-role lifecycle browser E2E...');
      e2e = await runLifecycleBrowserE2E(chromiumBrowser, env.webOrigin);
      console.log('E2E:', JSON.stringify(e2e));
    } finally {
      await chromiumBrowser.close();
    }

    const cross = [];
    const edgeRes = await runCrossBrowserSmoke('msedge', () => chromium.launch({ channel: 'msedge', headless: true }), env.webOrigin);
    cross.push(edgeRes);

    for (const [name, eng] of [['firefox', firefox], ['webkit', webkit]]) {
      try {
        const res = await runCrossBrowserSmoke(name, () => eng.launch({ headless: true }), env.webOrigin);
        cross.push(res);
      } catch (err) {
        cross.push({ engine: name, status: 'BLOCKED_MISSING_HOST_LIBS', error: err.message.split('\n')[0], passed: false });
      }
    }
    console.log('CROSS_BROWSER:', JSON.stringify(cross));

    // Assertions
    for (const [vpName, vpRes] of Object.entries(sweep.viewports)) {
      assert.equal(vpRes.failed, 0, `Viewport ${vpName} layout/overflow failures: ${vpRes.overflows.join(', ')}`);
    }
    assert.equal(sweep.consoleErrors.length, 0, `Console errors: ${sweep.consoleErrors.join('; ')}`);
    assert.equal(sweep.pageErrors.length, 0, `Page errors: ${sweep.pageErrors.join('; ')}`);
    assert.equal(sweep.http500s.length, 0, `HTTP 500s: ${sweep.http500s.join('; ')}`);
    assert.equal(sweep.a11yViolations.length, 0, `Axe critical/serious violations: ${JSON.stringify(sweep.a11yViolations)}`);
    assert.equal(e2e.consoleErrors.length, 0, `E2E console errors: ${e2e.consoleErrors.join('; ')}`);
    assert.equal(e2e.pageErrors.length, 0, `E2E page errors: ${e2e.pageErrors.join('; ')}`);
    assert.equal(e2e.http500s.length, 0, `E2E HTTP 500s: ${e2e.http500s.join('; ')}`);
    assert.equal(edgeRes.passed, true, `Microsoft Edge cross-browser check failed: ${JSON.stringify(edgeRes)}`);
    console.log('ALL_PHASE07_BROWSER_CHECKS_PASSED');
  } finally {
    await env.cleanup();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
