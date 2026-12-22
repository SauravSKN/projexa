# PROJEXA

Faculty-supervised academic project management and provisional progress-evaluation platform.

## 1. Purpose & Role Model

PROJEXA manages the full lifecycle of faculty-supervised academic projects: institutional account provisioning, academic sessions, consent-based team formation, project proposals, student-proposed tasks and Kanban execution, evidence verification, meetings and attendance, provisional progress tracking, final project submission, and audit/report governance.

PROJEXA supports **exactly three roles**:

| Role | Identifier | Core Responsibilities |
| :--- | :--- | :--- |
| **Student** | `student` | Maintain profile, respond to mentor team invitations, draft/submit project proposals, propose tasks, work in My To-Do/Kanban, upload evidence, request meetings, track provisional progress, submit final deliverables. |
| **Mentor** | `mentor` | Browse Student Directory, form/finalize teams, appoint leaders/responsibilities, review proposals/modifications, approve tasks & assign points, verify evidence, certify task completion, schedule meetings & mark Present/Absent attendance, review final submissions, export assigned-team reports. |
| **Admin** | `admin` | Provision/manage Student and Mentor accounts (including bulk CSV), configure academic sessions & Department/Batch/Semester classifications, initiate consent-based team formation, assign/reassign mentors, monitor institutional dashboards, export institutional reports & audit logs, archive completed sessions. |

There is no public registration, no HOD role, no AI functionality, and no automated academic grading.

## 2. Main Implemented Features

- **Authentication & Account Lifecycle:** Server-verified sessions with HttpOnly cookies (`__Host-projexa_session` in production), 24-hour temporary passwords requiring first-login password change, single-use password recovery, Admin-only provisioning, bulk Student/Mentor CSV import, activation/deactivation, and session revocation.
- **Academic Sessions & Classifications:** Multiple concurrent active sessions, Department/Batch/Semester configuration with active-reference protection, student eligibility previews, conflict detection, closure readiness blockers, and atomic read-only session archival.
- **Consent-Based Team Formation:** Mentor-led and Admin-assisted team creation, student invitation consent with leadership/responsibility preferences, 2–4 member capacity, membership history, and atomic mentor reassignment.
- **Project Proposals & Final Submission:** Shared drafts, deterministic title similarity warnings, private proposal attachments, immutable submitted/approved versions, and non-locking final submissions with 3 default + mentor-defined requirements.
- **Tasks, Evidence & Meetings:** 3-field student task proposals, mentor-controlled points & 4-action review, derived My To-Do + Team Kanban, Option C evidence verification & completion selection, reason-only student meeting requests, mentor scheduling (online external HTTPS links / offline venues), and Present/Absent attendance.
- **Provisional 40/40/20 Progress & Reports:** Automatic `progress-v1` calculation (40% certified tasks, 40% verified evidence, 20% finalized attendance; `N/A` without weight redistribution), event-driven `progress_snapshots`, and on-demand PDF (`pdfkit`) & Excel (`exceljs`) reports with formula-injection protection.

## 3. Technology Stack & Architecture

| Layer | Technology |
| :--- | :--- |
| **Frontend** | React 18, TypeScript, Vite 6, React Router 7, Tailwind CSS 3, CVA, Lucide icons (`Warm Studio` design system) |
| **Backend API** | Node.js 24+, Express 4 (`/api/v1`), Helmet, `express-rate-limit` |
| **Database** | PostgreSQL 15+ / Supabase (`pg`) with additive SQL migrations (`0001`–`0019`); embedded PGlite for zero-Docker local dev & tests |
| **Auth & Storage** | Supabase Auth + private Supabase Storage (`projexa-files`) in hosted/production; local scrypt + local private disk storage in non-production dev/tests |
| **Shared** | `packages/contracts` (TypeScript domain/API contracts), `packages/api-client` |

## 4. Repository Structure

```text
projexa/
  client/                 React + Vite SPA, Warm Studio UI, Playwright verification (client/tests/)
  server/                 Express API, modular domain services (server/src/modules/), automated tests (server/tests/)
  packages/               Shared TypeScript contracts and transport helpers
  supabase/migrations/    Additive SQL migrations (0001_foundation.sql .. 0019_temp_credentials.sql)
  scripts/                Local dev runner (dev.mjs) and development-only demo seeder (seedDemo.mjs)
  docs/                   Architecture, feature inventory, roadmap, testing guide, and Phase 07 test report
```

## 5. Installation & Environment Configuration

Requirements: **Node.js `>= 24.0.0`** and **npm `>= 10.0.0`**.

```powershell
npm install
Copy-Item .env.example .env
```

Environment variables (`.env` is git-ignored; see [.env.example](.env.example)):

- **Local development (default):** Runs without Docker using PGlite (`LOCAL_DATA_DIR=.local-dev/pgdata`), `PORT=5000`, `CLIENT_PORT=5173`, `WEB_ORIGIN=http://localhost:5173`.
- **Production / Hosted Supabase:** Requires `NODE_ENV=production`, `HOSTED_MODE=true`, `AUTH_MODE=supabase`, `STORAGE_MODE=supabase`, `DATABASE_URL`, `DATABASE_SSL=require`, `DATABASE_SSL_REJECT_UNAUTHORIZED=true`, `DATABASE_SSL_CA_PATH` (or `DATABASE_SSL_CA`), `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `SUPABASE_STORAGE_BUCKET=projexa-files`, `TEMP_CREDENTIAL_ENCRYPTION_KEY` (32-byte hex/base64 key for AES-256-GCM temporary credential storage), `WEB_ORIGIN`, and `TRUST_PROXY=1`.

Hosted Supabase helper scripts (read `.env.hosted`, git-ignored):

```powershell
npm run verify:hosted
npm run migrate:hosted
npm run setup:hosted-storage
npm run bootstrap:hosted-admin
npm run dev:hosted
```

## 6. Database Migrations & Local Development Startup

Migrations in `supabase/migrations/` (`0001`–`0019`) run automatically on local startup via `scripts/dev.mjs`, or against hosted PostgreSQL via `npm run migrate:hosted`.

Start the local development stack:

```powershell
npm run dev
```

Or on alternate ports:

```powershell
$env:PORT='5055'; $env:CLIENT_PORT='5177'; $env:WEB_ORIGIN='http://localhost:5177'; node scripts/dev.mjs
```

- **Local Web:** `http://localhost:5173` (or `5177` above)
- **Local API:** `http://127.0.0.1:5000/api/v1` (health check: `GET /api/v1/health`)
- **Development-only demo data:** On first local startup, `scripts/dev.mjs` seeds local accounts into `.local-dev/pgdata` and writes `.local-dev/dev-credentials.json` (git-ignored). Optional rich demo data: `npm run seed:demo` (refuses to run when `NODE_ENV=production` or `DATABASE_URL` is set). See [docs/DEMO_TESTING_GUIDE.md](docs/DEMO_TESTING_GUIDE.md).

## 7. Testing & Production Build Commands

```powershell
npm run lint
npm run typecheck
npm test
npm run build
```

Browser verification suite (requires Playwright browser binaries):

```powershell
node client/tests/phase07.browser.mjs
```

## 8. Current Verification Results & Known Limitations

See [docs/PHASE_07_TEST_REPORT.md](docs/PHASE_07_TEST_REPORT.md) for full details:

- **Backend Automated Suite (`npm test`):** `63 passed, 0 failed, 0 skipped` (PGlite + Supertest).
- **Responsive Matrix (`phase07.browser.mjs`):** `161/161` checks passed across all 7 viewports (`1920×1080`, `1536×864`, `1366×768`, `1280×720`, `768×1024`, `390×844`, `360×640`) on 23 primary routes with `0` horizontal overflows.
- **Accessibility & Cross-Browser:** `@axe-core/playwright` WCAG 2.2 AA check reported `0` critical/serious violations; Chromium `149.0.7827.55` (6-step E2E) and Microsoft Edge `159.0.4402.55` passed. Firefox (`162.0.1`) and WebKit (`27.2`) were blocked on the test Windows host due to missing OS DLLs (`mozglue.dll`, `icuuc77.dll`).
- **Known Limitations & Hosted Deployment Requirements:** Hosted Supabase Auth, PostgreSQL RLS, private Storage signed URLs, and SMTP email delivery have **not** yet been verified against a live hosted Supabase project; all automated verification ran against local PGlite and local scrypt/disk-storage adapters. Production deployment requires provisioning a Supabase project, applying migrations `0001`–`0018`, configuring private Storage buckets and SMTP, and setting all production environment variables over HTTPS.
