# PROJEXA Rebuild Development Roadmap

| Phase | Scope | Status |
| :--- | :--- | :--- |
| **Phase 00 / 00.1** | Existing project audit, repository verification, and finalized 3-role product decisions | Completed |
| **Phase 01** | Project foundation, 3-role DB/API/contracts, unified Warm Studio shell, reliable local dev runner, docs & baseline tests | Completed (`87d1c9e`) |
| **Phase 02** | Authentication flows (forgot/reset/first-login password change) and Admin Account Management UI (individual & bulk CSV registration, academic edits, status control) | Completed (`343e77d`) |
| **Phase 03.1** | Student Dashboard (`GET /api/v1/student/dashboard`, `calculation.js` 40/40/20 engine, stage-dependent UI, Warm Studio meters, and module boundaries) | Completed (`a1f41ba`) |
| **Phase 03.2** | Student Profile (`0003_student_profiles.sql`, `/me/profile*` API, avatar upload, `StudentProfilePage`) | Completed (`1692cd3`) |
| **Phase 03.3** | Mentor-Led Team Formation (`0004_team_formation.sql`, Student Directory, Invitations, Preferences, Leader/Responsibility Allocation, Finalization, Profile Circle, Dashboard Integration) | Completed (`5fcd68b`) |
| **Phase 03.3.1** | Global Notification System (`0005_notifications.sql`, centralized notification service, shared header bell & popover, history page, team/account hooks) | Completed (`2fa6a8c`) |
| **Phase 03.3.2** | Complete Team Management Ecosystem (`0006`–`0007` migrations, dynamic membership, history, audit foundation, profile completion, directory stats/filters, student requests, notification categories/priority/toasts, admin monitoring & audit) | Completed (`3f6b6eb`) |
| **Phase 03.3.3** | Shared Application Layout, Profile Sign-Out Placement (`AccountProfilePage`, `AppShell` viewport-constrained flex), and Optional Profile Picture (8-section 100% completion) | Completed (`72d14d7`) |
| **Phase 03.4** | Complete Project Proposal & Management Ecosystem (`0008_projects_and_proposals.sql`, drafts, similarity, private attachments, mentor review/approval/corrections, immutable versions, modifications, membership safeguards, Admin monitoring) | Completed (`c9aedd3`) |
| **Phase 03.5 / 03.5.1** | Student-Proposed Task, Approved To-Do & Completion Workflow (`0009`–`0010` migrations, proposal authority, mentor 4-action review incl. Modify & Approve, derived My To-Do, private checklist separation, completion submission & certification, Mentor Dashboard, Admin read-only monitoring) | Completed (`698ff06`) |
| **Phase 03.6** | Complete Evidence & Deliverables Ecosystem — Option C (`0011` migration, individual & collaborative evidence, private file storage & HTTPS links, Personal/Team libraries, Mentor verification, Option C completion selection, invalidation & Admin monitoring) | Completed (`33b0b98`, `caf7f4e`) |
| **Phase 03.7** | Complete Milestones & Planning Ecosystem — Option C (`0012` migration, combined student proposals & mentor-created milestones, 4-action mentor review incl. Modify & Approve, task linking & dependency cycle checks, weighted task-point progress, Team Leader completion submission & mentor review, reopening, extensions, Phase 03.6 evidence reopening regression fix & Admin monitoring) | Completed (`c868a12`, `f4cf6bb`) |
| **Phase 03.8** | Complete Meetings & Attendance Ecosystem (`0013` migration, combined student requests & mentor scheduling, flexible scheduling, online external HTTPS links & offline venues, Present/Absent only attendance, corrections & history, official journals & private student notes, action item -> task proposal conversion, calendar, dashboards, notifications & Admin read-only monitoring) | Completed (`f0582f8`, `c82e2b7`, `3278b4c`, `adfc10c`) |
| **Phase 03.9** | Complete Individual & Team Progress Ecosystem (`0014` migration, authoritative `progress-v1` 40/40/20 engine, completion-pinned task credit, capped collaborative evidence credit, finalized Present/Absent attendance, N/A without weight redistribution, immutable `progress_snapshots`, internal teammate & read-only Other Teams visibility, Student/Mentor/Admin workspaces & dashboards) | Completed (`51+` tests) |
| **Phase 03.9.1** | Runtime Bug Fixes, Realistic Demo Data & Integration Stabilization (`uuid = text` SQL parameter fix across tasks/evidence/dashboard/teams, graceful empty-state verification, idempotent `npm run seed:demo`, `stabilization.test.js` regression & 18-step workflow suite, `DEMO_TESTING_GUIDE.md`) | Completed (`e0875c5`, `c28c11c`, `6ab2363`) |
| **Phase 03.9.2** | Workflow Simplification & Professional UI Refinement (`0015_workflow_simplification.sql`, reason-only student meeting requests, 3-field student task proposals with mentor-assigned points, removal of active task deadlines/overdue warnings, retirement of standalone Milestones by user decision with `410` mutation guard & safe redirects, concise UI labels) | Completed (`6302b57`, `c287a0f`, `cc9bdef`) |
| **Phase 03.10** | Complete Final Project Submission Ecosystem (`0016_final_project_submission.sql`, 32 features: shared draft, 3 default + mentor-defined requirements, any-member submission at any progress %, mentor approve/corrections, immutable version history, post-approval editing, Student/Mentor/Admin workspaces & dashboards) | Completed |
| **Phase 03.10.1** | Application-Wide UI/UX Standardization (shared `Modal` `sm`/`md`/`lg`/`xl` sizes, stack-aware Escape & focus restoration, `Field` required/error + `invalid` borders, `Button variant="danger"`, in-modal error placement & inline validation across Student/Mentor/Admin workspaces; plus `TabButton` & `Button` visual consistency `19143e6`) | Completed |
| **Phase 04** | Complete Mentor Workspace (`0017_mentor_profiles.sql`, 43 features: mentor professional profile & assigned-student view, student directory eligibility reasons, centralized 8-category dashboard review queue, detailed team monitoring & filters, on-demand PDF & Excel reports for student/team/attendance/project) | Completed (`57d3b99`) |
| **Phase 05** | Complete Admin Workspace (`0018_admin_workspace.sql`, 80 features: multiple active academic sessions, department/batch/semester classifications, bulk mentor CSV & account lifecycle guards, Admin-assisted consent team formation & atomic mentor reassignment, mentor workload, institutional dashboard, 6 PDF/XLSX reports, server-side audit logs & export, session archival & read-only enforcement) | Completed (`00a7e55`) |
| **Phase 06** | Final Integration & Stabilization (atomic password reset consistency, multi-session dashboard precedence, immutable verified evidence attribution, event-driven post-commit progress snapshots, retired UI cleanup, parsed PDF/XLSX report & authorization regression suite: 63/63 passing) | Completed (`d58fedc`) |
| **Phase 07** | Comprehensive Testing, Security & Release Readiness (Playwright + `@axe-core/playwright` 7-viewport 23-route sweep `161/161` passed, 0 critical/serious WCAG 2.2 AA violations, cross-role E2E, Edge `159.0.4402.55` smoke, `npm audit` `EOVERRIDE` fix, `63/63` backend tests, `docs/PHASE_07_TEST_REPORT.md`) | Completed (`c2a8471`) |
| **Phase 08.1 / 08.1.2** | GitHub Publication & Post-Publication Refinement (`0019_temp_credentials.sql`, `PasswordInput` across all password fields, AES-256-GCM Admin temporary credential vault with re-auth & cleanup, simplified 3-dropdown Student Directory, fixed viewport shell & `Button`/`TabButton` sizing, fixed `api.ts` Final Submission double-JSON bug, fixed `getTeamReadiness` team ID lookup, removed `"Due No date"` labels, `65/65` backend tests & clean-install verified) | Completed (`56b81db`) |
| **Phase 08.1.3** | Task Workspace Simplification & Mentor-Controlled Point Allocation (4 Student tabs, 3 Mentor tabs, direct `createAndSubmit` task proposals with mentor & teammate notifications, unified `Approve Task` modal with live 50/30/20 calculated points, compact Task Details lifecycle & role-gated actions, `66/66` backend tests & 7-viewport browser verified) | **Completed (Current)** |
| **Phase 04+** | Project Proposals, Tasks & Kanban, Evidence, Milestones, Meetings, Analytics, Reports & Closure | Pending |
| **Phase 04** | Mentor-Led Consent-Based Team Formation, Invitations, Leadership, and Responsibilities | Pending |
| **Phase 05** | Project Proposals, Immutable Versions, Reviews, Modifications, and Private Documents | Pending |
| **Phase 06** | Tasks, Mentor Certification, Kanban Board, Dependencies, and Versioned Evidence | Pending |
| **Phase 07** | Testing, Refinement, Exhaustive Browser E2E, 7-Viewport Responsive & Accessibility Verification | Pending |
| **Phase 08** | Provisional 40/40/20 Progress Evaluation, Operational Analytics, and Reports (PDF/XLSX/CSV) | Pending |
| **Phase 09** | Final Submission, Viva, Mentor Sign-Off, Admin Closure & Archival, Notifications | Pending |
| **Phase 10** | Hardening, Hosted Supabase Verification, E2E Regression & Release Readiness | Pending |

## Testing Strategy (Updated Effective Phase 03.7)

- **Mandatory per phase:** `npm run lint`, `npm run typecheck`, `npm test` (backend auth, business logic, migrations, regression), `npm run build`, and runtime startup + `/api/v1/health` verification.
- **Reduced UI smoke testing:** Lightweight browser smoke check (`1366 × 768` desktop, `390 × 844` mobile) where practical, plus verified manual testing instructions and demo credentials.
- **Deferred to Phase 07:** Exhaustive browser E2E workflows, all 7 viewport sizes, cross-browser compatibility, comprehensive accessibility sweeps, and cross-module browser regression (existing browser test scripts preserved).

### Phase 08.2 — Hosted Supabase Integration & Deployment Readiness (Completed on `feat/phase08.2-supabase-integration`)

- **Deferred:** Phase 08.1.4 academic workflow enhancements.
- **Completed:**
  - Hosted Supabase PostgreSQL TLS 1.3 connectivity with trusted CA verification (`DATABASE_SSL_CA_PATH` / `DATABASE_SSL_CA`).
  - Applied all 19 additive migrations (`0001`–`0019`) to hosted PostgreSQL 17.12 (`projexa` schema: 76 base tables, 2 views; `anon`/`authenticated` PostgREST access restricted).
  - Hosted Admin bootstrap CLI (`npm run bootstrap:hosted-admin`) and live Supabase Auth verification.
  - Private Supabase Storage bucket (`projexa-files`, `public: false`, 10 MiB limit) and backend-authorized `createSupabaseStorage` adapter (`npm run setup:hosted-storage`).
  - Fresh cloud deployment readiness configuration for Vercel (SPA + `/api/*` rewrite) and persistent Node.js backend hosting.
