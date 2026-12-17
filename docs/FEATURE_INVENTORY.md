# PROJEXA Feature Inventory

## Phase 01 (Implemented)

- **Foundation Infrastructure:** Express `/api/v1/health` with PostgreSQL/PGlite role-enum check, ordered SQL migrations, deterministic dev seed, and unified `scripts/dev.mjs` runner.
- **Authentication & Session Management:** Cookie-based login, logout, session check, forced temporary-password change, recovery hooks, and Origin/JSON CSRF protection.
- **Admin Account Provisioning API:** `/admin/users` (list/create/status toggle) and `/admin/audit` restricted strictly to `admin`.
- **Unified Three-Role Frontend Shell:** `AppShell`, `LoginPage`, `ChangePasswordPage`, `NotFoundPage`, loading/error/empty states, and route placeholders for Student, Mentor, and Admin.

## Planned Modules (Subsequent Phases)

- **Accounts & Academic Sessions UI:** Admin user provisioning UI, academic session lifecycle, CSV student import, and audit viewer.
- **Student Profiles & Mentor Directory:** Student self-editable skills/experience/avatar, profile correction requests, searchable Mentor Student Directory.
- **Consent-Based Team Formation:** Mentor team proposals, student invitation acceptance/decline, team finalization (2–4 members), leadership & responsibilities.
- **Projects, Tasks & Evidence:** Shared proposals & immutable versions, task proposals & mentor certification, Kanban board, versioned private evidence & reviews.
- **Milestones, Meetings & Attendance:** Roadmaps, single/recurring meetings, collaborative meeting journals, attendance recording & corrections.
- **Provisional Progress, Analytics & Reports:** 40/40/20 calculation engine (`N/A` safe), operational health, PDF/XLSX/CSV reports, and final project closure/archival.
