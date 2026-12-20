-- PROJEXA v2 Phase 03.4: Complete Project Proposal and Management Ecosystem

create table if not exists projexa.projects (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null unique references projexa.teams(id),
  project_code text unique,
  title text,
  state text not null default 'draft' check (state in ('draft', 'awaiting_review', 'corrections', 'rejected', 'approved')),
  completion_state text,
  approved_version_id uuid,
  pending_version_id uuid,
  open_modification_id uuid,
  created_by uuid not null references projexa.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((state = 'awaiting_review') = (pending_version_id is not null)),
  check (state <> 'approved' or approved_version_id is not null),
  check (open_modification_id is null or approved_version_id is not null)
);

create index if not exists projects_state_activity_idx
  on projexa.projects(state, updated_at desc);

create table if not exists projexa.project_drafts (
  project_id uuid primary key references projexa.projects(id) on delete cascade,
  revision integer not null default 1 check (revision >= 1),
  proposal jsonb not null default '{}'::jsonb check (jsonb_typeof(proposal) = 'object'),
  updated_by uuid not null references projexa.profiles(id),
  updated_at timestamptz not null default now()
);

create table if not exists projexa.project_modifications (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projexa.projects(id) on delete cascade,
  base_version_id uuid not null,
  opened_by uuid not null references projexa.profiles(id),
  reason text not null check (length(btrim(reason)) between 5 and 500),
  state text not null default 'draft' check (state in ('draft', 'awaiting_review', 'corrections', 'rejected', 'approved', 'withdrawn')),
  revision integer not null default 1 check (revision >= 1),
  proposed_proposal jsonb not null default '{}'::jsonb check (jsonb_typeof(proposed_proposal) = 'object'),
  changed_fields text[] not null default '{}',
  submitted_by uuid references projexa.profiles(id),
  submitted_at timestamptz,
  reviewed_by uuid references projexa.profiles(id),
  review_feedback text,
  reviewed_at timestamptz,
  opened_at timestamptz not null default now(),
  resolved_at timestamptz,
  unique (project_id, id)
);

create unique index if not exists one_open_project_modification
  on projexa.project_modifications(project_id)
  where state in ('draft', 'awaiting_review', 'corrections');

create table if not exists projexa.project_versions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projexa.projects(id) on delete cascade,
  modification_id uuid,
  number integer not null check (number > 0),
  proposal jsonb not null check (jsonb_typeof(proposal) = 'object'),
  similar_topics jsonb not null default '[]'::jsonb check (jsonb_typeof(similar_topics) = 'array'),
  group_number text not null,
  team_context jsonb not null check (jsonb_typeof(team_context) = 'object'),
  submitted_by uuid not null references projexa.profiles(id),
  submitted_at timestamptz not null default now(),
  unique (project_id, number),
  unique (project_id, id),
  foreign key (project_id, modification_id) references projexa.project_modifications(project_id, id)
);

alter table projexa.projects
  add foreign key (id, approved_version_id) references projexa.project_versions(project_id, id),
  add foreign key (id, pending_version_id) references projexa.project_versions(project_id, id),
  add foreign key (id, open_modification_id) references projexa.project_modifications(project_id, id);

alter table projexa.project_modifications
  add foreign key (project_id, base_version_id) references projexa.project_versions(project_id, id);

create table if not exists projexa.project_reviews (
  version_id uuid primary key references projexa.project_versions(id),
  reviewer_id uuid not null references projexa.profiles(id),
  decision text not null check (decision in ('approved', 'corrections', 'rejected')),
  feedback text,
  reviewed_at timestamptz not null default now(),
  check (decision = 'approved' or (feedback is not null and length(btrim(feedback)) >= 3))
);

create table if not exists projexa.project_documents (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projexa.projects(id) on delete cascade,
  object_key text not null unique,
  content_type text not null check (
    content_type in (
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'image/png',
      'image/jpeg'
    )
  ),
  bytes integer not null check (bytes between 1 and 10485760),
  filename text not null check (length(btrim(filename)) between 1 and 160),
  state text not null default 'pending' check (state in ('pending', 'ready', 'abandoned', 'purged')),
  uploaded_by uuid not null references projexa.profiles(id),
  created_at timestamptz not null default now(),
  ready_at timestamptz,
  unique (project_id, id),
  check (state <> 'ready' or ready_at is not null)
);

create table if not exists projexa.project_draft_files (
  project_id uuid not null references projexa.project_drafts(project_id) on delete cascade,
  document_id uuid not null,
  primary key (project_id, document_id),
  foreign key (project_id, document_id) references projexa.project_documents(project_id, id)
);

create table if not exists projexa.project_version_files (
  project_id uuid not null,
  version_id uuid not null,
  document_id uuid not null,
  primary key (version_id, document_id),
  foreign key (project_id, version_id) references projexa.project_versions(project_id, id),
  foreign key (project_id, document_id) references projexa.project_documents(project_id, id)
);

create or replace function projexa.reject_proposal_history_change()
returns trigger
language plpgsql
as $$
begin
  raise exception 'Submitted proposal history is immutable' using errcode = '55000';
end;
$$;

drop trigger if exists immutable_proposal on projexa.project_versions;
create trigger immutable_proposal
  before update or delete on projexa.project_versions
  for each row execute function projexa.reject_proposal_history_change();

drop trigger if exists immutable_proposal_files on projexa.project_version_files;
create trigger immutable_proposal_files
  before update or delete on projexa.project_version_files
  for each row execute function projexa.reject_proposal_history_change();

drop trigger if exists immutable_proposal_review on projexa.project_reviews;
create trigger immutable_proposal_review
  before update or delete on projexa.project_reviews
  for each row execute function projexa.reject_proposal_history_change();

alter table projexa.workflow_events
  add column if not exists project_id uuid references projexa.projects(id) on delete set null;

create index if not exists workflow_project_history_idx
  on projexa.workflow_events(project_id, created_at desc)
  where project_id is not null;

-- Add 'project' category to notifications
alter table projexa.notifications
  drop constraint if exists notifications_category_check;

alter table projexa.notifications
  add constraint notifications_category_check
  check (category in ('team', 'student_requests', 'account', 'academic_updates', 'project'));
