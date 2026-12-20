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

## Phase 03.3 (Implemented)

- **Profile Circle Navigation (`AppShell.tsx`, `session.tsx`):** Circular top-right avatar (uploaded photo or initials fallback) navigates students directly to `/student/profile` and updates live on upload/removal.
- **Mentor Student Directory (`GET /api/v1/mentor/directory*`, `MentorStudentDirectoryPage`):** Search/filter students by name, enrollment, roll, email, skills, department, session, and availability (`available`, `pending_invite`, `accepted_invite`, `on_team`, `ineligible`), including students without completed profiles.
- **Mentor Draft Teams, Roles & Finalization (`/mentor/teams*`, `MentorTeamsPage`):** Create draft teams, send/cancel/resend invitations, review student preferences, appoint 1 Team Leader, assign responsibilities from `RESPONSIBILITY_TAGS`, and transactionally finalize 2–4 accepted students with unique `group_number`.
- **Student Team Workspace & Preferences (`/student/team`, `/student/invitations/:id/respond`, `StudentTeamPage`):** View pending invitations, accept with `yes`/`no`/`maybe` leadership willingness and preferred responsibilities, decline invitations, and view finalized team roster & assigned responsibilities.
- **Student Dashboard Integration:** Real team overview, pending invitation counts/links, leader name, assigned responsibilities, and accurate stage resolution (`no_team`, `team_pending`, `needs_project`).

## Phase 03.3.1 (Implemented)

- **Global In-App Notification System (`0005_notifications.sql`, `notificationService.js`, `NotificationContext.tsx`, `NotificationsPage.tsx`):**
  - **Shared Header Bell & Popover (`AppShell.tsx`):** Available for `student`, `mentor`, and `admin` beside the top-right profile circle; displays unread count (`99+` cap), opens compact panel with recent items, marks read on click + navigates to safe internal `href`, supports `Mark all read`, Escape/outside-click close, and 20s polling + window-focus refresh.
  - **Shared History Page (`/${role}/notifications`):** All/Unread filters, pagination (`Load more`), individual and bulk mark-as-read.
  - **Connected Events:** `TEAM_INVITATION_SENT`, `TEAM_INVITATION_CANCELLED`, `TEAM_INVITATION_ACCEPTED`, `TEAM_INVITATION_DECLINED`, `TEAM_LEADER_APPOINTED`, `TEAM_RESPONSIBILITIES_ASSIGNED`, `TEAM_FINALIZED`, `ACADEMICS_UPDATED`, and `ACCOUNT_ACTIVATED`.

## Planned Modules (Subsequent Phases)

- **Academic Sessions UI & Audit Viewer:** Admin academic session CRUD and audit log viewer.
- **Student Profiles & Mentor Directory:** Student self-editable skills/experience/avatar, profile correction requests, searchable Mentor Student Directory.
- **Consent-Based Team Formation:** Mentor team proposals, student invitation acceptance/decline, team finalization (2–4 members), leadership & responsibilities.
- **Projects, Tasks & Evidence:** Shared proposals & immutable versions, task proposals & mentor certification, Kanban board, versioned private evidence & reviews.
- **Milestones, Meetings & Attendance:** Roadmaps, single/recurring meetings, collaborative meeting journals, attendance recording & corrections.
- **Provisional Progress, Analytics & Reports:** 40/40/20 calculation engine (`N/A` safe), operational health, PDF/XLSX/CSV reports, and final project closure/archival.


## Implemented in Phase 03.3.2 (Complete Team Management Ecosystem)
- **Mentor Team Management (7/7):** Add & remove members (with required reason and history preservation), replace members via consent-based invitation, change leader (with leader-removal protection) and edit responsibilities, rename team, cancel/resend/remind invitations (5-minute reminder cooldown), membership history view, and derived `< 2` incomplete status.
- **Student Directory (5/5):** Mutually exclusive student statistics (`total`, `available`, `pendingInvite`, `acceptedDraft`, `onTeam`), advanced filters (department, session, semester, batch, skill, language, availability), leadership willingness filter, current team display, and multi-student selection.
- **Student Workspace (8/8):** Authorized teammate profile modal, mentor info, assigned responsibilities, submitted preferences, responsibility change requests, leave team requests (with leader protection), student-safe team activity history, and invitation history.
- **Student Profile (2/2):** General `RESPONSIBILITY_TAGS` preferences (prepopulating future invitations without overwriting past/official roles) and deterministic 9-section personal profile completion percentage.
- **Notifications (4/4):** Trusted backend categories (`team`, `student_requests`, `account`, `academic_updates`), priorities (`normal`, `important`, `urgent`), `Asia/Kolkata` date grouping (`Today`, `Yesterday`, `Earlier`), and non-replaying new-notification toast.
- **Admin Oversight (6/6):** Read-only all-teams directory, mentor/department/session/batch/status filters, unassigned student monitoring, incomplete team monitoring, reconciled team statistics, and paginated append-only audit history.


## Implemented in Phase 03.4 (Project Proposal & Management Ecosystem — 20/20)
- **Student Proposal & Workspace:** Proposal creation, incomplete draft saving, optimistic-revision collaborative editing, leader-only submission & resubmission, deterministic title similarity checking, private PDF/DOCX/PNG/JPEG attachments, immutable version history, approved project workspace, and modification requests.
- **Mentor Proposal & Modification Review:** Pending proposal & modification review queue (`/mentor/reviews`), approve / request corrections / reject decisions with required feedback, similarity & attachment inspection, and team-readiness enforcement on approval.
- **Admin Project Monitoring & Integration:** Institution-wide read-only Projects tab on `/admin/projects` (8 reconciled stats, filters, version/feedback inspection), `project` notification category, `audit_events` logging, and Student Dashboard project lifecycle integration.

## Implemented in Phase 03.6 (Evidence & Deliverables Ecosystem — 28/28, Option C)
- **Task-Linked Individual & Collaborative Evidence:** Draft saving with optimistic revision locking, 8 consistent categories (`Source Code`, `UI / UX Design`, `Documentation`, `Testing`, `Research`, `Database`, `Deployment`, `Other`), HTTPS-only external links, and private file uploads (`pdf`, `png`, `jpg`, `jpeg`, `docx`, `xlsx`, `pptx`, `txt`, `py`, `ts`, `js`, `sql`; magic-byte/OOXML/UTF-8 validated, SHA-256 checksummed, max 5 MB/file, 12 files/item, 25 MB aggregate).
- **Student Evidence Libraries & Option C Completion:** Personal Evidence Library, Team Deliverables Library (private drafts restricted to creator/collaborators), search/filters/pagination, inline safe previews & authenticated downloads, and mandatory selection of exact immutable `evidence_versions` during task completion submission (with explicit `Submit Draft Now` option).
- **Mentor Verification & Admin Read-Only Oversight:** Separate **Evidence Reviews** queue (`Verify Evidence`, `Request Corrections`, `Reject Evidence`), selected evidence display inside **Completion Reviews**, Mentor & Student Dashboard evidence counts, `'evidence'` notifications, `audit_events`, and Admin **Evidence** monitoring tab on `/admin/projects`.

## Implemented in Phase 03.5 & 03.5.1 (Student-Proposed Task, Approved To-Do & Completion Workflow)
- **Student Task Workspace (`/student/work`, `/student/work/:projectId`):** Lands on **My To-Do** (derived official tasks assigned to the student with contribution %, collaborators, dependencies, subtasks, mentor feedback, and **Start Work** / **Submit Completion** actions), **Team Kanban** (Board & List), **Task Proposals** (ordinary members & leader can propose/submit directly without leader gate), **Private Checklist** (non-scored personal notes + Convert to Proposal), and **Task History**.
- **Mentor Proposal & Completion Reviews (`/mentor/home`, `/mentor/tasks`, `/mentor/tasks/:projectId`):** Dedicated **MentorDashboardPage** with separate counts (`pendingProposalReviews`, `pendingCompletionReviews`, `approvedActiveTasks`, `overdueTasks`, `tasksRequiringReassignment`), **Proposal Reviews** queue with 4 actions (**Approve**, **Modify & Approve** preserving original student version + creating mentor-modified version, **Request Changes**, **Deny**), **Completion Reviews** queue (**Certify Completion**, **Request Completion Corrections**), **Mentor Assigned Task** (starts in `To Do`), reopen, and cancel.
- **Admin Read-Only Monitoring (`/admin/projects` Tasks tab, `/admin/tasks/:projectId`):** Reconciled institution-wide task metrics and strictly read-only task board inspection (all task mutations blocked with 403).


## Phase 03.7 — Milestones & Planning (Option C, 30 Features)

- **Milestone Workspace (`/student/milestones`, `/mentor/milestones`, `/admin/milestones/:projectId`):** Project Roadmap, Date-based Timeline (`Asia/Kolkata`), Official Milestones, Milestone Proposals & Modifications, Completion Reviews, Deadline Extension Requests, Deliverables & Evidence integration, and History.
- **Milestone Planning & Authority:** Student proposals (`createProposal`, `saveProposal`, `submitProposal`, `cancelProposal`), Mentor direct official creation (`mentorCreate`), Mentor 4-action proposal review (`approve`, `modify_approve`, `corrections`, `rejected`), official task linking/unlinking (`linkTask`, `unlinkTask`, task proposal `milestoneId`), dependency cycle detection (`setDependencies`), and roadmap reordering (`reorder`).
- **Automatic Progress & Completion:** Weighted task-point progress (`certifiedPoints / totalPoints * 100`, `null` / "Not Yet Planned" when empty), overdue/blocked/reassessment indicators, Team Leader completion submission (`submitCompletion`), Mentor completion review (`reviewCompletion`), milestone reopening (`reopen`), and deadline extensions (`requestExtension`, `reviewExtension`).
- **Admin Read-Only Monitoring (`/admin/teams` Milestones tab, `/admin/milestones/:projectId`):** Institution-wide milestone stats, filters, and read-only inspection (403 on all write actions).


## Phase 03.8 — Meetings & Attendance (42 Features)

- **Workspace (`/student/meetings`, `/mentor/meetings`, `/student/schedule`, `/mentor/schedule`):** Meetings list & detail, Meeting Requests queue (Approve / Modify & Approve / Request Changes / Deny), Attendance marking & history, Journals & Action Items, Monthly Calendar (`Asia/Kolkata`), and Search/Filters.
- **Scheduling & Modes:** Mentor direct scheduling, student individual/team requests, IST date/time/duration validation, conflict detection, rescheduling & cancellation history, online external HTTPS links (`Join Meeting`), offline locations, optional project/milestone links, and private attachments.
- **Attendance & Outcomes:** Present/Absent individual & bulk marking (`Mark All Present` / `Mark All Absent`), attendance correction requests & direct mentor corrections with immutable `attendance_history`, personal & team attendance percentages (`N/A` when zero denominator), official versioned journals, private student notes, and action-item-to-task-proposal conversion.
- **Dashboards, Notifications & Admin Oversight:** Student & Mentor dashboard meeting/attendance metrics, `'meeting'` notification category + 24h activity-based reminders, `audit_events`, and Admin read-only monitoring (`/admin/teams` Meetings tab, `GET /api/v1/admin/meetings`).


## Phase 03.9 — Individual & Team Progress (42 Features)

- **Authoritative Calculation (`progress-v1`):** 40/40/20 weighted model, integer-rational arithmetic, completion-pinned task credit, fixed task-linked evidence opportunity & capped collaborative attribution, Present/Absent attendance, `N/A` without weight redistribution, and automatic recalculation.
- **Workspaces & Dashboards (`/student/progress`, `/mentor/progress`, `/mentor/evaluation`, `/admin/teams` Progress tab):** Individual & Team overview, task/evidence/attendance breakdowns, remaining & overdue work, pending reviews, objective Students Requiring Attention indicators, Mentor team comparison & member inspection, immutable `progress_snapshots` history, **Internal Team Progress**, and **Other Teams Progress** across Student/Mentor/Admin dashboards.

## Phase 03.9.1 — Stabilization & Realistic Demo Data

- **Runtime Stability:** Resolved `uuid = text` SQL parameter typing error affecting `/student/work` (`GET /api/v1/tasks`) and analogous queries in evidence, dashboard, and team services; verified HTTP `200` across all empty/incomplete academic states.
- **Development Demo Seed (`npm run seed:demo`):** Idempotent, non-destructive seed creating `Team Alpha` (Mentor 1, `student1..4` including Kabir Patel), `Team Nexus` (Mentor 1, `demo.nexus1..4`), `Team Innovators` (Mentor 2, `demo.innov1..4`), and `demo.unassigned`, with 24 official tasks, 12 extra proposals, 18 evidence items + real PDF/PNG files, 9 milestones, 9 meetings, notifications, and progress snapshots.
- **Regression & Workflow Verification:** Added `server/tests/stabilization.test.js` covering the `uuid = text` regression, empty-state safety, demo seed idempotency/preservation, and an integrated 18-step academic workflow.

## Phase 03.9.2 — Workflow Simplification & UI Refinement

- **Simplified Student Meeting Requests:** Reason-only request dialog (`Reason for meeting`, `Cancel`, `Send Request`) with duplicate-pending guard; mentor schedules from requests or independently with optional agenda and Present/Absent attendance; simplified `Meeting Notes` label.
- **Simplified Task Proposals & Execution:** 3-field student proposals (`title`, `description`, `owners`), equal-split default, mentor-assigned official points (`1–10,000`), removal of active task deadlines/start dates/overdue badges, and concise labels (`Task Requests`, `Approve Task`, `Submit Work`, `Approve Completion`, `Completion Approved`, `Assigned Members`, `Your Preferences`).
- **Retired Milestones (User Decision):** Removed Milestones from Student/Mentor navigation, Admin tabs, and dashboards; retired milestone mutations (`410 FEATURE_RETIRED`) with safe route redirects and preserved historical data.

## Phase 03.10 — Complete Final Project Submission Ecosystem (32/32)

- **Submission Preparation (12/12):** Final submission workspace (`/student/final-submission`), readiness summary, automatic approved project & team/member summaries, final project description, report upload (PDF/DOCX up to 10 MB), presentation upload (PPTX/PDF up to 10 MB), HTTPS repository link, optional demo/video links, supporting documents, shared team draft with optimistic `draft_revision`, and any-active-member authority.
- **Mentor Review (9/9):** Mentor review queue (`/mentor/final-submissions`), submitted document preview/download, live vs submission-time team & individual progress inspection, `Approve Submission`, `Request Corrections` (feedback required), resubmission, mentor feedback, and immutable submission version history.
- **Submission Management & Flexible Requirements (11/11):** Submission status tracking, immutable approved version protection, post-approval editing & improved version submission, Student & Mentor dashboard integration, Admin read-only monitoring (`/admin/projects` Final Submissions tab + `/admin/final-submissions/:projectId`), `'final_submission'` notifications, `audit_events`, private authorized file storage, mentor-defined custom requirements, and required-document validation before submission.

## Phase 04 — Complete Mentor Workspace (43/43)

- **Mentor Profile Management (9/9):** Editable professional profile (`designation`, `qualifications`, `technicalExpertise`, `specialization`, `teachingExperience`, `industryExperience`, `bio`, `contactDetails`, safe `githubUrl` / `linkedinUrl`), optional private avatar upload/replace/remove, Admin-protected official details, and assigned-student View Mentor Profile modal (`StudentTeamPage.tsx`).
- **Student Directory & Eligibility (8/8):** Backend-derived eligibility statuses and specific `ineligibilityReason` messages (`Batch not eligible for this session`, `Department not eligible for this session`, `Already in a team`, `Invitation pending`, etc.), search, combined filters, and `currentTeam` context.
- **Centralized Dashboard Review Queue (9/9):** Actionable counts for project proposals, project modifications, task proposals, task completions, evidence verification, meeting requests, attendance corrections, and final submissions, with direct `?tab=` / `?filter=` navigation and `All caught up` state.
- **Detailed Team Monitoring (10/10):** Assigned team overview cards, project status, `progress-v1` 40/40/20 team & individual breakdown, task/evidence/meeting summaries, pending review counts, final submission status, and team search/filters (`MentorTeamsPage.tsx`).
- **PDF & Excel Report Exports (7/7):** Authenticated on-demand `pdfkit` PDF and `exceljs` XLSX exports for Individual Student, Team Progress, Attendance (Present/Absent finalized records only), and Project Summary (approved version) with `N/A` preservation, formula-injection protection, and audit logging.

### Phase 05 — Complete Admin Workspace (80/80 features)

- **Academic Session Management & Institutional Configuration (18/18):** Multiple concurrent active sessions (`draft`, `active`, `closed` [archived]), session creation/editing/activation, conflict detection, student eligibility preview, and Department/Batch/Semester management with active-reference deactivation guards (`0018_admin_workspace.sql`, `adminGovernanceService.js`, `AdminSessionsPage.tsx`).
- **Student Eligibility & Account Administration (18/18):** Multi-attribute `student_matches_session` (department, batch, semester), Admin bulk mentor CSV import, official student/mentor info editing, Admin-initiated temporary password resets, `lastLoginAt` tracking, and last-Admin / mentor-assigned-team deactivation guards (`accountService.js`, `importService.js`, `AdminAccountsPage.tsx`).
- **Team & Mentor Assignment + Workload Monitoring (16/16):** Admin-assisted consent-based team formation (sending student invitations without bypassing consent), atomic mentor assignment/reassignment with `team_mentor_history` & notifications, and 8-category Mentor Workload monitoring (`adminOperationsService.js`, `AdminTeamsPage.tsx`).
- **Institutional Dashboard, Reports, Audit Logs & Session Closure (28/28):** `/admin/home` (`AdminDashboardPage.tsx`) with session/dept/batch filters and non-averaged `progress-v1` distribution; `/admin/reports` (`AdminReportsPage.tsx`) with 6 on-demand PDF/XLSX reports (`institutional`, `mentor-workload`, `student`, `team`, `attendance`, `project`); server-side searchable/filterable/paginated Audit Logs + PDF/XLSX export; closure readiness preview blocking unresolved academic reviews/invitations and atomic session archival with server-side `adminSessionGuard.js` mutation protection.
