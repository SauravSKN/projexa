import { ApiError } from '../accounts/validation.js';

export async function assertSessionMutable(db, sessionId) {
  if (!sessionId) return;
  const res = await db.query(
    `select id, label, state::text as state
     from projexa.academic_sessions
     where id = $1`,
    [sessionId],
  );
  const row = res.rows[0];
  if (!row) return;
  if (row.state === 'closed') {
    throw new ApiError(
      409,
      'SESSION_ARCHIVED',
      `Academic session "${row.label}" is archived and read-only.`,
    );
  }
}

export async function assertTeamSessionMutable(db, teamId) {
  if (!teamId) return;
  const res = await db.query(
    `select s.id, s.label, s.state::text as state
     from projexa.teams t
     join projexa.academic_sessions s on s.id = t.session_id
     where t.id = $1`,
    [teamId],
  );
  const row = res.rows[0];
  if (row?.state === 'closed') {
    throw new ApiError(
      409,
      'SESSION_ARCHIVED',
      `Academic session "${row.label}" is archived and read-only.`,
    );
  }
}

export async function assertProjectSessionMutable(db, projectId) {
  if (!projectId) return;
  const res = await db.query(
    `select s.id, s.label, s.state::text as state
     from projexa.projects p
     join projexa.teams t on t.id = p.team_id
     join projexa.academic_sessions s on s.id = t.session_id
     where p.id = $1`,
    [projectId],
  );
  const row = res.rows[0];
  if (row?.state === 'closed') {
    throw new ApiError(
      409,
      'SESSION_ARCHIVED',
      `Academic session "${row.label}" is archived and read-only.`,
    );
  }
}
