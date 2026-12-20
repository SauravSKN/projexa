-- Phase 03.8: Complete Meetings and Attendance Ecosystem

alter table projexa.notifications
  drop constraint if exists notifications_category_check;

alter table projexa.notifications
  add constraint notifications_category_check
  check (category in ('team', 'student_requests', 'account', 'academic_updates', 'project', 'task', 'evidence', 'milestone', 'meeting'));

create table if not exists projexa.meeting_requests (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references projexa.teams(id) on delete cascade,
  project_id uuid references projexa.projects(id) on delete set null,
  milestone_id uuid references projexa.milestones(id) on delete set null,
  requested_by uuid not null references projexa.profiles(id),
  scope text not null check (scope in ('individual', 'team')),
  state text not null default 'pending' check (state in ('pending', 'corrections', 'approved', 'rejected', 'cancelled')),
  revision int not null default 1,
  title text not null,
  agenda text not null default '',
  meeting_date date not null,
  start_time text not null,
  duration_minutes int not null check (duration_minutes >= 10 and duration_minutes <= 480),
  mode text not null check (mode in ('online', 'offline')),
  venue text not null default '',
  instructions text not null default '',
  participant_ids jsonb not null default '[]'::jsonb,
  feedback text,
  reviewed_by uuid references projexa.profiles(id),
  reviewed_at timestamptz,
  official_meeting_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists meeting_requests_team_idx
  on projexa.meeting_requests(team_id, state, created_at desc);

create table if not exists projexa.meeting_request_revisions (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references projexa.meeting_requests(id) on delete cascade,
  revision int not null,
  body jsonb not null,
  actor_id uuid not null references projexa.profiles(id),
  decision text,
  reason text,
  is_mentor_modified boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists meeting_request_revisions_idx
  on projexa.meeting_request_revisions(request_id, revision desc);

create table if not exists projexa.meetings (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references projexa.academic_sessions(id),
  team_id uuid not null references projexa.teams(id) on delete cascade,
  project_id uuid references projexa.projects(id) on delete set null,
  milestone_id uuid references projexa.milestones(id) on delete set null,
  request_id uuid references projexa.meeting_requests(id) on delete set null,
  origin text not null check (origin in ('mentor_created', 'student_requested')),
  organizer_id uuid not null references projexa.profiles(id),
  title text not null,
  agenda text not null default '',
  instructions text not null default '',
  mode text not null check (mode in ('online', 'offline')),
  venue text not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  state text not null default 'scheduled' check (state in ('scheduled', 'completed', 'cancelled')),
  cancellation_reason text,
  cancelled_by uuid references projexa.profiles(id),
  cancelled_at timestamptz,
  completed_by uuid references projexa.profiles(id),
  completed_at timestamptz,
  attendance_finalized_at timestamptz,
  attendance_finalized_by uuid references projexa.profiles(id),
  revision int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (starts_at < ends_at)
);

create index if not exists meetings_team_schedule_idx
  on projexa.meetings(team_id, starts_at desc);

create index if not exists meetings_session_schedule_idx
  on projexa.meetings(session_id, starts_at desc);

create table if not exists projexa.meeting_participants (
  meeting_id uuid not null references projexa.meetings(id) on delete cascade,
  student_id uuid not null references projexa.profiles(id),
  added_by uuid references projexa.profiles(id),
  removed_at timestamptz,
  removed_reason text,
  primary key (meeting_id, student_id)
);

create index if not exists meeting_participants_student_idx
  on projexa.meeting_participants(student_id, meeting_id);

create table if not exists projexa.meeting_schedule_history (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null references projexa.meetings(id) on delete cascade,
  actor_id uuid not null references projexa.profiles(id),
  change_type text not null,
  before_value jsonb,
  after_value jsonb,
  reason text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists meeting_schedule_history_idx
  on projexa.meeting_schedule_history(meeting_id, created_at desc);

create table if not exists projexa.meeting_attendance (
  meeting_id uuid not null,
  student_id uuid not null,
  status text not null check (status in ('present', 'absent')),
  remarks text not null default '',
  recorded_by uuid not null references projexa.profiles(id),
  recorded_at timestamptz not null default now(),
  revision int not null default 1,
  primary key (meeting_id, student_id),
  foreign key (meeting_id, student_id) references projexa.meeting_participants(meeting_id, student_id) on delete cascade
);

create table if not exists projexa.attendance_history (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null,
  student_id uuid not null,
  previous_status text,
  new_status text not null check (new_status in ('present', 'absent')),
  actor_id uuid not null references projexa.profiles(id),
  reason text not null,
  remarks text not null default '',
  correction_request_id uuid,
  created_at timestamptz not null default now(),
  foreign key (meeting_id, student_id) references projexa.meeting_participants(meeting_id, student_id) on delete cascade
);

create index if not exists attendance_history_idx
  on projexa.attendance_history(meeting_id, student_id, created_at desc);

create table if not exists projexa.attendance_correction_requests (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null,
  student_id uuid not null,
  previous_status text not null check (previous_status in ('present', 'absent')),
  requested_status text not null check (requested_status in ('present', 'absent')),
  attendance_revision int not null,
  reason text not null,
  state text not null default 'pending' check (state in ('pending', 'approved', 'rejected')),
  reviewer_id uuid references projexa.profiles(id),
  decision_reason text,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  foreign key (meeting_id, student_id) references projexa.meeting_participants(meeting_id, student_id) on delete cascade
);

create unique index if not exists attendance_one_pending_correction_idx
  on projexa.attendance_correction_requests(meeting_id, student_id)
  where state = 'pending';

create table if not exists projexa.meeting_journals (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null unique references projexa.meetings(id) on delete cascade,
  author_id uuid not null references projexa.profiles(id),
  discussion_summary text not null default '',
  mentor_feedback text not null default '',
  decisions_made text not null default '',
  next_meeting_suggestion text not null default '',
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists projexa.meeting_journal_versions (
  id uuid primary key default gen_random_uuid(),
  journal_id uuid not null references projexa.meeting_journals(id) on delete cascade,
  version int not null,
  discussion_summary text not null default '',
  mentor_feedback text not null default '',
  decisions_made text not null default '',
  next_meeting_suggestion text not null default '',
  change_reason text not null default '',
  actor_id uuid not null references projexa.profiles(id),
  created_at timestamptz not null default now(),
  unique (journal_id, version)
);

create table if not exists projexa.student_meeting_notes (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null references projexa.meetings(id) on delete cascade,
  student_id uuid not null references projexa.profiles(id),
  content text not null default '',
  updated_at timestamptz not null default now(),
  unique (meeting_id, student_id)
);

create table if not exists projexa.meeting_action_items (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null references projexa.meetings(id) on delete cascade,
  title text not null,
  description text not null default '',
  assignee_ids jsonb not null default '[]'::jsonb,
  due_on date,
  milestone_id uuid references projexa.milestones(id) on delete set null,
  task_proposal_id uuid unique references projexa.task_proposals(id) on delete set null,
  created_by uuid not null references projexa.profiles(id),
  created_at timestamptz not null default now()
);

create index if not exists meeting_action_items_idx
  on projexa.meeting_action_items(meeting_id, created_at asc);

create table if not exists projexa.meeting_attachments (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null references projexa.meetings(id) on delete cascade,
  uploaded_by uuid not null references projexa.profiles(id),
  original_name text not null,
  mime_type text not null,
  size_bytes int not null,
  sha256 text not null,
  storage_key text not null unique,
  created_at timestamptz not null default now()
);

create index if not exists meeting_attachments_idx
  on projexa.meeting_attachments(meeting_id, created_at desc);

create or replace view projexa.attendance_inputs as
select
  m.id as meeting_id,
  p.student_id,
  m.team_id,
  m.session_id,
  m.state as meeting_state,
  m.ends_at,
  coalesce(a.status, 'unrecorded') as status,
  (m.state = 'completed' and p.removed_at is null and a.status in ('present', 'absent')) is true as eligible_record,
  exists(
    select 1 from projexa.attendance_correction_requests r
    where r.meeting_id = m.id and r.student_id = p.student_id and r.state = 'pending'
  ) as has_pending_correction
from projexa.meetings m
join projexa.meeting_participants p on p.meeting_id = m.id
left join projexa.meeting_attendance a on a.meeting_id = m.id and a.student_id = p.student_id;

-- Row-level security for meeting and attendance tables
alter table projexa.meeting_requests enable row level security;
alter table projexa.meeting_request_revisions enable row level security;
alter table projexa.meetings enable row level security;
alter table projexa.meeting_participants enable row level security;
alter table projexa.meeting_schedule_history enable row level security;
alter table projexa.meeting_attendance enable row level security;
alter table projexa.attendance_history enable row level security;
alter table projexa.attendance_correction_requests enable row level security;
alter table projexa.meeting_journals enable row level security;
alter table projexa.meeting_journal_versions enable row level security;
alter table projexa.student_meeting_notes enable row level security;
alter table projexa.meeting_action_items enable row level security;
alter table projexa.meeting_attachments enable row level security;
