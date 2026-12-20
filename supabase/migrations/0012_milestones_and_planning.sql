-- PROJEXA v2 Phase 03.7: Complete Milestones and Planning Ecosystem (Option C Combined Milestone Planning)

create table if not exists projexa.milestone_proposals (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projexa.projects(id) on delete cascade,
  target_milestone_id uuid,
  origin text not null default 'student_proposal' check (origin in ('student_proposal', 'mentor_created')),
  state text not null default 'draft' check (
    state in ('draft', 'submitted', 'corrections', 'approved', 'rejected', 'cancelled')
  ),
  revision integer not null default 1 check (revision >= 1),
  draft jsonb not null check (jsonb_typeof(draft) = 'object'),
  reason text,
  author_id uuid not null references projexa.profiles(id),
  updated_at timestamptz not null default now(),
  unique (project_id, id)
);

create unique index if not exists milestone_one_open_mod
  on projexa.milestone_proposals(target_milestone_id)
  where target_milestone_id is not null and state in ('draft', 'submitted', 'corrections');

create index if not exists milestone_proposals_queue_idx
  on projexa.milestone_proposals(project_id, state, updated_at desc);

create table if not exists projexa.milestone_proposal_versions (
  id uuid primary key default gen_random_uuid(),
  proposal_id uuid not null references projexa.milestone_proposals(id) on delete cascade,
  revision integer not null check (revision >= 1),
  body jsonb not null check (jsonb_typeof(body) = 'object'),
  actor_id uuid not null references projexa.profiles(id),
  parent_version_id uuid references projexa.milestone_proposal_versions(id),
  is_mentor_modified boolean not null default false,
  change_summary text,
  created_at timestamptz not null default now(),
  unique (proposal_id, revision)
);

create table if not exists projexa.milestone_proposal_decisions (
  version_id uuid primary key references projexa.milestone_proposal_versions(id),
  actor_id uuid not null references projexa.profiles(id),
  decision text not null check (decision in ('approved', 'corrections', 'rejected')),
  reason text,
  approved jsonb,
  created_at timestamptz not null default now(),
  check (decision = 'approved' or length(btrim(coalesce(reason, ''))) >= 3)
);

create table if not exists projexa.milestones (
  id uuid primary key references projexa.milestone_proposals(id),
  project_id uuid not null references projexa.projects(id) on delete cascade,
  approved_version_id uuid not null references projexa.milestone_proposal_versions(id),
  origin text not null default 'student_proposal' check (origin in ('student_proposal', 'mentor_created')),
  originator_id uuid not null references projexa.profiles(id),
  title text not null check (length(btrim(title)) between 2 and 160),
  description text not null default '',
  outcomes text not null default '',
  starts_on date,
  due_on date,
  position integer not null default 1 check (position >= 1),
  state text not null default 'upcoming' check (
    state in ('upcoming', 'in_progress', 'in_review', 'corrections', 'completed', 'reopened')
  ),
  needs_reassessment boolean not null default false,
  revision integer not null default 1 check (revision >= 1),
  completed_at timestamptz,
  completed_by uuid references projexa.profiles(id),
  reopened_at timestamptz,
  reopened_by uuid references projexa.profiles(id),
  reopen_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, id),
  check (starts_on is null or due_on is null or starts_on <= due_on)
);

alter table projexa.milestone_proposals
  drop constraint if exists milestone_proposals_target_fk;
alter table projexa.milestone_proposals
  add constraint milestone_proposals_target_fk
  foreign key (project_id, target_milestone_id) references projexa.milestones(project_id, id);

alter table projexa.official_tasks
  drop constraint if exists official_tasks_milestone_fk;
alter table projexa.official_tasks
  add constraint official_tasks_milestone_fk
  foreign key (milestone_id) references projexa.milestones(id) on delete set null;

create index if not exists milestone_project_position_idx
  on projexa.milestones(project_id, position, id);

create table if not exists projexa.milestone_tasks (
  project_id uuid not null,
  milestone_id uuid not null,
  task_id uuid not null unique,
  primary key (milestone_id, task_id),
  foreign key (project_id, milestone_id) references projexa.milestones(project_id, id) on delete cascade,
  foreign key (project_id, task_id) references projexa.official_tasks(project_id, id) on delete cascade
);

create table if not exists projexa.milestone_dependencies (
  project_id uuid not null,
  milestone_id uuid not null,
  prerequisite_id uuid not null,
  primary key (milestone_id, prerequisite_id),
  check (milestone_id <> prerequisite_id),
  foreign key (project_id, milestone_id) references projexa.milestones(project_id, id) on delete cascade,
  foreign key (project_id, prerequisite_id) references projexa.milestones(project_id, id) on delete cascade
);

create table if not exists projexa.milestone_completion_submissions (
  id uuid primary key default gen_random_uuid(),
  milestone_id uuid not null references projexa.milestones(id) on delete cascade,
  project_id uuid not null references projexa.projects(id) on delete cascade,
  approved_version_id uuid not null references projexa.milestone_proposal_versions(id),
  submitted_by uuid not null references projexa.profiles(id),
  summary text not null check (length(btrim(summary)) >= 3),
  outcomes_achieved text not null default '',
  limitations text not null default '',
  task_certifications jsonb not null default '[]'::jsonb check (jsonb_typeof(task_certifications) = 'array'),
  evidence_versions jsonb not null default '[]'::jsonb check (jsonb_typeof(evidence_versions) = 'array'),
  submitted_at timestamptz not null default now()
);

create index if not exists milestone_comp_sub_idx
  on projexa.milestone_completion_submissions(milestone_id, submitted_at desc);

create table if not exists projexa.milestone_completion_reviews (
  submission_id uuid primary key references projexa.milestone_completion_submissions(id),
  reviewer_id uuid not null references projexa.profiles(id),
  decision text not null check (decision in ('approved', 'corrections')),
  feedback text,
  reviewed_at timestamptz not null default now(),
  check (decision = 'approved' or length(btrim(coalesce(feedback, ''))) >= 3)
);

create table if not exists projexa.milestone_extension_requests (
  id uuid primary key default gen_random_uuid(),
  milestone_id uuid not null references projexa.milestones(id) on delete cascade,
  project_id uuid not null references projexa.projects(id) on delete cascade,
  current_due_on date,
  requested_due_on date not null,
  approved_due_on date,
  reason text not null check (length(btrim(reason)) >= 3),
  state text not null default 'pending' check (state in ('pending', 'approved', 'corrections', 'rejected')),
  requested_by uuid not null references projexa.profiles(id),
  reviewed_by uuid references projexa.profiles(id),
  decision_reason text,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);

create unique index if not exists milestone_one_pending_extension
  on projexa.milestone_extension_requests(milestone_id)
  where state = 'pending';

create table if not exists projexa.milestone_link_history (
  id uuid primary key default gen_random_uuid(),
  milestone_id uuid not null references projexa.milestones(id) on delete cascade,
  project_id uuid not null references projexa.projects(id) on delete cascade,
  action text not null check (
    action in ('task_linked', 'task_removed', 'dependency_added', 'dependency_removed', 'reordered', 'reopened', 'reassessment_flagged')
  ),
  target_id uuid,
  actor_id uuid not null references projexa.profiles(id),
  reason text,
  created_at timestamptz not null default now()
);

-- Immutability triggers
drop trigger if exists immutable_milestone_proposal_version on projexa.milestone_proposal_versions;
create trigger immutable_milestone_proposal_version
  before update or delete on projexa.milestone_proposal_versions
  for each row execute function projexa.reject_proposal_history_change();

drop trigger if exists immutable_milestone_proposal_decision on projexa.milestone_proposal_decisions;
create trigger immutable_milestone_proposal_decision
  before update or delete on projexa.milestone_proposal_decisions
  for each row execute function projexa.reject_proposal_history_change();

drop trigger if exists immutable_milestone_comp_sub on projexa.milestone_completion_submissions;
create trigger immutable_milestone_comp_sub
  before update or delete on projexa.milestone_completion_submissions
  for each row execute function projexa.reject_proposal_history_change();

drop trigger if exists immutable_milestone_comp_rev on projexa.milestone_completion_reviews;
create trigger immutable_milestone_comp_rev
  before update or delete on projexa.milestone_completion_reviews
  for each row execute function projexa.reject_proposal_history_change();

drop trigger if exists immutable_milestone_link_history on projexa.milestone_link_history;
create trigger immutable_milestone_link_history
  before update or delete on projexa.milestone_link_history
  for each row execute function projexa.reject_proposal_history_change();

-- Add 'milestone' category to notifications
alter table projexa.notifications
  drop constraint if exists notifications_category_check;

alter table projexa.notifications
  add constraint notifications_category_check
  check (category in ('team', 'student_requests', 'account', 'academic_updates', 'project', 'task', 'evidence', 'milestone'));

-- Phase 03.6 regression fix: task reopening invalidates prior evidence verification eligibility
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
    and (t.reopened_at is null or er.reviewed_at >= t.reopened_at)
  ) as eligible,
  bool_or(
    er.decision = 'verified'
    and (
      ev.task_certification <> t.certification
      or (t.reopened_at is not null and er.reviewed_at < t.reopened_at)
    )
  ) as has_superseded_verified
from projexa.official_tasks t
left join projexa.evidence_items ei on ei.task_id = t.id
left join projexa.evidence_versions ev on ev.evidence_id = ei.id and ev.number = ei.last_version
left join projexa.evidence_reviews er on er.version_id = ev.id
group by t.id;
