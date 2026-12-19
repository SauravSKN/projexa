# PROJEXA

Faculty-supervised academic project management and provisional progress-evaluation platform.

## Runtime Requirements

- **Node.js:** `>= 24.0.0` (LTS)
- **npm:** `>= 10.0.0`
- **Database:** PostgreSQL 15+ / Supabase (production); embedded single-instance PGlite (local development and tests)

## Quick Start (Local Development)

```powershell
npm install
Copy-Item .env.example .env
npm run dev
```

`npm run dev` runs [scripts/dev.mjs](scripts/dev.mjs), which:
1. Checks that ports `5000` (API) and `5173` (Web) are free.
2. Initializes a single PGlite database in `.local-dev/pgdata` (git-ignored) and runs SQL migrations.
3. Seeds deterministic development accounts (1 Admin, 2 Mentors, 4 Students) and writes credentials to `.local-dev/dev-credentials.json` (and local password-recovery links to `.local-dev/recovery-outbox.json`).
4. Starts the Express API at `http://127.0.0.1:5000/api/v1` and Vite SPA at `http://localhost:5173`.

If port `5000` is already occupied on your machine, start on alternate ports (verified):

```powershell
$env:PORT='5050'; $env:CLIENT_PORT='5175'; $env:WEB_ORIGIN='http://localhost:5175'; node scripts/dev.mjs
```

## Local Demo Access

On first startup, `scripts/dev.mjs` seeds deterministic development-only accounts (Admin, Mentors, and Students) into `.local-dev/pgdata` and writes their login details to the git-ignored file `.local-dev/dev-credentials.json`.

- **Test first-login password change:** Sign in as Admin and create a new Student or Mentor account at `/admin/accounts` to generate a one-time 24-hour temporary password.
- **Test password reset (no hosted SMTP):** Submit an email on `/forgot-password` and open the generated reset URL from `.local-dev/recovery-outbox.json`.

## Verification Commands

```powershell
npm run lint
npm run typecheck
npm test
npm run build
```

## Role Model

PROJEXA supports **exactly three roles**:
- `student`
- `mentor`
- `admin` (sole authority for account provisioning and institutional administration)

There is no public registration and no AI functionality. Student meeting requests are reason-only, student task proposals use three basic inputs with mentor-assigned points (no active task deadlines), standalone Milestones are retired from active use while historical records remain preserved, and Final Project Submission supports any-member submission with mentor review and non-locking post-approval versioning.
