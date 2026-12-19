-- Phase 03.9: Complete Individual and Team Progress Ecosystem

create table if not exists projexa.progress_snapshots (
  id uuid primary key default gen_random_uuid(),
  scope text not null check (scope in ('individual', 'team')),
  team_id uuid not null references projexa.teams(id) on delete cascade,
  project_id uuid references projexa.projects(id) on delete cascade,
  student_id uuid references projexa.profiles(id) on delete cascade,
  session_id uuid not null references projexa.academic_sessions(id),
  calculation_version text not null default 'progress-v1',
  fingerprint text not null,
  trigger_event text not null default 'baseline',
  overall_percent numeric(5,2),
  partial_earned numeric(5,2),
  assessable_weight smallint not null check (assessable_weight between 0 and 100),
  calculation_state text not null check (calculation_state in ('complete', 'provisional', 'unavailable')),
  task_earned numeric(10,2) not null default 0,
  task_possible numeric(10,2) not null default 0,
  task_percent numeric(5,2),
  evidence_earned numeric(10,2) not null default 0,
  evidence_possible numeric(10,2) not null default 0,
  evidence_percent numeric(5,2),
  attendance_earned int not null default 0,
  attendance_possible int not null default 0,
  attendance_percent numeric(5,2),
  payload jsonb not null,
  recorded_at timestamptz not null default now(),
  check ((scope = 'team' and student_id is null) or (scope = 'individual' and student_id is not null))
);

create unique index if not exists progress_snapshots_dedup_idx
  on projexa.progress_snapshots(
    scope,
    team_id,
    coalesce(student_id, '00000000-0000-0000-0000-000000000000'::uuid),
    fingerprint
  );

create index if not exists progress_snapshots_lookup_idx
  on projexa.progress_snapshots(team_id, scope, student_id, recorded_at desc);

create or replace function projexa.reject_progress_snapshot_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Progress snapshots are immutable.';
end
$$;

drop trigger if exists progress_snapshots_immutable on projexa.progress_snapshots;
create trigger progress_snapshots_immutable
  before update or delete on projexa.progress_snapshots
  for each row execute function projexa.reject_progress_snapshot_mutation();

-- Supporting indexes for authoritative progress queries
create index if not exists official_tasks_project_state_idx
  on projexa.official_tasks(project_id, state);

create index if not exists task_completion_reviews_task_idx
  on projexa.task_completion_reviews(task_id, created_at desc);

alter table projexa.progress_snapshots enable row level security;
