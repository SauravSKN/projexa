-- Phase 03.10: Complete Final Project Submission Ecosystem (additive, PostgreSQL & PGlite compatible)

alter table projexa.notifications
  drop constraint if exists notifications_category_check;

alter table projexa.notifications
  add constraint notifications_category_check
  check (
    category in (
      'team',
      'student_requests',
      'account',
      'academic_updates',
      'project',
      'task',
      'evidence',
      'milestone',
      'meeting',
      'final_submission'
    )
  );

create table if not exists projexa.final_submissions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null unique references projexa.projects(id) on delete cascade,
  team_id uuid not null references projexa.teams(id) on delete cascade,
  session_id uuid not null references projexa.academic_sessions(id),
  state text not null default 'draft' check (state in ('draft', 'submitted', 'corrections', 'approved')),
  draft_revision integer not null default 1 check (draft_revision >= 1),
  draft_summary text not null default '',
  draft_repository_url text not null default '',
  draft_demo_url text not null default '',
  draft_video_url text not null default '',
  draft_updated_by uuid references projexa.profiles(id),
  draft_updated_at timestamptz not null default now(),
  latest_version_id uuid,
  approved_version_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists final_submissions_team_idx
  on projexa.final_submissions(team_id, state, updated_at desc);

create table if not exists projexa.final_submission_requirements (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references projexa.final_submissions(id) on delete cascade,
  project_id uuid not null references projexa.projects(id) on delete cascade,
  req_key text,
  name text not null check (length(btrim(name)) between 2 and 160),
  instructions text not null default '',
  kind text not null check (kind in ('file', 'link')),
  accepted_formats jsonb not null default '[]'::jsonb check (jsonb_typeof(accepted_formats) = 'array'),
  is_default boolean not null default false,
  is_required boolean not null default true,
  retired_at timestamptz,
  retired_by uuid references projexa.profiles(id),
  position integer not null default 1,
  created_by uuid references projexa.profiles(id),
  updated_by uuid references projexa.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (submission_id, req_key)
);

create index if not exists final_submission_reqs_idx
  on projexa.final_submission_requirements(submission_id, retired_at, position);

create table if not exists projexa.final_submission_files (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references projexa.final_submissions(id) on delete cascade,
  project_id uuid not null references projexa.projects(id) on delete cascade,
  requirement_id uuid references projexa.final_submission_requirements(id) on delete set null,
  object_key text not null unique,
  filename text not null check (length(btrim(filename)) between 1 and 160),
  content_type text not null,
  bytes integer not null check (bytes > 0),
  checksum text not null,
  uploader_id uuid not null references projexa.profiles(id),
  in_draft boolean not null default true,
  created_at timestamptz not null default now(),
  unique (submission_id, id)
);

create index if not exists final_submission_files_draft_idx
  on projexa.final_submission_files(submission_id, in_draft, requirement_id);

create table if not exists projexa.final_submission_versions (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references projexa.final_submissions(id) on delete cascade,
  project_id uuid not null references projexa.projects(id) on delete cascade,
  version_number integer not null check (version_number >= 1),
  submitted_by uuid not null references projexa.profiles(id),
  submitted_at timestamptz not null default now(),
  content_fingerprint text not null,
  project_snapshot jsonb not null check (jsonb_typeof(project_snapshot) = 'object'),
  summary text not null default '',
  repository_url text not null default '',
  demo_url text not null default '',
  video_url text not null default '',
  requirements_snapshot jsonb not null default '[]'::jsonb check (jsonb_typeof(requirements_snapshot) = 'array'),
  progress_snapshot jsonb not null default '{}'::jsonb check (jsonb_typeof(progress_snapshot) = 'object'),
  review_state text not null default 'pending' check (review_state in ('pending', 'corrections', 'approved')),
  unique (submission_id, version_number),
  unique (submission_id, id)
);

create unique index if not exists final_sub_one_pending_version
  on projexa.final_submission_versions(submission_id)
  where review_state = 'pending';

create index if not exists final_sub_versions_list_idx
  on projexa.final_submission_versions(submission_id, version_number desc);

alter table projexa.final_submissions
  add constraint final_submissions_latest_ver_fk
    foreign key (id, latest_version_id) references projexa.final_submission_versions(submission_id, id),
  add constraint final_submissions_approved_ver_fk
    foreign key (id, approved_version_id) references projexa.final_submission_versions(submission_id, id);

create table if not exists projexa.final_submission_version_files (
  version_id uuid not null,
  submission_id uuid not null,
  file_id uuid not null,
  requirement_id uuid references projexa.final_submission_requirements(id) on delete set null,
  requirement_name text not null default 'Additional Document',
  primary key (version_id, file_id),
  foreign key (submission_id, version_id) references projexa.final_submission_versions(submission_id, id) on delete cascade,
  foreign key (submission_id, file_id) references projexa.final_submission_files(submission_id, id)
);

create table if not exists projexa.final_submission_reviews (
  id uuid primary key default gen_random_uuid(),
  version_id uuid not null unique references projexa.final_submission_versions(id) on delete cascade,
  submission_id uuid not null references projexa.final_submissions(id) on delete cascade,
  reviewer_id uuid not null references projexa.profiles(id),
  decision text not null check (decision in ('approved', 'corrections')),
  feedback text not null default '',
  reviewed_at timestamptz not null default now(),
  check (decision = 'approved' or length(btrim(feedback)) >= 3)
);

create or replace function projexa.protect_final_submission_history()
returns trigger
language plpgsql
as $$
begin
  raise exception 'Final submission history records are immutable' using errcode = '55000';
end;
$$;

drop trigger if exists immutable_final_submission_review on projexa.final_submission_reviews;
create trigger immutable_final_submission_review
  before update or delete on projexa.final_submission_reviews
  for each row execute function projexa.protect_final_submission_history();

drop trigger if exists immutable_final_submission_version_files on projexa.final_submission_version_files;
create trigger immutable_final_submission_version_files
  before update or delete on projexa.final_submission_version_files
  for each row execute function projexa.protect_final_submission_history();
