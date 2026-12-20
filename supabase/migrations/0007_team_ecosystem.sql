-- PROJEXA v2 Phase 03.3.2: Complete Team Management Ecosystem schema extensions

-- 1. Extend append-only audit_events for team management and role context
alter table projexa.audit_events
  add column if not exists team_id uuid references projexa.teams(id) on delete set null,
  add column if not exists actor_role text;

create index if not exists audit_events_team_idx
  on projexa.audit_events(team_id, created_at desc);

create index if not exists audit_events_action_idx
  on projexa.audit_events(action, created_at desc);

-- 2. General responsibility preferences on student_profiles (separate from team-specific & official)
alter table projexa.student_profiles
  add column if not exists preferred_responsibilities text[] not null default '{}';

-- 3. Invitation resend reminder cooldown tracking
alter table projexa.team_invitations
  add column if not exists last_reminded_at timestamptz;

-- 4. Student team requests (responsibility change & leave team)
create table if not exists projexa.team_requests (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references projexa.teams(id) on delete cascade,
  session_id uuid not null references projexa.academic_sessions(id),
  student_id uuid not null references projexa.profiles(id) on delete cascade,
  request_type text not null check (request_type in ('responsibility_change', 'leave_team')),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  current_responsibilities jsonb not null default '[]'::jsonb,
  requested_responsibilities jsonb not null default '[]'::jsonb,
  reason text not null check (length(btrim(reason)) between 5 and 500),
  decision_reason text,
  decided_by uuid references projexa.profiles(id),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);

create unique index if not exists team_requests_one_pending_per_student_type
  on projexa.team_requests(team_id, student_id, request_type)
  where status = 'pending';

create index if not exists team_requests_team_idx
  on projexa.team_requests(team_id, status, created_at desc);

create index if not exists team_requests_student_idx
  on projexa.team_requests(student_id, created_at desc);

-- 5. Notification categories and server-assigned priority indicators
alter table projexa.notifications
  add column if not exists category text not null default 'team'
    check (category in ('team', 'student_requests', 'account', 'academic_updates')),
  add column if not exists priority text not null default 'normal'
    check (priority in ('normal', 'important', 'urgent'));

update projexa.notifications
set
  category = case
    when event_type like 'ACCOUNT_%' then 'account'
    when event_type like 'ACADEMIC_%' then 'academic_updates'
    when event_type like 'TEAM_REQUEST_%' then 'student_requests'
    else 'team'
  end,
  priority = case
    when event_type in ('TEAM_MEMBER_REMOVED', 'TEAM_INCOMPLETE', 'ACCOUNT_DEACTIVATED') then 'urgent'
    when event_type in (
      'TEAM_INVITATION_SENT',
      'TEAM_INVITATION_REMINDER',
      'TEAM_FINALIZED',
      'TEAM_LEADER_APPOINTED',
      'TEAM_LEADER_REASSIGNED',
      'TEAM_REQUEST_SUBMITTED',
      'TEAM_REQUEST_APPROVED',
      'TEAM_REQUEST_REJECTED'
    ) then 'important'
    else 'normal'
  end
where category = 'team' and priority = 'normal';

create index if not exists notifications_category_idx
  on projexa.notifications(recipient_id, category, created_at desc);
