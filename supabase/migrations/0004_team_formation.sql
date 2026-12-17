-- PROJEXA v2 Phase 03.3: Mentor-led, consent-based team formation schema

create table if not exists projexa.teams (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references projexa.academic_sessions(id),
  name text not null check (length(btrim(name)) between 2 and 80),
  state text not null default 'forming' check (state in ('forming', 'approved', 'rejected')),
  mentor_id uuid not null references projexa.profiles(id),
  leader_id uuid references projexa.profiles(id),
  group_number text check (group_number ~ '^[A-Z0-9][A-Z0-9-]{0,15}$'),
  finalized_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, session_id),
  unique (session_id, group_number),
  constraint teams_approved_requires_leader_and_group check (
    state <> 'approved' or (leader_id is not null and group_number is not null)
  )
);

create index if not exists teams_session_state_idx on projexa.teams(session_id, state);
create index if not exists teams_mentor_state_idx on projexa.teams(mentor_id, state);

create table if not exists projexa.team_invitations (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references projexa.teams(id) on delete cascade,
  session_id uuid not null,
  inviter_id uuid not null references projexa.profiles(id),
  student_id uuid not null references projexa.profiles(id),
  state text not null default 'pending' check (state in ('pending', 'accepted', 'declined', 'cancelled', 'expired')),
  leadership_willingness text check (
    leadership_willingness is null or leadership_willingness in ('yes', 'no', 'maybe')
  ),
  preferred_responsibilities text[] not null default '{}',
  assigned_responsibilities jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  expires_at timestamptz not null default (now() + interval '14 days'),
  foreign key (team_id, session_id) references projexa.teams(id, session_id),
  check (inviter_id <> student_id)
);

create unique index if not exists invitations_one_pending_per_team
  on projexa.team_invitations(team_id, student_id)
  where state = 'pending';

create unique index if not exists invitations_one_accepted_per_session
  on projexa.team_invitations(session_id, student_id)
  where state = 'accepted';

create index if not exists invitations_student_inbox_idx
  on projexa.team_invitations(student_id, state, created_at desc);

create table if not exists projexa.team_memberships (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null,
  session_id uuid not null,
  student_id uuid not null references projexa.profiles(id),
  slot smallint not null check (slot between 1 and 4),
  responsibilities jsonb not null default '[]'::jsonb check (
    jsonb_typeof(responsibilities) = 'array' and jsonb_array_length(responsibilities) <= 12
  ),
  joined_at timestamptz not null default now(),
  ended_at timestamptz,
  foreign key (team_id, session_id) references projexa.teams(id, session_id)
);

create unique index if not exists membership_one_session
  on projexa.team_memberships(session_id, student_id)
  where ended_at is null;

create unique index if not exists membership_slot_capacity
  on projexa.team_memberships(team_id, slot)
  where ended_at is null;

create index if not exists memberships_history_idx
  on projexa.team_memberships(team_id, joined_at);

create table if not exists projexa.workflow_events (
  id bigserial primary key,
  team_id uuid references projexa.teams(id) on delete cascade,
  actor_id uuid references projexa.profiles(id),
  kind text not null,
  summary text not null,
  created_at timestamptz not null default now()
);

create index if not exists workflow_events_team_idx
  on projexa.workflow_events(team_id, created_at desc, id desc);
