# PROJEXA Demo & Manual Testing Guide

## 1. Seeding Realistic Development Demo Data

> **Important:** Stop any running `npm run dev` (`node scripts/dev.mjs`) process before running `npm run seed:demo` so PGlite does not hold a file lock on `.local-dev/pgdata`.

```powershell
npm run seed:demo
```

- **Safety:** Refuses to run if `NODE_ENV=production` or `DATABASE_URL` is set.
- **Idempotency & Preservation:** Safe to run repeatedly; preserves existing user-created accounts, passwords, and custom teams.

## 2. Starting the Application

```powershell
cd D:\projexa-rebuild
$env:PORT='5055'
$env:CLIENT_PORT='5177'
$env:WEB_ORIGIN='http://localhost:5177'
node scripts/dev.mjs
```

- **Frontend URL:** `http://localhost:5177`
- **Backend API URL:** `http://127.0.0.1:5055/api/v1` (health check: `GET /api/v1/health`)

## 3. Verified Demo Credentials

| Role | Email | Password | Notes |
| :--- | :--- | :--- | :--- |
| **Admin** | `admin@projexa.local` | `AdminDev!2026#Change` | Institutional monitoring & accounts |
| **Mentor 1** | `mentor1@projexa.local` | `MentorDev!2026#Change` | Mentors **Team Alpha** & **Team Nexus** |
| **Mentor 2** | `mentor2@projexa.local` | `MentorDev!2026#Change` | Mentors **Team Innovators** |
| **Student (Team Alpha)** | `student3@projexa.local` | `StudentDev!2026#Change` | Kabir Patel — Backend / QA |
| **Student (Team Alpha Leader)** | `student1@projexa.local` | `StudentDev!2026#Change` | Team Leader |
| **Student (Team Nexus)** | `demo.nexus1@projexa.local` | `StudentDev!2026#Change` | Riya Kulkarni (`demo.nexus1..4`) |
| **Student (Team Innovators)** | `demo.innov1@projexa.local` | `StudentDev!2026#Change` | Ishaan Gupta (`demo.innov1..4`) |
| **Unassigned Student** | `demo.unassigned@projexa.local` | `StudentDev!2026#Change` | Nikhil Bansal (empty/unassigned state) |

## 4. Seeded Team & Project Mapping

- **Team Alpha** (`G-101`, Mentor 1, Advanced): *Academic Project Management System* (`student1..4`, pending project modification)
- **Team Nexus** (`G-102`, Mentor 1, Intermediate): *Smart Library Management System* (`demo.nexus1..4`)
- **Team Innovators** (`G-103`, Mentor 2, Early): *Campus Placement Portal* (`demo.innov1..4`)

## 5. Quick Manual Verification Sequence

1. **Student Workspace (`/student/work` as `student3@projexa.local`):** Confirm My To-Do, Team Kanban, Task Proposals (draft/pending/corrections/rejected), Evidence Library, and file download all load cleanly with zero errors.
2. **Student Progress & Milestones (`/student/progress`, `/student/milestones`):** Verify 40/40/20 weighted progress matches Student Dashboard (`75%` for Kabir Patel baseline) and Other Teams Progress shows only high-level team totals.
3. **Mentor Reviews (`/mentor/home`, `/mentor/tasks`, `/mentor/meetings` as `mentor1@projexa.local`):** Inspect pending task proposals, pending project modification, evidence verification queue, and meeting requests.
4. **Admin Oversight (`/admin/teams`, `/admin/projects` as `admin@projexa.local`):** Confirm institution-wide read-only monitoring across all teams, projects, tasks, evidence, meetings, progress, and **Final Submissions**.
5. **Final Submission (`/student/final-submission` as `student3@projexa.local`, `/mentor/final-submissions` as `mentor1@projexa.local`):** Team Alpha has a seeded draft with a sample report and repo link; upload a presentation PDF/PPTX, submit to mentor, add custom requirements or request corrections/approve as Mentor 1, and verify post-approval editing keeps the approved version intact.
6. **Graceful Empty State (`/student/dashboard`, `/student/work` as `demo.unassigned@projexa.local`):** Confirm clean empty-state cards and zero HTTP 500 errors.
7. **Phase 04 Mentor Workspace (`/mentor/profile`, `/mentor/home`, `/mentor/students`, `/mentor/teams` as `mentor1@projexa.local`):** Edit mentor professional fields & upload/remove optional photo (official fields remain read-only); sign in as `student3@projexa.local` on `/student/team` and click **View Mentor Profile**; inspect eligibility reasons on `/mentor/students`; click Pending Reviews links on `/mentor/home`; open **View Team Details** on `/mentor/teams` and download PDF & Excel reports.
8. **Phase 05 Admin Workspace (`/admin/home`, `/admin/sessions`, `/admin/accounts`, `/admin/teams`, `/admin/reports`, `/admin/audit` as `admin@projexa.local`):**
   - Inspect institutional KPIs, non-averaged `progress-v1` distribution, and mentor workload on `/admin/home`.
   - Manage Departments/Batches/Semesters, create/edit/preview eligibility for Academic Sessions, and run Closure Readiness Preview on `/admin/sessions` (do not archive the active demo session if continuing manual testing across student/mentor workspaces).
   - Test Mentor CSV bulk import, official info edit, temporary password reset, and deactivation guards on `/admin/accounts`.
   - Create an Admin-assisted team (consent invitations sent to students), reassign a mentor, and inspect mentor history + 8-category workload on `/admin/teams`.
   - Download all 6 Admin reports (PDF & XLSX) on `/admin/reports` and filter/export Audit Logs on `/admin/audit`.
