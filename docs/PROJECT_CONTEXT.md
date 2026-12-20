# PROJEXA Project Context

## Product Overview

PROJEXA manages the complete lifecycle of faculty-supervised academic projects from account provisioning and team formation through proposals, task certification, evidence verification, meetings, attendance, provisional progress evaluation, reporting, and final closure.

## Finalized Three-Role Model

| Role | Identifier | Core Responsibilities |
| :--- | :--- | :--- |
| **Student** | `student` | Maintain profile, respond to mentor team invitations, draft/submit shared project proposals, propose tasks, work in Kanban, upload evidence, contribute to meeting journals, track provisional progress, submit final deliverables. |
| **Mentor** | `mentor` | Browse Student Directory, initiate consent-based team formation & appoint leaders/responsibilities, review proposals/modifications, certify tasks, verify evidence, schedule meetings & record attendance, review final submissions & sign off. |
| **Admin** | `admin` | Provision and manage all Student and Mentor accounts, configure academic sessions & policies, import student rosters, oversee institutional teams/projects/closures, access audit logs, and exercise reasoned overrides. |

## Core Business Rules

- **No public registration:** Only Admin creates accounts with 24-hour temporary passwords requiring change on first login.
- **Official academic records:** Admin alone manages Student enrollment numbers, roll numbers, department, academic session, semester, and batch; students cannot modify these fields.
- **Institutional timezone:** `Asia/Kolkata` for calendar dates; `timestamptz` for all instants.
- **Consent-based team formation:** Mentors propose teams and invite eligible students; students accept/decline with advisory leadership willingness (`yes` / `no` / `maybe`) and preferred responsibilities; mentors appoint one Team Leader, assign official responsibilities, and finalize teams of 2–4 accepted students. Direct student allocation and student-created teams are excluded.
- **General vs. team preferences:** General `leadershipPreference` in `student_profiles` only prefills the invitation acceptance form; team-specific preferences are stored per invitation and never overwrite or get overwritten by later profile edits.
- **Header profile circle:** Top-right avatar navigates students directly to `/student/profile` without a dropdown menu.
- **Global in-app notifications (Phase 03.3.1):** Persistent notifications (`0005_notifications.sql`) are created exclusively by trusted backend transactions (`notify` / `notifyMany` with `dedupKey`), isolated per recipient (`recipient_id = actor.id`), and refreshed in the shared `AppShell` bell via authenticated 20-second polling and window-focus triggers.
- **Immutable academic history:** Submitted proposal versions, evidence versions, reviews, attendance corrections, calculation snapshots, and audit events are append-only.
- **Provisional 40/40/20 evaluation:** 40% certified task points, 40% verified evidence, 20% eligible attendance. Zero denominators render `N/A` without weight redistribution.
- **Student Dashboard boundaries (Phase 03.1):** `GET /api/v1/student/dashboard` aggregates authorized student, team, project, task, approval, milestone, meeting/attendance, and activity data when those workflow tables exist, returning truthful `unavailable` states without fabricated metrics for modules scheduled in later phases.
- **Student Profile separation (Phase 03.2):** Official academic fields (`fullName`, `email`, `enrollment`, `rollNumber`, `department`, `academicSession`, `semester`, `batch`) are read-only for students and managed exclusively by `admin`. Students edit only personal/technical fields (`technicalSkills`, `programmingLanguages`, `softSkills`, `experience`, `interests`, `leadershipPreference`, `githubUrl`, `portfolioUrl`, and private avatar) via `/api/v1/me/profile*`.

- **Complete Team Management Ecosystem (Phase 03.3.2):**
  - Dynamic membership preserves historical `projexa.team_memberships` (`ended_at`, `ended_reason`, `removed_by`) and marks finalized invitation rows `consumed_at` so removed students regain directory availability and can rejoin without violating active-only session uniqueness (`invitations_one_active_acceptance_per_session`).
  - Finalized teams with `< 2` active members are flagged via derived `isIncomplete` readiness without automatic deletion; leader removal is rejected until another active member is appointed leader.
  - Personal profile completion is computed deterministically over 9 optional student sections only (never counting Admin-managed official academic fields).
  - Student responsibility-change and leave-team requests require mentor approval; notifications carry backend-assigned `category` and `priority`, and Admin oversight/audit endpoints (`/api/v1/admin/teams`, `/api/v1/admin/audit/history`) are strictly Admin-only.

- **Shared Viewport Layout & Optional Avatar Completion (Phase 03.3.3):**
  - `AppShell.tsx` uses `.h-viewport` (`100vh` / `100dvh`) with `overflow-hidden` at the shell root, a stationary desktop sidebar with independent middle nav scrolling and anchored bottom user identity, a stationary top header, and an independent `overflow-y-auto min-h-0 flex-1` `<main>` scroll container.
  - **Sign out** is placed in the bottom Account section of `/student/profile` (`StudentProfilePage.tsx`) and `/mentor/profile` + `/admin/profile` (`AccountProfilePage.tsx`), never in the sidebar.
  - Student profile completion is computed over 8 optional personal sections (`computeProfileCompletion` in `studentProfileService.js`); profile picture upload is optional and does not affect completion %.

- **Project Proposal & Management Ecosystem (Phase 03.4):**
  - `0008_projects_and_proposals.sql` establishes `projexa.projects` (`draft`, `awaiting_review`, `corrections`, `rejected`, `approved`), `projexa.project_drafts` (optimistic `revision` locking), immutable `projexa.project_versions`, `projexa.project_reviews`, `projexa.project_modifications`, and private `projexa.project_documents` / `project_draft_files` / `project_version_files` (PDF, DOCX, PNG, JPEG up to 10 MB, max 5 per draft).
  - Finalized teams with 2–4 active members and an appointed leader can draft proposals collaboratively; only the current Team Leader can officially submit, resubmit, or submit approved-project modifications.
  - Deterministic title similarity (`computeSimilarTitles` in `projectValidation.js`) checks exact normalized matches and Jaccard token similarity (`>= 0.5` with `>= 2` shared non-stop-words) against same-session projects, excluding self-matches.
  - Approved project content remains active while a modification request is pending; mentor approval creates a new immutable `project_versions` row and updates `approved_version_id`.
  - Membership removal immediately revokes private project and document access while preserving historical authorship; incomplete teams (`< 2` members) preserve existing projects while blocking new submissions/approvals until restored.

- **Student-Proposed Task, Approved To-Do & Completion Workflow (Phase 03.5 / 03.5.1):**
  - `0009_tasks_and_kanban.sql` and `0010_task_workflow_refinements.sql` establish `projexa.task_proposals`, immutable `projexa.task_versions` (with `parent_version_id`, `is_mentor_modified`, `change_summary`), `projexa.task_decisions`, `projexa.official_tasks`, `projexa.task_completion_reviews`, `projexa.task_dependencies`, `projexa.task_subtasks`, `projexa.task_comments`, and `projexa.personal_todos`.
  - **Proposal Authority:** Every active student on an approved team/project (ordinary member or Team Leader) can propose and submit tasks directly without requiring leader approval; unapproved/draft/rejected proposals never appear in `My To-Do` or Team Kanban.
  - **Mentor Proposal Review (4 Actions):** Only the assigned mentor can **Approve** (unchanged), **Modify & Approve** (creates a new immutable mentor-modified `task_versions` row linked to the unchanged student version), **Request Changes**, or **Deny**. Approval creates one official task in `To Do` (`origin = 'student_proposal'`, `completion_certification = null`) visible in `Team Kanban` and derived `My To-Do` for assigned students.
  - **Execution & Completion Certification:** Students move work `To Do → In Progress → In Review` (Submit Completion) and cannot directly mark tasks `Completed`. Mentors review `In Review` tasks in **Completion Reviews** and either **Certify Completion** (pinning `completion_certification` & `task_owners`) or **Request Completion Corrections** (returning to `In Progress`).
  - **Private Checklist & Admin Read-Only:** `personal_todos` is isolated under **Private Checklist** and never affects progress. **Admin** is strictly read-only for task operations. Mentor direct assignment (`Mentor Assigned Task`) creates tasks in `To Do` and follows the same completion certification lifecycle.

- **Evidence & Deliverables Ecosystem — Option C Combined Flexible Workflow (Phase 03.6):**
  - `0011_evidence_and_deliverables.sql` establishes `projexa.evidence_items` (`individual` / `collaborative`, 8 categories, states `draft` / `submitted` / `corrections` / `verified` / `rejected`), immutable `projexa.evidence_versions`, `projexa.evidence_files`, `projexa.evidence_draft_files`, `projexa.evidence_version_files`, `projexa.evidence_reviews`, `projexa.evidence_reopenings`, `projexa.task_completion_evidence`, `projexa.current_task_evidence` view, and the `'evidence'` notification category.
  - **Option C Workflow:** Assigned students upload evidence (files up to 5 MB / 12 files / 25 MB aggregate, plus HTTPS-only external links) throughout task execution, submit evidence for mentor verification, and select exact immutable `evidence_versions` when submitting task completion (`submitCompletion`).
  - **Separate Decisions & Eligibility:** Task proposal approval, evidence verification, and task completion certification remain three independent mentor decisions. Current evidence eligibility (`currentlyEligible`) requires `ei.state = 'verified'`, `ev.task_certification = ot.certification`, and `ot.state <> 'cancelled'`; task reopening or recertification preserves historical `evidence_reviews` while flagging prior versions as `requiresReverification`.


- **Phase 03.7 — Milestones & Planning (Option C):**
  - Combined milestone initiation: any active eligible team member (without Team Leader gate) can propose milestones or modifications, while mentors can directly create official milestones (`mentorCreate`).
  - Mentor proposal review supports 4 decisions (`Approve`, `Modify & Approve`, `Request Changes`, `Deny`), preserving immutable student-submitted versions and creating a new mentor-modified version on `Modify & Approve`.
  - Official milestones link approved tasks (`milestone_tasks`, one primary milestone per task), enforce project-scoped cycle-free prerequisite dependencies (`milestone_dependencies`), and calculate automatic progress (`certifiedPoints / totalPoints * 100`, `null` when empty, never auto-completing at 100%).
  - Team Leader submits milestone completion snapshots; Mentor approves completion or requests corrections; reopening preserves completion history and flags dependent milestones/task changes (`needs_reassessment`); deadline extension requests support mentor approval/modification/rejection.
  - **Phase 03.6 Evidence Regression Fix:** `0012_milestones_and_planning.sql` and `evidenceService.js` now track `t.reopened_at` so evidence verified prior to a task reopening is preserved historically but marked `currentlyEligible = false` and `requiresReverification = true` until reverified.


- **Phase 03.8 — Meetings & Attendance:**
  - Combined scheduling: Mentors directly schedule confirmed meetings (`createMeeting`), while active students submit individual or team meeting requests (`createRequest`) requiring mentor review (`approve`, `modify_approve`, `corrections`, `rejected`). Flexible scheduling only (no recurring series automation).
  - Online meetings require an external `https://` URL (no built-in video/WebRTC/recording); offline meetings require a physical location. `Asia/Kolkata` timezone is used for schedule interpretation and `starts_at < ends_at` conflict detection.
  - Attendance is mentor-only with exactly two official statuses (`present`, `absent`; unrecorded is represented by row absence and never treated as absent). Individual and team attendance percentages use `Present / (Present + Absent) * 100` over completed eligible records, returning `null` (`N/A`) on zero denominators.
  - Official mentor journals preserve immutable `meeting_journal_versions`; student notes (`student_meeting_notes`) remain private to the author; meeting attachments reuse `evidenceFilePolicy.js` and private storage without generating evidence credit; action items convert into `task_proposals` drafts requiring mentor approval.
  - **Reminder limitation:** Upcoming meeting reminders use an activity-based in-app check (`syncUpcomingReminders` within 24 hours of start time on workspace load) with `dedup_key` deduplication; there is no background email/SMS scheduler.


- **Phase 03.9 — Individual & Team Progress (`progress-v1`):**
  - Fixed provisional weights: **40% certified tasks**, **40% currently eligible verified evidence**, **20% finalized Present/Absent attendance**. Missing components remain `N/A` without weight redistribution (`overallPercent: null`, `calculationState: 'provisional'`, reporting `earnedAvailablePoints` and `assessableWeight`).
  - Individual task & evidence denominators use `official_tasks.points * share / 100` (completion-pinned owners for certified tasks; current owners for open tasks) across all eligible non-cancelled official tasks. Team task & evidence denominators count each official task once using actual team workload (not an average of student percentages).
  - Evidence credit is capped once per `(taskId, studentId)` allocation when currently eligible verified evidence (`ei.state = 'verified'`, `er.decision = 'verified'`, `ev.task_certification = t.certification`, `(t.reopened_at is null or er.reviewed_at >= t.reopened_at)`) is selected in the latest completion submission (`task_completion_evidence`) of a certified task and attributes that student in `ei.contributors`. Multiple files or uploads never multiply credit.
  - Immutable `progress_snapshots` (`0014_progress_tracking.sql`) record state changes deduplicated by SHA-256 fingerprint.
  - **Visibility:** Active team members (both regular members and Team Leaders) see their own detailed progress, internal teammate progress & contributions, and a minimal read-only **Other Teams Progress** list (`teamName`, `projectTitle`, overall % / provisional / N/A only — no member or component breakdowns). Mentors see detailed progress for assigned teams + Other Teams overall progress; Admin sees institutional read-only monitoring.

- **Phase 03.9.1 — Runtime Bug Fixes, Realistic Demo Data & Integration Stabilization:**
  - Fixed PostgreSQL/PGlite `operator does not exist: uuid = text` (`42883`) in `taskService.js`, `evidenceService.js`, `dashboardService.js`, and `teamService.js` where `$N::text` inside `jsonb_build_object` forced `$N` parameter typing to `text` against `uuid` columns; replaced with `$N::uuid::text` / `$N::uuid`.
  - Verified graceful HTTP `200` empty-state handling across unassigned, forming-team, finalized-without-project, and empty-approved-project student/mentor/admin workspaces.
  - Added idempotent, development-only `npm run seed:demo` (`server/src/demoSeed.js`, `scripts/seedDemo.mjs`) blocked when `NODE_ENV=production` or `DATABASE_URL` is set, preserving existing user-created accounts and teams while seeding 3 full teams (`Team Alpha`, `Team Nexus`, `Team Innovators`), 24 official tasks, 18 evidence items with private storage files, 9 milestones, 9 meetings, notifications, and progress snapshots.

- **Phase 03.9.2 — Workflow Simplification & Professional UI Refinement:**
  - `0015_workflow_simplification.sql` makes `meeting_requests` schedule/mode columns nullable and adds `reason` for reason-only student meeting requests; prevents duplicate pending requests and keeps mentor scheduling/Present-Absent attendance/optional Meeting Notes.
  - Student task proposals now require only `title`, `description`, and `owners` (defaulting to the authenticated student, equal-split 100% on approval); student-supplied `points` are ignored (`0`) and only mentors assign official points (`1–10,000`) during approval (`Approve`, `Modify & Approve`, `Request Changes`, `Deny`).
  - Removed active task deadlines, start dates, and overdue task counters/badges from forms, Kanban/list views, dashboards, and progress attention indicators while preserving historical `due_on` values.
  - **Retired Milestones (User Decision):** Standalone Milestones & Planning is retired from active sidebar navigation, Admin tabs, dashboard cards, and mutations (`POST /api/v1/milestones/:projectId/actions` returns `410 FEATURE_RETIRED`), with `/student/milestones*`, `/mentor/milestones*`, and `/admin/milestones*` redirecting cleanly to task/project workspaces; historical tables and read-only `GET` queries remain intact.
  - **Progress Calculation:** Confirmed Phase 03.9 `progress-v1` 40/40/20 formula has no milestone or deadline weight dependency; weights and calculations remain unchanged.

- **Phase 03.10 — Complete Final Project Submission Ecosystem (32 Features):**
  - `0016_final_project_submission.sql` establishes `projexa.final_submissions`, `projexa.final_submission_requirements`, `projexa.final_submission_files`, immutable `projexa.final_submission_versions`, `projexa.final_submission_version_files`, `projexa.final_submission_reviews`, and the `'final_submission'` notification category.
  - **Eligibility & Authority:** Any active team member (regular member or Team Leader) of an approved project can edit the shared draft, upload files, submit, resubmit, and submit improved versions after approval at any progress percentage (no 100% progress, task, evidence, or attendance gate).
  - **Default & Custom Requirements:** Three default mandatory items (`Final Project Report` PDF/DOCX, `Final Project Presentation` PPTX/PDF, `Source Code Repository Link` HTTPS) are initialized idempotently per project and cannot be removed; mentors can add, edit, or retire custom required/optional document requirements.
  - **Mentor Review & Post-Approval Behaviour:** Only the assigned mentor can `Approve Submission` or `Request Corrections` (Admin is strictly read-only). Final approval preserves immutable submitted/approved versions and does not lock tasks, evidence, meetings, or draft editing, nor does it alter `progress-v1` calculations.

- **Phase 04 — Complete Mentor Workspace (43 Features):**
  - `0017_mentor_profiles.sql` adds `projexa.mentor_profiles` for mentor-editable professional fields (designation, qualifications, technical expertise, specialization, teaching/industry experience, bio, contact details, GitHub/LinkedIn URLs, and optional private avatar) while protecting Admin-managed official institutional details.
  - **Assigned Student Mentor Profile Access:** `GET /api/v1/student/team/mentor/profile` and `GET /api/v1/mentors/:id/profile` enforce active team/invitation assignment relationships and exclude private account/auth metadata.
  - **Student Directory Eligibility Reasons:** `studentDirectory.js` computes backend-derived `eligibilityLabel`, `ineligibilityReason`, and `ineligibilityReasons` (e.g., `Batch not eligible for this session`, `Department not eligible for this session`, `Already in a team`, `Invitation pending`) without using profile completion, skills, or preferences as restrictions.
  - **Centralized Dashboard Review Queue & Team Monitoring:** `getMentorDashboard` separates `pendingProjectProposalReviews` and `pendingProjectModificationReviews`; `MentorDashboardPage` presents an 8-category **Pending Reviews** queue with `?tab=` / `?filter=` deep links and an `All caught up` state. `GET /api/v1/mentor/teams/:id/monitoring` and `MentorTeamsPage` provide team search/filters and a detailed monitoring modal backed by `progress-v1`.
  - **PDF & Excel Report Exports:** `mentorReportService.js` and `reportFormats.js` (`pdfkit` + `exceljs`) generate authenticated, on-demand `student`, `team`, `attendance`, and `project` reports in PDF and XLSX with `N/A` preservation, formula-injection protection, Mentor/assigned-team scope enforcement, and `audit_events` logging.

- **Phase 05 — Complete Admin Workspace (80 Features):**
  - `0018_admin_workspace.sql` adds `projexa.academic_departments`, `projexa.academic_batches`, `projexa.academic_semesters`, `projexa.team_mentor_history`, `profiles.department` / `profiles.last_login_at`, `academic_sessions.eligible_departments` / `eligible_semesters` / `archived_at` / `archived_by` / `archive_reason`, and updates `projexa.student_matches_session(s, dept, batch_code, sem default null)`.
  - **Academic Sessions & Classifications:** Supports multiple concurrent active sessions (`draft`, `active`, `closed` [archived]), session conflict detection, eligibility previews, and safe institutional classification management (preventing deactivation when referenced by active sessions or active student academics).
  - **Account & Team Administration:** Supports mentor bulk CSV registration (`/api/v1/admin/mentor-import/*`), Admin-initiated temporary password resets, official info edits, last-active-Admin and mentor-assigned-team deactivation guards, Admin-assisted consent-based team formation (`createTeamAsAdmin` sending invitations), and atomic mentor assignment/reassignment (`team_mentor_history` + notifications).
  - **Institutional Dashboard, Workload, Audit & Reports:** `GET /api/v1/admin/dashboard` aggregates non-averaged `progress-v1` metrics; `GET /api/v1/admin/mentors/workload` computes 8-category pending review counts; `GET /api/v1/admin/audit/logs` provides server-side search/filter/pagination + PDF/XLSX export; `/api/v1/admin/reports/*` serves 6 on-demand PDF/XLSX reports (`institutional`, `mentor-workload`, `student`, `team`, `attendance`, `project`).
  - **Session Archival & Read-Only Protection:** Closure preview blocks unresolved proposals, task proposals/completions, evidence reviews, meeting requests, attendance, final submissions, or pending team invitations; atomic archival locks archived sessions against mutations via `adminSessionGuard.js` across teams, projects, tasks, evidence, meetings, and final submissions while preserving historical read access.

- **Phase 06 — Final Integration and Stabilization:**
  - **Transaction-Aware Password Reset:** `adminResetPassword` executes atomically inside `store.transaction` (`createLocalIdentity.setPassword` accepts `tx` so local PGlite avoids self-deadlocks, while hosted Supabase Auth calls roll back DB state if `updateUserById` fails).
  - **Multi-Session Dashboard Precedence:** `dashboardService.js` orders active academic session memberships/invitations ahead of archived sessions.
  - **Immutable Evidence Attribution & Event-Driven History:** `progressService.js` attributes verified evidence from immutable `evidence_versions.body->'contributors'`, and `safeRecordTeamSnapshot` records deduplicated `progress_snapshots` post-commit across task, evidence, attendance, and team membership mutations.
  - **UI & Route Hygiene:** Removed remaining retired task `overdue` badges in `TaskWorkspacePage.tsx` and retired milestone prose in `ProgressWorkspacePage.tsx`; registered `/admin/audit` alongside `/admin/settings`.

- **Phase 07 — Comprehensive Testing, Security & Release Readiness:**
  - Verified all 7 finalized viewports (`1920x1080`, `1536x864`, `1366x768`, `1280x720`, `768x1024`, `390x844`, `360x640`) across 23 Student/Mentor/Admin routes (`161/161` checks passed, `0` overflows) and `@axe-core/playwright` WCAG 2.2 AA (`0` critical/serious violations) via `client/tests/phase07.browser.mjs`.
  - Fixed `rollup` `EOVERRIDE` conflict in `package.json` and documented production dependency audit (`exceljs` export-only mitigation) and hosted Supabase verification boundary in `docs/PHASE_07_TEST_REPORT.md`.
