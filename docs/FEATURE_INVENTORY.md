# PROJEXA Feature Inventory

## Phase 01 (Implemented)

- **Foundation Infrastructure:** Express `/api/v1/health` with PostgreSQL/PGlite role-enum check, ordered SQL migrations, deterministic dev seed, and unified `scripts/dev.mjs` runner.
- **Authentication & Session Management:** Cookie-based login, logout, session check, forced temporary-password change, recovery hooks, and Origin/JSON CSRF protection.
- **Admin Account Provisioning API:** `/admin/users` (list/create/status toggle) and `/admin/audit` restricted strictly to `admin`.
- **Unified Three-Role Frontend Shell:** `AppShell`, `LoginPage`, `ChangePasswordPage`, `NotFoundPage`, loading/error/empty states, and route placeholders for Student, Mentor, and Admin.

## Phase 02 (Implemented)

- **Complete Auth Flows:** Password visibility toggle on `LoginPage`, `ForgotPasswordPage`, `ResetPasswordPage` (single-use expiring tokens, session revocation, generic non-enumerating responses), and dev-only `.local-dev/recovery-outbox.json`.
- **Admin Account Management UI (`AdminAccountsPage`):** Search/filter users by role, status, and academic session; create Student/Mentor accounts with one-time temporary password modal; view account details; edit official Student academic records (`enrollment`, `rollNumber`, `department`, `semester`, `batch`, `academicSessionId`); activate/deactivate accounts with audit reasons.
- **Bulk Student Registration:** CSV template download (`/admin/student-import/template`), row-level validation preview (`/admin/student-import/preview`), and idempotent commit (`/admin/student-import/commit`) with duplicate and session/batch checks.

## Phase 03.1 (Implemented)

- **Student Dashboard (`GET /api/v1/student/dashboard`, `StudentDashboardPage`):**
  - **Live DB-backed in Phase 03.1:** Authenticated student academic identity (`enrollment`, `rollNumber`, `department`, `academicSession`, `batch`), `Asia/Kolkata` institution date, stage-dependent hero (`no_team` through `archived`), and safe integration boundaries.
  - **Engine ready & boundary-gated (awaiting Phases 04–09 workflow tables):** Team & Project overview, provisional 40/40/20 Team & Individual progress (`calculation.js` + `VerticalTickMeter` / `WeightedCompositionBar`), Personal tasks & overdue tracking, Pending approvals & corrections, Current milestone, Upcoming meetings & attendance, and Recent activity.

## Phase 03.2 (Implemented)

- **Student Profile (`GET /api/v1/me/profile`, `PATCH /api/v1/me/profile`, `PUT/GET/DELETE /api/v1/me/profile/avatar`, `StudentProfilePage`):**
  - **Read-only official identity:** Name, email, enrollment, roll number, department, academic session, semester, and batch from authoritative `profiles` / `student_academics`.
  - **Editable personal & technical fields:** Technical skills, programming languages, soft skills (deduplicated, max 20 items), experience (<=1500), interests (<=1000), leadership preference, safe `http(s)` GitHub/Portfolio links, and PNG/JPEG/WebP avatar (<=2 MB, magic-byte validated).
  - **Storage & Directory Boundary:** Local disk private storage (`.local-dev/storage`) in dev/test; hosted Supabase Storage remains unverified. Stored profile fields are ready for future Mentor Student Directory discovery.

## Planned Modules (Subsequent Phases)

- **Academic Sessions UI & Audit Viewer:** Admin academic session CRUD and audit log viewer.
- **Student Profiles & Mentor Directory:** Student self-editable skills/experience/avatar, profile correction requests, searchable Mentor Student Directory.
- **Consent-Based Team Formation:** Mentor team proposals, student invitation acceptance/decline, team finalization (2–4 members), leadership & responsibilities.
- **Projects, Tasks & Evidence:** Shared proposals & immutable versions, task proposals & mentor certification, Kanban board, versioned private evidence & reviews.
- **Milestones, Meetings & Attendance:** Roadmaps, single/recurring meetings, collaborative meeting journals, attendance recording & corrections.
- **Provisional Progress, Analytics & Reports:** 40/40/20 calculation engine (`N/A` safe), operational health, PDF/XLSX/CSV reports, and final project closure/archival.
