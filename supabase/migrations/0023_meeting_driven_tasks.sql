-- PROJEXA: Checkpoint 4 — Meeting-Driven Task Management (additive, preserves 0001-0022 & 0020 history)

alter table projexa.meetings
  add column if not exists outcome text check (outcome is null or outcome in ('held', 'not_held')),
  add column if not exists authorized_reporter_id uuid references projexa.profiles(id),
  add column if not exists next_meeting_id uuid references projexa.meetings(id);

create table if not exists projexa.meeting_reports (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null unique references projexa.meetings(id) on delete cascade,
  team_id uuid not null references projexa.teams(id) on delete cascade,
  author_id uuid not null references projexa.profiles(id),
  state text not null default 'draft' check (state in ('draft', 'submitted', 'changes_requested', 'approved')),
  revision integer not null default 1 check (revision >= 1),
  accomplished_task_ids uuid[] not null default '{}',
  proposed_tasks jsonb not null default '[]'::jsonb check (jsonb_typeof(proposed_tasks) = 'array'),
  meeting_notes text not null default '',
  mentor_feedback text,
  reviewed_by uuid references projexa.profiles(id),
  reviewed_at timestamptz,
  approved_task_ids uuid[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists meeting_reports_team_idx
  on projexa.meeting_reports(team_id, state, updated_at desc);

create table if not exists projexa.meeting_report_versions (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references projexa.meeting_reports(id) on delete cascade,
  version integer not null check (version >= 1),
  actor_id uuid not null references projexa.profiles(id),
  action text not null check (action in ('submitted', 'minor_edit', 'changes_requested', 'approved')),
  payload jsonb not null,
  feedback text,
  created_at timestamptz not null default now(),
  unique (report_id, version)
);

alter table projexa.official_tasks
  add column if not exists source_meeting_id uuid references projexa.meetings(id) on delete set null,
  add column if not exists source_report_task_key text;

create unique index if not exists official_tasks_meeting_report_key_uniq
  on projexa.official_tasks(source_meeting_id, source_report_task_key)
  where source_meeting_id is not null and source_report_task_key is not null;
