-- PROJEXA v2 Phase 03.5: Complete Task Management, Kanban, Subtasks, Comments & Mentor Certification

create table if not exists projexa.task_proposals (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projexa.projects(id) on delete cascade,
  target_id uuid,
  state text not null default 'draft' check (
    state in ('draft', 'submitted', 'corrections', 'rejected', 'certified', 'cancelled')
  ),
  revision integer not null default 1 check (revision >= 1),
  draft jsonb not null check (jsonb_typeof(draft) = 'object'),
  author uuid not null references projexa.profiles(id),
  updated_at timestamptz not null default now(),
  unique (project_id, id)
);

create unique index if not exists task_one_change
  on projexa.task_proposals(target_id)
  where state in ('draft', 'submitted', 'corrections');

create index if not exists task_review_queue
  on projexa.task_proposals(project_id, state, updated_at desc);

create table if not exists projexa.task_versions (
  id uuid primary key default gen_random_uuid(),
  proposal_id uuid not null references projexa.task_proposals(id) on delete cascade,
  revision integer not null check (revision >= 1),
  body jsonb not null check (jsonb_typeof(body) = 'object'),
  actor uuid not null references projexa.profiles(id),
  created_at timestamptz not null default now(),
  unique (proposal_id, revision)
);

create or replace function projexa.valid_task_allocation(payload jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $allocation$
  select case
    when jsonb_typeof(payload->'owners') = 'array'
      and jsonb_typeof(payload->'points') = 'number'
      and (payload->>'points') ~ '^[0-9]{1,5}$'
    then
      (payload->>'points')::int between 1 and 10000
      and (
        select count(*) between 1 and 4
          and count(distinct o->>'id') = count(*)
          and coalesce(
            sum(
              case
                when (o->>'share') ~ '^[1-9][0-9]{0,2}$' then (o->>'share')::int
                else -1000
              end
            ),
            0
          ) = 100
        from jsonb_array_elements(payload->'owners') o
      )
    else false
  end
$allocation$;

create table if not exists projexa.task_decisions (
  version_id uuid primary key references projexa.task_versions(id),
  actor uuid not null references projexa.profiles(id),
  decision text not null check (decision in ('certified', 'rejected', 'corrections')),
  reason text,
  certified jsonb,
  created_at timestamptz not null default now(),
  check (decision = 'certified' or length(btrim(coalesce(reason, ''))) >= 3),
  check (
    (decision = 'certified' and certified is not null and projexa.valid_task_allocation(certified))
    or (decision <> 'certified' and certified is null)
  )
);

create table if not exists projexa.official_tasks (
  id uuid primary key references projexa.task_proposals(id),
  project_id uuid not null references projexa.projects(id) on delete cascade,
  certification uuid not null unique references projexa.task_decisions(version_id),
  completion_certification uuid references projexa.task_decisions(version_id),
  state text not null default 'todo' check (
    state in ('todo', 'in_progress', 'in_review', 'completed', 'cancelled')
  ),
  position bigint not null default 1,
  revision integer not null default 1 check (revision >= 1),
  milestone_id uuid,
  title text not null,
  due_on date,
  points integer not null check (points between 1 and 10000),
  requires_evidence boolean not null default true,
  task_owners jsonb not null default '[]'::jsonb check (jsonb_typeof(task_owners) = 'array'),
  evidence_owners jsonb not null default '[]'::jsonb check (jsonb_typeof(evidence_owners) = 'array'),
  cancelled_at timestamptz,
  cancelled_by uuid references projexa.profiles(id),
  cancel_reason text,
  reopened_at timestamptz,
  reopened_by uuid references projexa.profiles(id),
  reopen_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, id)
);

alter table projexa.task_proposals
  drop constraint if exists task_proposals_project_id_target_id_fkey;
alter table projexa.task_proposals
  add constraint task_proposals_project_id_target_id_fkey
  foreign key (project_id, target_id) references projexa.official_tasks(project_id, id);

create index if not exists official_board
  on projexa.official_tasks(project_id, state, position, id);

create or replace function projexa.pin_completion_ownership()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.state <> 'completed' then
    new.completion_certification = null;
  elsif tg_op = 'INSERT' then
    new.completion_certification = new.certification;
  elsif old.state <> 'completed' then
    new.completion_certification = new.certification;
  else
    new.completion_certification = old.completion_certification;
  end if;
  return new;
end
$$;

drop trigger if exists pin_completion_ownership on projexa.official_tasks;
create trigger pin_completion_ownership
  before insert or update on projexa.official_tasks
  for each row execute function projexa.pin_completion_ownership();

create table if not exists projexa.task_dependencies (
  project_id uuid not null,
  task_id uuid not null,
  prerequisite uuid not null,
  foreign key (project_id, task_id) references projexa.official_tasks(project_id, id) on delete cascade,
  foreign key (project_id, prerequisite) references projexa.official_tasks(project_id, id) on delete cascade,
  check (task_id <> prerequisite),
  primary key (task_id, prerequisite)
);

create table if not exists projexa.task_subtasks (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references projexa.official_tasks(id) on delete cascade,
  project_id uuid not null references projexa.projects(id) on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 200),
  completed boolean not null default false,
  position integer not null default 1,
  created_by uuid not null references projexa.profiles(id),
  completed_by uuid references projexa.profiles(id),
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists task_subtasks_task_idx
  on projexa.task_subtasks(task_id, position, created_at);

create table if not exists projexa.task_comments (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references projexa.official_tasks(id) on delete cascade,
  project_id uuid not null references projexa.projects(id) on delete cascade,
  author_id uuid not null references projexa.profiles(id),
  body text not null check (length(btrim(body)) between 1 and 2000),
  created_at timestamptz not null default now()
);

create index if not exists task_comments_task_idx
  on projexa.task_comments(task_id, created_at asc);

create table if not exists projexa.personal_todos (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projexa.projects(id) on delete cascade,
  owner_id uuid not null references projexa.profiles(id) on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 160),
  description text not null default '',
  due_date date,
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high', 'urgent')),
  completed boolean not null default false,
  revision integer not null default 1 check (revision >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists personal_todos_owner
  on projexa.personal_todos(owner_id, project_id);

-- Immutable task history triggers
drop trigger if exists immutable_task_version on projexa.task_versions;
create trigger immutable_task_version
  before update or delete on projexa.task_versions
  for each row execute function projexa.reject_proposal_history_change();

drop trigger if exists immutable_task_review on projexa.task_decisions;
create trigger immutable_task_review
  before update or delete on projexa.task_decisions
  for each row execute function projexa.reject_proposal_history_change();

-- Add 'task' category to notifications
alter table projexa.notifications
  drop constraint if exists notifications_category_check;

alter table projexa.notifications
  add constraint notifications_category_check
  check (category in ('team', 'student_requests', 'account', 'academic_updates', 'project', 'task'));

alter table projexa.workflow_events
  add column if not exists reason text,
  add column if not exists details jsonb not null default '{}'::jsonb;

create index if not exists workflow_events_task_idx
  on projexa.workflow_events(project_id, created_at desc)
  where details ? 'taskId';
