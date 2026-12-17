export async function recordAuditEvent(
  db,
  { actorId = null, actorRole = null, targetId = null, teamId = null, action, reason = null, metadata = {} },
) {
  if (!action || typeof action !== 'string') {
    throw new Error('Audit action is required.');
  }
  await db.query(
    `insert into projexa.audit_events(actor_id, actor_role, target_id, team_id, action, reason, metadata)
     values($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [actorId, actorRole, targetId, teamId, action, reason, JSON.stringify(metadata ?? {})],
  );
}
