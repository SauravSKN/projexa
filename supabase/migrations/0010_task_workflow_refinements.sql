-- PROJEXA v2 Phase 03.5.1: Student-Proposed Task, Mentor Modification/Approval, Completion Review & Reassignment

alter table projexa.task_versions
  add column if not exists parent_version_id uuid references projexa.task_versions(id),
  add column if not exists is_mentor_modified boolean not null default false,
  add column if not exists change_summary text;

alter table projexa.official_tasks
  add column if not exists origin text not null default 'student_proposal'
    check (origin in ('student_proposal', 'mentor_assigned')),
  add column if not exists originator_id uuid references projexa.profiles(id),
  add column if not exists completion_summary text,
  add column if not exists completion_submitted_by uuid references projexa.profiles(id),
  add column if not exists completion_submitted_at timestamptz,
  add column if not exists completion_feedback text,
  add column if not exists completion_reviewed_by uuid references projexa.profiles(id),
  add column if not exists completion_reviewed_at timestamptz,
  add column if not exists completion_certified_at timestamptz,
  add column if not exists needs_reassignment boolean not null default false;

create index if not exists official_tasks_reassignment_idx
  on projexa.official_tasks(project_id)
  where needs_reassignment = true and state <> 'cancelled';

create table if not exists projexa.task_completion_reviews (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references projexa.official_tasks(id) on delete cascade,
  project_id uuid not null references projexa.projects(id) on delete cascade,
  action text not null check (action in ('submitted', 'certified', 'corrections', 'reopened')),
  actor_id uuid not null references projexa.profiles(id),
  summary text,
  feedback text,
  created_at timestamptz not null default now()
);

create index if not exists task_completion_reviews_task_idx
  on projexa.task_completion_reviews(task_id, created_at desc);

drop trigger if exists immutable_task_completion_review on projexa.task_completion_reviews;
create trigger immutable_task_completion_review
  before update or delete on projexa.task_completion_reviews
  for each row execute function projexa.reject_proposal_history_change();
