-- PROJEXA v2 Phase 03.6: Complete Evidence and Deliverables Ecosystem (Option C Combined Flexible Workflow)

create table if not exists projexa.evidence_items (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references projexa.official_tasks(id) on delete cascade,
  project_id uuid not null references projexa.projects(id) on delete cascade,
  creator_id uuid not null references projexa.profiles(id),
  kind text not null default 'individual' check (kind in ('individual', 'collaborative')),
  category text not null default 'Other' check (
    category in (
      'Source Code',
      'UI / UX Design',
      'Documentation',
      'Testing',
      'Research',
      'Database',
      'Deployment',
      'Other'
    )
  ),
  title text not null default '',
  description text not null default '',
  contributors jsonb not null default '[]'::jsonb check (jsonb_typeof(contributors) = 'array'),
  links jsonb not null default '[]'::jsonb check (jsonb_typeof(links) = 'array'),
  state text not null default 'draft' check (
    state in ('draft', 'submitted', 'corrections', 'verified', 'rejected')
  ),
  revision integer not null default 1 check (revision >= 1),
  last_version integer not null default 0 check (last_version >= 0),
  updated_by uuid not null references projexa.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (task_id, id)
);

create index if not exists evidence_items_task_idx
  on projexa.evidence_items(task_id, state, updated_at desc);

create index if not exists evidence_items_project_idx
  on projexa.evidence_items(project_id, state, updated_at desc);

create index if not exists evidence_items_creator_idx
  on projexa.evidence_items(creator_id, updated_at desc);

create table if not exists projexa.evidence_versions (
  id uuid primary key default gen_random_uuid(),
  evidence_id uuid not null references projexa.evidence_items(id) on delete cascade,
  task_id uuid not null references projexa.official_tasks(id) on delete cascade,
  number integer not null check (number > 0),
  task_certification uuid not null references projexa.task_decisions(version_id),
  task_revision integer not null check (task_revision >= 1),
  body jsonb not null check (jsonb_typeof(body) = 'object'),
  submitted_by uuid not null references projexa.profiles(id),
  submitted_at timestamptz not null default now(),
  unique (evidence_id, number),
  unique (evidence_id, id)
);

create index if not exists evidence_versions_task_idx
  on projexa.evidence_versions(task_id, submitted_at desc);

create table if not exists projexa.evidence_files (
  id uuid primary key default gen_random_uuid(),
  evidence_id uuid not null references projexa.evidence_items(id) on delete cascade,
  task_id uuid not null references projexa.official_tasks(id) on delete cascade,
  project_id uuid not null references projexa.projects(id) on delete cascade,
  object_key text not null unique,
  filename text not null check (length(btrim(filename)) between 1 and 160),
  content_type text not null,
  bytes integer not null check (bytes between 1 and 10485760),
  checksum text not null check (length(checksum) = 64),
  uploader_id uuid not null references projexa.profiles(id),
  state text not null default 'pending' check (state in ('pending', 'ready', 'abandoned', 'purged')),
  created_at timestamptz not null default now(),
  ready_at timestamptz,
  unique (evidence_id, id)
);

create index if not exists evidence_files_cleanup_idx
  on projexa.evidence_files(state, created_at);

create index if not exists evidence_files_evidence_idx
  on projexa.evidence_files(evidence_id, checksum);

create table if not exists projexa.evidence_draft_files (
  evidence_id uuid not null,
  file_id uuid not null,
  primary key (evidence_id, file_id),
  foreign key (evidence_id, file_id) references projexa.evidence_files(evidence_id, id) on delete cascade
);

create table if not exists projexa.evidence_version_files (
  evidence_id uuid not null,
  version_id uuid not null,
  file_id uuid not null,
  primary key (version_id, file_id),
  foreign key (evidence_id, version_id) references projexa.evidence_versions(evidence_id, id) on delete cascade,
  foreign key (evidence_id, file_id) references projexa.evidence_files(evidence_id, id)
);

create index if not exists evidence_version_files_file_idx
  on projexa.evidence_version_files(file_id);

create table if not exists projexa.evidence_reviews (
  version_id uuid primary key references projexa.evidence_versions(id),
  reviewer_id uuid not null references projexa.profiles(id),
  decision text not null check (decision in ('verified', 'corrections', 'rejected')),
  reason text,
  feedback text not null default '',
  reviewed_at timestamptz not null default now(),
  check (decision = 'verified' or length(btrim(coalesce(reason, ''))) >= 3)
);

create table if not exists projexa.evidence_reopenings (
  id uuid primary key default gen_random_uuid(),
  version_id uuid not null references projexa.evidence_versions(id),
  actor_id uuid not null references projexa.profiles(id),
  reason text not null check (length(btrim(reason)) >= 3),
  occurred_at timestamptz not null default now()
);

create index if not exists evidence_reopenings_version_idx
  on projexa.evidence_reopenings(version_id);

create table if not exists projexa.task_completion_evidence (
  completion_review_id uuid not null references projexa.task_completion_reviews(id) on delete cascade,
  evidence_version_id uuid not null references projexa.evidence_versions(id),
  primary key (completion_review_id, evidence_version_id)
);

create index if not exists task_completion_evidence_ver_idx
  on projexa.task_completion_evidence(evidence_version_id);

create or replace view projexa.current_task_evidence as
select
  t.id as task_id,
  count(ei.id) filter (where ei.state <> 'draft')::int as submitted_count,
  count(ei.id) filter (where ei.state = 'submitted')::int as pending_count,
  bool_or(
    ei.state = 'verified'
    and ev.task_certification = t.certification
    and er.decision = 'verified'
    and t.state <> 'cancelled'
  ) as eligible,
  bool_or(
    er.decision = 'verified'
    and ev.task_certification <> t.certification
  ) as has_superseded_verified
from projexa.official_tasks t
left join projexa.evidence_items ei on ei.task_id = t.id
left join projexa.evidence_versions ev on ev.evidence_id = ei.id and ev.number = ei.last_version
left join projexa.evidence_reviews er on er.version_id = ev.id
group by t.id;

-- Immutability triggers
drop trigger if exists immutable_evidence_version on projexa.evidence_versions;
create trigger immutable_evidence_version
  before update or delete on projexa.evidence_versions
  for each row execute function projexa.reject_proposal_history_change();

drop trigger if exists immutable_evidence_version_files on projexa.evidence_version_files;
create trigger immutable_evidence_version_files
  before update or delete on projexa.evidence_version_files
  for each row execute function projexa.reject_proposal_history_change();

drop trigger if exists immutable_evidence_review on projexa.evidence_reviews;
create trigger immutable_evidence_review
  before update or delete on projexa.evidence_reviews
  for each row execute function projexa.reject_proposal_history_change();

drop trigger if exists immutable_evidence_reopening on projexa.evidence_reopenings;
create trigger immutable_evidence_reopening
  before update or delete on projexa.evidence_reopenings
  for each row execute function projexa.reject_proposal_history_change();

drop trigger if exists immutable_completion_evidence on projexa.task_completion_evidence;
create trigger immutable_completion_evidence
  before update or delete on projexa.task_completion_evidence
  for each row execute function projexa.reject_proposal_history_change();

-- Add 'evidence' category to notifications
alter table projexa.notifications
  drop constraint if exists notifications_category_check;

alter table projexa.notifications
  add constraint notifications_category_check
  check (category in ('team', 'student_requests', 'account', 'academic_updates', 'project', 'task', 'evidence'));
