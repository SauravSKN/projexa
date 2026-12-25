# AGENTS.md — PROJEXA Repository Instructions

## 1. Product & Scope Rules

- PROJEXA is a faculty-supervised academic project management and provisional progress-evaluation platform.
- **No AI features:** Do not add AI grading, LLM integrations, or AI services. Title similarity is deterministic text matching only.
- **Strictly Three Roles:** `student`, `mentor`, `admin`. Do not introduce `hod` or additional roles in database enums, contracts, middleware, or UI.
- **Admin-Only Account Provisioning:** Only `admin` can create, activate, or deactivate accounts. There is no public self-registration.
- **Provisional Evaluation:** The 40/40/20 (tasks/evidence/attendance) model is provisional, never redistributes weights on `N/A`, and must never be presented as an official grade.
- **Single Application Shell:** Use one unified role-themed shell (`client/src/layouts/AppShell.tsx`) in the shared ink-indigo and violet family (light and dark modes). Never reintroduce V1/V2 shell splits or UI-switching flags.
- **Retired Milestones:** Standalone Milestones & Planning is retired from active navigation and mutations (`410 FEATURE_RETIRED`) by user decision (Phase 03.9.2); historical milestone tables remain preserved read-only.
- **Simplified Workflows (Phase 03.9.2):** Student meeting requests are reason-only; student task proposals use 3 fields (`title`, `description`, `owners`) with mentor-assigned official points and no active task deadlines.
- **Standardized Modals, Inline Validation & Error Placement (Phase 03.10.1):**
  - Every dialog must use the shared `Modal` (`sm` | `md` | `lg` | `xl`) in `client/src/components/ui.tsx` with sticky headers, internal scrolling, body scroll lock, stack-aware Escape handling, and focus restoration.
  - Modal-specific errors must render **inside** the active modal via `<Notice tone="error">` — never behind overlays or as page-level `<ErrorState>`.
  - Field-level validation errors must render directly below the relevant input using `<Field required error={...}>` and `invalid` input borders, clearing as the user corrects the input.
  - Failed form submissions must preserve user input and keep the dialog open; destructive confirmations must use `Button variant="danger"`.
- **Standardized Buttons & Navigation Tabs:**
  - All workspace and modal tab bars must use the shared `TabButton` inside a `role="tablist"` container (active: role `--accent-primary` with `#FFFFFF` text; inactive: role `--tab-inactive-bg` neutral fill with `--border-warm` border and hover/active states). Dashboard buttons share the asymmetric signature radius (`14px 4px 14px 4px`), while the login page remains unchanged.
  - Secondary action buttons must use `Button variant="secondary"` (`--bg-subtle` fill + `--border-strong` border + hover/active states) so they never blend into surrounding cards or surfaces; destructive confirmations must use `Button variant="danger"`.

## 2. Technology Stack

- **Frontend:** React 18, TypeScript, Vite 6, React Router 7, Tailwind CSS 3, CVA, Lucide icons, Plus Jakarta Sans Variable & DM Sans Variable
- **Backend:** Node.js 24+, Express 4, REST JSON (`/api/v1`), Helmet, express-rate-limit
- **Database & Auth:** PostgreSQL (`pg`), reviewed additive SQL migrations in `supabase/migrations/`, Supabase Auth & Storage (local PGlite + scrypt adapter in non-production dev/tests)
- **Shared Packages:** `packages/contracts`, `packages/api-client`

## 3. Security & Testing Requirements

- Keep secrets, `DATABASE_URL`, `SUPABASE_SECRET_KEY`, and `.local-dev/` out of version control.
- Enforce authorization server-side from database state; enforce exact `Origin` and `application/json` on mutating requests.
- Keep audit events append-only.
- Run `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build` before committing changes.
- **Reduced Browser Testing Policy:** Comprehensive automated browser E2E workflows, all-7-viewport checks, full responsive/cross-browser/accessibility sweeps, and detailed visual regression are deferred to **Phase 07 — Testing and Refinement** (preserve existing browser scripts for reuse). For UI phases, perform at most a lightweight smoke check (`1366 × 768` and `390 × 844`) where practical; if blocked or slow, report the limitation (`DEFERRED TO PHASE 07` / `PARTIALLY VERIFIED`) and provide manual testing instructions. Never skip backend authorization, migration, runtime/health, or production build verification.

## 4. Permanent Coding-Agent Working Instructions

1. Read `AGENTS.md` and relevant project documentation before implementation.
2. Understand existing code before modifying it.
3. Reuse working reference code wherever appropriate.
4. Implement only the requested phase and approved features.
5. Do not invent new product requirements.
6. Maintain exactly three user roles (`student`, `mentor`, `admin`).
7. Keep frontend, backend, database and API contracts synchronized.
8. Preserve existing working functionality.
9. Test changes and relevant regressions.
10. Update documentation when business logic or architecture changes.
11. Never expose secrets or credentials.
12. Never silently skip incomplete functionality.
13. Report important assumptions and blockers.
14. Stop after completing the requested phase.
15. Do not automatically proceed to the next phase.

## 5. Mandatory Completion Report Format

Every phase completion report must include a concise **Manual Testing & Demo Login** section covering:
- Exact PowerShell startup command, working frontend URL, and backend API URL.
- Verified development-only login accounts (Admin, Mentor, Student, and first-login password-change Student when applicable), expected post-login route, and whether password change is required.
- Concise steps and expected results to manually test the newly implemented feature and development-only password reset.


