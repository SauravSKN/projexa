-- PROJEXA v2 Phase 03.3.2: Dynamic team membership lifecycle, history, and active-only constraints

alter table projexa.team_memberships
  add column if not exists ended_reason text,
  add column if not exists removed_by uuid references projexa.profiles(id);

alter table projexa.team_invitations
  add column if not exists consumed_at timestamptz;

-- Mark accepted invitations for already-finalized teams as consumed so historical acceptances
-- do not block future invitations if a member is later removed.
update projexa.team_invitations i
set consumed_at = coalesce(t.finalized_at, now())
from projexa.teams t
where t.id = i.team_id
  and i.state = 'accepted'
  and t.state = 'approved'
  and i.consumed_at is null;

drop index if exists projexa.invitations_one_accepted_per_session;

create unique index if not exists invitations_one_active_acceptance_per_session
  on projexa.team_invitations(session_id, student_id)
  where state = 'accepted' and consumed_at is null;
