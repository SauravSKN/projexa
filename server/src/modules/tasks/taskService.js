import { requireAdmin, requireMentor } from '../accounts/authorization.js';
import { ApiError, uuidParam } from '../accounts/validation.js';
import { recordAuditEvent } from '../audit/auditHelper.js';
import { notifyMany } from '../notifications/notificationService.js';
import { createProgressService, safeRecordTeamSnapshot } from '../progress/progressService.js';
import {
  TASK_STAGES,
  cleanString,
  commentInput,
  requiresEvidenceFromText,
  studentProposalBody,
  subtaskInput,
  taskBody,
} from './taskValidation.js';

const invalid = (msg) => new ApiError(400, 'VALIDATION_ERROR', msg);
const forbidden = (msg = 'You are not authorized to perform this action.') => new ApiError(403, 'FORBIDDEN', msg);
const notFound = (msg = 'Requested record was not found.') => new ApiError(404, 'NOT_FOUND', msg);
const conflict = (msg) => new ApiError(409, 'CONFLICT', msg);

const PROJECT_SUMMARY_SQL = `
  select
    p.id,
    p.project_code as "projectCode",
    coalesce(v.proposal->>'title', p.title, t.name) as title,
    t.name as team,
    t.group_number as "groupNumber",
    s.label as session,
    s.department,
    m.full_name as "mentorName",
    (select count(*)::int from projexa.official_tasks ot where ot.project_id = p.id and ot.state <> 'cancelled') as total,
    (select count(*)::int from projexa.official_tasks ot where ot.project_id = p.id and ot.state = 'completed') as completed,
    (select count(*)::int from projexa.official_tasks ot where ot.project_id = p.id and ot.state = 'in_review') as "inReview",
    (select count(*)::int from projexa.task_proposals tp where tp.project_id = p.id and tp.state = 'submitted' and tp.target_id is null) as pending,
    (select count(*)::int from projexa.task_proposals tp where tp.project_id = p.id and tp.state = 'submitted' and tp.target_id is not null) as changes,
    (select count(*)::int from projexa.task_proposals tp where tp.project_id = p.id and tp.state = 'corrections') as corrections,
    (
      select count(*)::int
      from projexa.official_tasks ot
      where ot.project_id = p.id
        and ot.state not in ('completed', 'cancelled')
        and ot.due_on < projexa.institution_date()
        and ($2 <> 'student' or ot.task_owners @> jsonb_build_array(jsonb_build_object('id', $1::uuid::text)))
    ) as overdue,
    (
      select count(distinct dep.task_id)::int
      from projexa.task_dependencies dep
      join projexa.official_tasks cur on cur.id = dep.task_id
      join projexa.official_tasks pre on pre.id = dep.prerequisite
      where dep.project_id = p.id
        and cur.state <> 'cancelled'
        and pre.state not in ('completed', 'cancelled')
    ) as blocked,
    (select count(*)::int from projexa.official_tasks ot where ot.project_id = p.id and ot.state = 'cancelled') as cancelled,
    (select count(*)::int from projexa.official_tasks ot where ot.project_id = p.id and ot.state <> 'cancelled' and ot.needs_reassignment = true) as "needsReassignment",
    (
      select count(*)::int
      from projexa.official_tasks ot
      where ot.project_id = p.id
        and ot.state <> 'cancelled'
        and ot.task_owners @> jsonb_build_array(jsonb_build_object('id', $1::uuid::text))
    ) as assigned,
    (
      select count(*)::int
      from projexa.official_tasks ot
      where ot.project_id = p.id
        and ot.state = 'completed'
        and ot.task_owners @> jsonb_build_array(jsonb_build_object('id', $1::uuid::text))
    ) as "myCompleted",
    coalesce((
      select jsonb_agg(x)
      from (
        select ot.id, ot.title, ot.due_on::text as due, ot.state
        from projexa.official_tasks ot
        where ot.project_id = p.id
          and ot.state not in ('completed', 'cancelled')
          and ot.due_on >= projexa.institution_date()
          and ot.task_owners @> jsonb_build_array(jsonb_build_object('id', $1::uuid::text))
        order by ot.due_on asc, ot.id asc
        limit 3
      ) x
    ), '[]'::jsonb) as upcoming,
    coalesce((
      select jsonb_agg(x)
      from (
        select we.summary, we.created_at::text as created_at
        from projexa.workflow_events we
        where we.project_id = p.id and we.kind like 'TASK_%'
        order by we.created_at desc
        limit 3
      ) x
    ), '[]'::jsonb) as activity
  from projexa.projects p
  join projexa.project_versions v on v.id = p.approved_version_id
  join projexa.teams t on t.id = p.team_id
  join projexa.academic_sessions s on s.id = t.session_id
  join projexa.profiles m on m.id = t.mentor_id
`;

const TASK_SELECT_SQL = `
  select
    t.id,
    t.project_id,
    t.certification,
    t.completion_certification,
    t.state,
    t.position::int as position,
    t.revision,
    t.milestone_id,
    t.origin,
    orig.full_name as originator_name,
    d.certified as body,
    t.task_owners as "taskOwners",
    t.evidence_owners as "evidenceOwners",
    t.requires_evidence as "requiresEvidence",
    d.actor as reviewer,
    reviewer.full_name as reviewer_name,
    d.created_at::text as certified_at,
    array(
      select b.id
      from projexa.task_dependencies e
      join projexa.official_tasks b on b.id = e.prerequisite
      where e.task_id = t.id
        and b.state not in ('completed', 'cancelled')
    ) as blocked,
    (
      t.state not in ('completed', 'cancelled')
      and t.due_on is not null
      and t.due_on < projexa.institution_date()
    ) as overdue,
    t.needs_reassignment,
    t.completion_summary,
    csub.full_name as completion_submitted_by_name,
    t.completion_submitted_at::text as completion_submitted_at,
    t.completion_feedback,
    crev.full_name as completion_reviewed_by_name,
    t.completion_reviewed_at::text as completion_reviewed_at,
    t.completion_certified_at::text as completion_certified_at,
    t.cancelled_at::text as cancelled_at,
    canceller.full_name as cancelled_by_name,
    t.cancel_reason,
    t.reopened_at::text as reopened_at,
    reopener.full_name as reopened_by_name,
    t.reopen_reason
  from projexa.official_tasks t
  join projexa.task_decisions d on d.version_id = t.certification
  join projexa.profiles reviewer on reviewer.id = d.actor
  left join projexa.profiles orig on orig.id = t.originator_id
  left join projexa.profiles csub on csub.id = t.completion_submitted_by
  left join projexa.profiles crev on crev.id = t.completion_reviewed_by
  left join projexa.profiles canceller on canceller.id = t.cancelled_by
  left join projexa.profiles reopener on reopener.id = t.reopened_by
`;

async function getEligibleRoster(db, teamId, leaderId) {
  const res = await db.query(
    `select
       p.id,
       p.full_name as name,
       sa.enrollment
     from projexa.team_memberships m
     join projexa.profiles p on p.id = m.student_id
     join projexa.student_academics sa on sa.profile_id = p.id
     join projexa.academic_sessions s on s.id = m.session_id
     where m.team_id = $1
       and m.ended_at is null
       and p.status = 'active'
       and sa.academic_session_id = s.id
       and lower(trim(sa.department)) = lower(trim(s.department))
       and upper(trim(sa.batch)) = any(s.eligible_batches)
     order by m.slot asc`,
    [teamId],
  );
  return res.rows.map((r) => ({
    ...r,
    isLeader: r.id === leaderId,
  }));
}

async function getTeamReadiness(db, team) {
  const teamId = team.team_id ?? team.id;
  const memRes = await db.query(
    `select tm.student_id
     from projexa.team_memberships tm
     where tm.team_id = $1 and tm.ended_at is null`,
    [teamId],
  );
  const memberCount = memRes.rows.length;
  const blockers = [];
  if (team.team_state !== 'approved') blockers.push('Team must be finalized.');
  if (memberCount < 2) blockers.push('Team must have at least 2 active members.');
  if (memberCount > 4) blockers.push('Team cannot exceed 4 active members.');
  if (!team.leader_id || !memRes.rows.some((m) => m.student_id === team.leader_id)) {
    blockers.push('Team must have an appointed active Team Leader.');
  }
  if (team.session_state !== 'active') blockers.push('Academic session is not active.');
  return {
    isReady: blockers.length === 0,
    blockers,
    memberCount,
  };
}

async function loadProjectContext(db, actor, projectId, { lock = false } = {}) {
  const pId = uuidParam(projectId, 'Project ID');
  const lockSql = lock ? 'for update of p, t' : '';
  const res = await db.query(
    `select
       p.*,
       v.proposal->>'title' as approved_title,
       t.id as team_id,
       t.name as team_name,
       t.group_number,
       t.mentor_id,
       t.leader_id,
       t.session_id,
       t.state::text as team_state,
       s.label as session_label,
       s.department,
       s.state::text as session_state,
       m.full_name as mentor_name
     from projexa.projects p
     join projexa.teams t on t.id = p.team_id
     join projexa.academic_sessions s on s.id = t.session_id
     join projexa.profiles m on m.id = t.mentor_id
     left join projexa.project_versions v on v.id = p.approved_version_id
     where p.id = $1
     ${lockSql}`,
    [pId],
  );
  const row = res.rows[0];
  if (!row) throw notFound('Project not found.');
  if (lock && row.session_state === 'closed') {
    throw conflict('Academic session is archived and read-only.');
  }

  if (actor.role === 'student') {
    const mem = await db.query(
      `select 1
       from projexa.team_memberships
       where team_id = $1 and student_id = $2 and ended_at is null`,
      [row.team_id, actor.id],
    );
    if (mem.rows.length === 0) {
      throw forbidden('You do not have active membership on this project team.');
    }
  } else if (actor.role === 'mentor') {
    if (row.mentor_id !== actor.id) {
      throw forbidden('You are not the assigned mentor for this project.');
    }
  } else if (actor.role !== 'admin') {
    throw forbidden();
  }

  if (!row.approved_version_id) {
    throw conflict('An approved project proposal is required before managing tasks.');
  }

  return row;
}

async function validateTargets(db, ctx, body, targetTaskId) {
  const members = await getEligibleRoster(db, ctx.team_id, ctx.leader_id);
  if (body.owners.some((o) => !members.some((m) => m.id === o.id))) {
    throw invalid('Select eligible active team members for task ownership.');
  }
  for (const dep of body.dependencies) {
    if (dep === targetTaskId) {
      throw invalid('A task cannot depend on itself.');
    }
    const depRow = await db.query(
      `select id, state
       from projexa.official_tasks
       where project_id = $1 and id = $2 and state <> 'cancelled'`,
      [ctx.id, dep],
    );
    if (depRow.rows.length === 0) {
      throw invalid('Choose another active certified task within this project as a prerequisite.');
    }
    if (targetTaskId) {
      const cycleRes = await db.query(
        `with recursive chain(id) as (
           select $1::uuid
           union
           select d.prerequisite
           from projexa.task_dependencies d
           join chain c on c.id = d.task_id
         )
         select id from chain where id = $2`,
        [dep, targetTaskId],
      );
      if (cycleRes.rows.length > 0) {
        throw conflict('These dependencies would create a dependency cycle.');
      }
    }
  }
}

async function attachCompletionEvidence(db, taskId, completionReviewId, rawIds) {
  if (!Array.isArray(rawIds) || rawIds.length === 0) {
    throw invalid('Select at least one submitted or verified evidence version before submitting task completion.');
  }
  const uniqueIds = [...new Set(rawIds.map((id) => uuidParam(id, 'Evidence Version ID')))];
  if (uniqueIds.length > 25) {
    throw invalid('Select at most 25 evidence versions.');
  }
  const verRes = await db.query(
    `select ev.id
     from projexa.evidence_versions ev
     join projexa.evidence_items ei on ei.id = ev.evidence_id
     where ev.id = any($1::uuid[])
       and ev.task_id = $2
       and ei.state <> 'draft'`,
    [uniqueIds, taskId],
  );
  if (verRes.rows.length !== uniqueIds.length) {
    throw invalid('Selected evidence versions must be submitted or verified items belonging to this task.');
  }
  for (const vid of uniqueIds) {
    await db.query(
      `insert into projexa.task_completion_evidence(completion_review_id, evidence_version_id) values($1, $2)`,
      [completionReviewId, vid],
    );
  }
}

export function createTaskService(pool) {
  async function withTx(fn) {
    const db = await pool.connect();
    try {
      await db.query('begin');
      const result = await fn(db);
      await db.query('commit');
      return result;
    } catch (err) {
      await db.query('rollback').catch(() => {});
      throw err;
    } finally {
      db.release();
    }
  }

  async function recordTaskEvent(db, actor, ctx, { taskId, kind, summary, reason = null, extra = {} }) {
    await db.query(
      `insert into projexa.workflow_events(team_id, project_id, actor_id, kind, summary, reason, details)
       values($1, $2, $3, $4, $5, $6, $7::jsonb)`,
      [ctx.team_id, ctx.id, actor.id, kind, summary, reason, JSON.stringify({ taskId, ...extra })],
    );
  }

  async function notifyTaskUsers(db, ctx, recipients, { eventType, title, message, taskId, priority = 'normal', dedupKey = null }) {
    const uniqueIds = [...new Set((recipients ?? []).filter(Boolean))];
    if (!uniqueIds.length) return;
    await notifyMany(
      db,
      uniqueIds.map((uid) => ({
        recipientId: uid,
        eventType,
        category: 'task',
        priority,
        title,
        message,
        entityType: 'task',
        entityId: taskId,
        dedupKey: dedupKey ? `${dedupKey}:${uid}` : null,
        href: uid === ctx.mentor_id ? `/mentor/tasks/${ctx.id}?item=${taskId}` : `/student/work/${ctx.id}?item=${taskId}`,
      })),
    );
  }

  return {
    async listProjects(actor) {
      let scopeSql = '1 = 1';
      if (actor.role === 'student') {
        scopeSql = `exists (
          select 1 from projexa.team_memberships tm
          where tm.team_id = t.id and tm.student_id = $1::uuid and tm.ended_at is null
        )`;
      } else if (actor.role === 'mentor') {
        scopeSql = 't.mentor_id = $1::uuid';
      } else if (actor.role !== 'admin') {
        throw forbidden();
      }

      const res = await pool.query(
        `${PROJECT_SUMMARY_SQL}
         where p.approved_version_id is not null and ${scopeSql}
         order by p.updated_at desc`,
        [actor.id, actor.role],
      );
      return res.rows;
    },

    async getMentorDashboard(actor) {
      requireMentor(actor, 'Mentor access is required.');
      const res = await pool.query(
        `select
           (select count(*)::int from projexa.teams where mentor_id = $1 and state <> 'rejected') as "totalTeams",
           (select count(*)::int from projexa.projects p join projexa.teams t on t.id = p.team_id where t.mentor_id = $1 and p.state = 'awaiting_review') as "pendingProjectProposalReviews",
           (select count(*)::int from projexa.project_modifications pm join projexa.projects p on p.id = pm.project_id join projexa.teams t on t.id = p.team_id where t.mentor_id = $1 and pm.state = 'awaiting_review') as "pendingProjectModificationReviews",
           (
             (select count(*)::int from projexa.projects p join projexa.teams t on t.id = p.team_id where t.mentor_id = $1 and p.state = 'awaiting_review')
             + (select count(*)::int from projexa.project_modifications pm join projexa.projects p on p.id = pm.project_id join projexa.teams t on t.id = p.team_id where t.mentor_id = $1 and pm.state = 'awaiting_review')
           ) as "pendingProjectReviews",
           (select count(*)::int from projexa.task_proposals tp join projexa.projects p on p.id = tp.project_id join projexa.teams t on t.id = p.team_id where t.mentor_id = $1 and tp.state = 'submitted') as "pendingProposalReviews",
           (select count(*)::int from projexa.official_tasks ot join projexa.projects p on p.id = ot.project_id join projexa.teams t on t.id = p.team_id where t.mentor_id = $1 and ot.state = 'in_review') as "pendingCompletionReviews",
           (select count(*)::int from projexa.official_tasks ot join projexa.projects p on p.id = ot.project_id join projexa.teams t on t.id = p.team_id where t.mentor_id = $1 and ot.state in ('todo', 'in_progress', 'in_review')) as "approvedActiveTasks",
           (select count(*)::int from projexa.official_tasks ot join projexa.projects p on p.id = ot.project_id join projexa.teams t on t.id = p.team_id where t.mentor_id = $1 and ot.state <> 'cancelled' and ot.needs_reassignment = true) as "tasksRequiringReassignment",
           (select count(*)::int from projexa.evidence_items ei join projexa.projects p on p.id = ei.project_id join projexa.teams t on t.id = p.team_id where t.mentor_id = $1 and ei.state = 'submitted') as "pendingEvidenceReviews",
           (select count(*)::int from projexa.evidence_items ei join projexa.official_tasks ot on ot.id = ei.task_id join projexa.projects p on p.id = ei.project_id join projexa.teams t on t.id = p.team_id join projexa.evidence_versions ev on ev.evidence_id = ei.id and ev.number = ei.last_version join projexa.evidence_reviews er on er.version_id = ev.id where t.mentor_id = $1 and er.decision = 'verified' and ev.task_certification <> ot.certification and ot.state <> 'cancelled') as "evidenceRequiringReverification",
           (select count(*)::int from projexa.evidence_items ei join projexa.projects p on p.id = ei.project_id join projexa.teams t on t.id = p.team_id where t.mentor_id = $1 and ei.state = 'verified') as "recentlyVerifiedEvidence",
           (select count(*)::int from projexa.evidence_items ei join projexa.projects p on p.id = ei.project_id join projexa.teams t on t.id = p.team_id where t.mentor_id = $1 and ei.state = 'corrections') as "evidenceCorrectionsAwaitingResubmission",
           (select count(*)::int from projexa.meetings mt join projexa.teams t on t.id = mt.team_id where t.mentor_id = $1 and mt.state = 'scheduled' and mt.ends_at > now()) as "upcomingMeetings",
           (select count(*)::int from projexa.meetings mt join projexa.teams t on t.id = mt.team_id where t.mentor_id = $1 and mt.state = 'scheduled' and (mt.starts_at at time zone 'Asia/Kolkata')::date = projexa.institution_date()) as "todaysMeetings",
           (select count(*)::int from projexa.meeting_requests mr join projexa.teams t on t.id = mr.team_id where t.mentor_id = $1 and mr.state = 'pending') as "pendingMeetingRequests",
           (select count(*)::int from projexa.meetings mt join projexa.teams t on t.id = mt.team_id where t.mentor_id = $1 and mt.state <> 'cancelled' and mt.starts_at <= now() and exists(
             select 1 from projexa.meeting_participants mp left join projexa.meeting_attendance ma on ma.meeting_id = mp.meeting_id and ma.student_id = mp.student_id
             where mp.meeting_id = mt.id and mp.removed_at is null and ma.status is null
           )) as "meetingsAwaitingAttendance",
           (select count(*)::int from projexa.attendance_correction_requests acr join projexa.meetings mt on mt.id = acr.meeting_id join projexa.teams t on t.id = mt.team_id where t.mentor_id = $1 and acr.state = 'pending') as "pendingAttendanceCorrections",
           (select count(*)::int from projexa.meetings mt join projexa.teams t on t.id = mt.team_id where t.mentor_id = $1 and mt.state = 'completed') as "recentCompletedMeetings",
           (select count(*)::int from projexa.final_submissions fs join projexa.teams t on t.id = fs.team_id where t.mentor_id = $1 and fs.state = 'submitted') as "finalSubmissionsPending",
           (select count(*)::int from projexa.final_submissions fs join projexa.teams t on t.id = fs.team_id where t.mentor_id = $1 and fs.state = 'corrections') as "finalSubmissionsCorrections",
           (select count(*)::int from projexa.final_submissions fs join projexa.teams t on t.id = fs.team_id where t.mentor_id = $1 and fs.state = 'approved') as "finalSubmissionsApproved",
           (select case when count(*) > 0 then round((count(*) filter (where ai.status = 'present')::numeric / count(*)) * 100, 2)::float else null end
            from projexa.attendance_inputs ai join projexa.teams t on t.id = ai.team_id where t.mentor_id = $1 and ai.eligible_record = true) as "teamAttendancePercent"`,
        [actor.id],
      );
      const progressService = createProgressService(pool);
      const summaries = await progressService.getMentorDashboardSummaries(actor.id).catch(() => ({
        assignedTeamsProgress: [],
        otherTeamsProgress: [],
      }));
      return {
        ...res.rows[0],
        ...summaries,
      };
    },

    async getWorkspace(actor, projectId) {
      const ctx = await loadProjectContext(pool, actor, projectId);
      const [
        members,
        tasksRes,
        subtasksRes,
        commentsRes,
        completionReviewsRes,
        proposalsRes,
        todosRes,
        historyRes,
        versionsRes,
        readiness,
      ] = await Promise.all([
        getEligibleRoster(pool, ctx.team_id, ctx.leader_id),
        pool.query(`${TASK_SELECT_SQL} where t.project_id = $1 order by t.position asc, t.id asc`, [ctx.id]),
        pool.query(
          `select
             st.id,
             st.task_id as "taskId",
             st.title,
             st.completed,
             st.position,
             cb.full_name as "createdByName",
             cmp.full_name as "completedByName",
             st.completed_at::text as "completedAt",
             st.created_at::text as "createdAt"
           from projexa.task_subtasks st
           join projexa.profiles cb on cb.id = st.created_by
           left join projexa.profiles cmp on cmp.id = st.completed_by
           where st.project_id = $1
           order by st.position asc, st.created_at asc`,
          [ctx.id],
        ),
        pool.query(
          `select
             c.id,
             c.task_id as "taskId",
             c.author_id as "authorId",
             u.full_name as "authorName",
             u.role::text as "authorRole",
             c.body,
             c.created_at::text as "createdAt"
           from projexa.task_comments c
           join projexa.profiles u on u.id = c.author_id
           where c.project_id = $1
           order by c.created_at asc`,
          [ctx.id],
        ),
        pool.query(
          `select
             r.id,
             r.task_id as "taskId",
             r.action,
             u.full_name as "actorName",
             r.summary,
             r.feedback,
             r.created_at::text as "createdAt",
             coalesce((
               select jsonb_agg(jsonb_build_object(
                 'versionId', ev.id,
                 'evidenceId', ei.id,
                 'title', ev.body->>'title',
                 'number', ev.number,
                 'category', ev.body->>'category',
                 'decision', er.decision,
                 'currentlyEligible', (er.decision = 'verified' and ev.task_certification = ot.certification and ot.state <> 'cancelled'),
                 'requiresReverification', (er.decision = 'verified' and ev.task_certification <> ot.certification and ot.state <> 'cancelled'),
                 'submittedByName', sb.full_name
               ))
               from projexa.task_completion_evidence tce
               join projexa.evidence_versions ev on ev.id = tce.evidence_version_id
               join projexa.evidence_items ei on ei.id = ev.evidence_id
               join projexa.official_tasks ot on ot.id = r.task_id
               join projexa.profiles sb on sb.id = ev.submitted_by
               left join projexa.evidence_reviews er on er.version_id = ev.id
               where tce.completion_review_id = r.id
             ), '[]'::jsonb) as "selectedEvidence"
           from projexa.task_completion_reviews r
           join projexa.profiles u on u.id = r.actor_id
           where r.project_id = $1
           order by r.created_at desc`,
          [ctx.id],
        ),
        pool.query(
          `select
             tp.*,
             u.full_name as author_name,
             tp.updated_at::text as updated_at
           from projexa.task_proposals tp
           join projexa.profiles u on u.id = tp.author
           where tp.project_id = $1
           order by tp.updated_at desc`,
          [ctx.id],
        ),
        pool.query(
          `select
             id,
             title,
             description,
             due_date::text as due_date,
             priority,
             completed,
             revision
           from projexa.personal_todos
           where project_id = $1 and owner_id = $2
           order by completed asc, due_date asc nulls last, title asc`,
          [ctx.id, actor.id],
        ),
        pool.query(
          `select
             e.kind,
             e.summary,
             e.reason,
             e.details,
             e.created_at::text as created_at,
             p.full_name as actor
           from projexa.workflow_events e
           join projexa.profiles p on p.id = e.actor_id
           where e.project_id = $1 and e.details ? 'taskId'
           order by e.created_at desc
           limit 100`,
          [ctx.id],
        ),
        pool.query(
          `select
             v.id,
             v.proposal_id,
             v.revision,
             v.body,
             v.actor,
             va.full_name as actor_name,
             v.parent_version_id,
             v.is_mentor_modified,
             v.change_summary,
             v.created_at::text as created_at,
             d.decision,
             d.reason,
             d.certified,
             d.actor as reviewer,
             dr.full_name as reviewer_name,
             d.created_at::text as decided_at
           from projexa.task_versions v
           join projexa.task_proposals q on q.id = v.proposal_id
           join projexa.profiles va on va.id = v.actor
           left join projexa.task_decisions d on d.version_id = v.id
           left join projexa.profiles dr on dr.id = d.actor
           where q.project_id = $1
           order by v.created_at desc`,
          [ctx.id],
        ),
        getTeamReadiness(pool, ctx),
      ]);

      const subtasksByTask = new Map();
      for (const st of subtasksRes.rows) {
        if (!subtasksByTask.has(st.taskId)) subtasksByTask.set(st.taskId, []);
        subtasksByTask.get(st.taskId).push(st);
      }

      const commentsByTask = new Map();
      for (const c of commentsRes.rows) {
        if (!commentsByTask.has(c.taskId)) commentsByTask.set(c.taskId, []);
        commentsByTask.get(c.taskId).push(c);
      }

      const reviewsByTask = new Map();
      for (const r of completionReviewsRes.rows) {
        if (!reviewsByTask.has(r.taskId)) reviewsByTask.set(r.taskId, []);
        reviewsByTask.get(r.taskId).push(r);
      }

      const tasks = tasksRes.rows.map((t) => ({
        ...t,
        subtasks: subtasksByTask.get(t.id) ?? [],
        comments: commentsByTask.get(t.id) ?? [],
        completionReviews: reviewsByTask.get(t.id) ?? [],
      }));

      return {
        id: ctx.id,
        projectCode: ctx.project_code,
        title: ctx.approved_title || ctx.title || ctx.team_name,
        teamId: ctx.team_id,
        team: ctx.team_name,
        groupNumber: ctx.group_number,
        sessionLabel: ctx.session_label,
        department: ctx.department,
        mentorName: ctx.mentor_name,
        members,
        tasks,
        proposals: proposalsRes.rows,
        todos: todosRes.rows,
        history: historyRes.rows,
        versions: versionsRes.rows,
        actor: actor.id,
        role: actor.role,
        readiness,
      };
    },

    async executeAction(actor, projectId, input = {}) {
      if (actor.role === 'admin') {
        throw forbidden('Administrators have read-only monitoring access for task workflows.');
      }

      let teamIdForSnapshot = null;
      const result = await withTx(async (db) => {
        const ctx = await loadProjectContext(db, actor, projectId, { lock: true });
        teamIdForSnapshot = ctx.team_id;
        if (ctx.session_state !== 'active') {
          throw conflict('Academic session is closed. Task changes are disabled.');
        }

        const action = input?.action;
        const identity = input?.id ? uuidParam(input.id, 'Item ID') : null;
        const requireStudentRole = () => {
          if (actor.role !== 'student') throw forbidden('Only team students can perform this action.');
        };
        const requireMentorRole = (msg = 'Only the assigned mentor can perform this action.') => {
          if (actor.role !== 'mentor') throw forbidden(msg);
        };
        const checkRevision = (record) => {
          if (!record) throw notFound('Task item not found.');
          if (record.revision !== input?.revision) {
            throw conflict('This item changed since you loaded it. Reload before continuing.');
          }
        };

        // 1. Personal Private Checklist (personal_todos) & Convert to Proposal
        if (['todoSave', 'todoDelete', 'convert'].includes(action)) {
          requireStudentRole();
          let prev = null;
          if (identity) {
            const prevRes = await db.query(
              `select * from projexa.personal_todos where id = $1 and owner_id = $2 and project_id = $3`,
              [identity, actor.id, ctx.id],
            );
            prev = prevRes.rows[0] ?? null;
            checkRevision(prev);
          } else if (action !== 'todoSave') {
            throw invalid('Personal item ID is required.');
          }

          if (action === 'todoSave') {
            const body = taskBody(input.body ?? {}, false);
            if (!body.title) throw invalid('Enter a title for the private checklist item.');
            const args = [
              ctx.id,
              actor.id,
              body.title,
              body.description,
              body.due || null,
              body.priority,
              input.completed === true,
            ];
            if (identity) {
              const upd = await db.query(
                `update projexa.personal_todos
                 set title = $3, description = $4, due_date = $5, priority = $6, completed = $7,
                     revision = revision + 1, updated_at = now()
                 where project_id = $1 and owner_id = $2 and id = $8
                 returning id`,
                [...args, identity],
              );
              return upd.rows[0];
            }
            const ins = await db.query(
              `insert into projexa.personal_todos(project_id, owner_id, title, description, due_date, priority, completed)
               values($1, $2, $3, $4, $5, $6, $7)
               returning id`,
              args,
            );
            return ins.rows[0];
          }

          await db.query(`delete from projexa.personal_todos where id = $1`, [identity]);
          if (action === 'todoDelete') return { deleted: true };

          const convertedBody = taskBody(
            {
              title: prev.title,
              description: prev.description,
              priority: prev.priority,
              due: prev.due_date ? new Date(prev.due_date).toISOString().slice(0, 10) : '',
            },
            false,
          );
          const qRes = await db.query(
            `insert into projexa.task_proposals(project_id, draft, author)
             values($1, $2::jsonb, $3)
             returning id`,
            [ctx.id, JSON.stringify(convertedBody), actor.id],
          );
          const proposalId = qRes.rows[0].id;
          await recordTaskEvent(db, actor, ctx, {
            taskId: proposalId,
            kind: 'TASK_DRAFT_CREATED',
            summary: `Task draft created from private checklist · ${convertedBody.title}`,
            extra: { proposalId },
          });
          return { id: proposalId };
        }

        // 2. Create Task Draft or Update Request Draft (Any active team student)
        if (action === 'create') {
          requireStudentRole();
          const targetId = input.targetId ? uuidParam(input.targetId, 'Target Task ID') : null;
          let initialBody = input.body ?? {};
          if (targetId) {
            const oldRes = await db.query(`${TASK_SELECT_SQL} where t.id = $1 and t.project_id = $2`, [targetId, ctx.id]);
            const old = oldRes.rows[0];
            if (!old) throw notFound('Official task not found.');
            if (old.state === 'cancelled') throw conflict('Cancelled tasks cannot be modified.');
            initialBody = { ...old.body, ...(input.body ?? {}) };
          }
          const body = studentProposalBody(initialBody, false, actor.id);
          const qRes = await db.query(
            `insert into projexa.task_proposals(project_id, target_id, draft, author)
             values($1, $2, $3::jsonb, $4)
             returning id`,
            [ctx.id, targetId, JSON.stringify(body), actor.id],
          );
          const proposalId = qRes.rows[0].id;
          await recordTaskEvent(db, actor, ctx, {
            taskId: targetId ?? proposalId,
            kind: 'TASK_DRAFT_CREATED',
            summary: targetId
              ? `Task update draft opened · ${body.title || 'Untitled'}`
              : `Task proposal draft created · ${body.title || 'Untitled'}`,
            extra: { proposalId },
          });
          return { id: proposalId };
        }

        // 2b. Direct Create & Submit Task Proposal (Single atomic transaction, no compulsory draft step)
        if (action === 'createAndSubmit') {
          requireStudentRole();
          const targetId = input.targetId ? uuidParam(input.targetId, 'Target Task ID') : null;
          let initialBody = input.body ?? {};
          if (targetId) {
            const oldRes = await db.query(`${TASK_SELECT_SQL} where t.id = $1 and t.project_id = $2`, [targetId, ctx.id]);
            const old = oldRes.rows[0];
            if (!old) throw notFound('Official task not found.');
            if (old.state === 'cancelled') throw conflict('Cancelled tasks cannot be modified.');
            initialBody = { ...old.body, ...(input.body ?? {}) };
          }
          const body = studentProposalBody(initialBody, true, actor.id);
          await validateTargets(db, ctx, body, targetId);

          const dupRes = await db.query(
            `select 1 from projexa.task_proposals
             where project_id = $1 and state = 'submitted' and lower(btrim(draft->>'title')) = lower(btrim($2))
             limit 1`,
            [ctx.id, body.title],
          );
          if (dupRes.rows.length > 0) {
            throw conflict('An identical task proposal is already pending mentor review.');
          }

          const qRes = await db.query(
            `insert into projexa.task_proposals(project_id, target_id, state, draft, revision, author)
             values($1, $2, 'submitted', $3::jsonb, 2, $4)
             returning id`,
            [ctx.id, targetId, JSON.stringify(body), actor.id],
          );
          const proposalId = qRes.rows[0].id;
          const key = targetId ?? proposalId;

          await db.query(
            `insert into projexa.task_versions(proposal_id, revision, body, actor)
             values($1, 2, $2::jsonb, $3)`,
            [proposalId, JSON.stringify(body), actor.id],
          );

          await recordTaskEvent(db, actor, ctx, {
            taskId: key,
            kind: 'TASK_SUBMITTED',
            summary: `Task proposal submitted for mentor review · ${body.title}`,
            extra: { proposalId },
          });
          await recordAuditEvent(db, {
            actorId: actor.id,
            actorRole: actor.role,
            teamId: ctx.team_id,
            action: 'TASK_PROPOSAL_SUBMITTED',
            reason: `Submitted task proposal "${body.title}" directly for mentor review.`,
            metadata: { projectId: ctx.id, proposalId, taskId: key },
          });

          const memRes = await db.query(
            `select student_id from projexa.team_memberships where team_id = $1 and ended_at is null`,
            [ctx.team_id],
          );
          const teammates = memRes.rows.map((r) => r.student_id).filter((id) => id !== actor.id);
          await notifyTaskUsers(db, ctx, [ctx.mentor_id, ...teammates], {
            eventType: 'TASK_PROPOSAL_SUBMITTED',
            title: targetId ? 'Task update submitted for review' : 'New task proposal submitted',
            message: `${actor.fullName} submitted "${body.title}" for mentor review.`,
            taskId: key,
            dedupKey: `task-prop-sub:${proposalId}:2`,
          });

          return { id: proposalId, state: 'submitted' };
        }

        // 3. Mentor Direct Assignment (Mentor Assigned Task -> starts in To Do, never auto-certified completed)
        if (action === 'mentorAssign') {
          requireMentorRole('Only the assigned mentor may create a Mentor Assigned Task.');
          const body = taskBody(input.body ?? {}, true);
          const reason = cleanString(input.reason, 1000);
          await validateTargets(db, ctx, body, null);

          const qRes = await db.query(
            `insert into projexa.task_proposals(project_id, draft, state, revision, author)
             values($1, $2::jsonb, 'certified', 1, $3)
             returning id`,
            [ctx.id, JSON.stringify(body), actor.id],
          );
          const taskId = qRes.rows[0].id;

          const vRes = await db.query(
            `insert into projexa.task_versions(proposal_id, revision, body, actor)
             values($1, 1, $2::jsonb, $3)
             returning id`,
            [taskId, JSON.stringify(body), actor.id],
          );
          const versionId = vRes.rows[0].id;

          await db.query(
            `insert into projexa.task_decisions(version_id, actor, decision, reason, certified)
             values($1, $2, 'certified', $3, $4::jsonb)`,
            [versionId, actor.id, reason || null, JSON.stringify(body)],
          );

          await db.query(
            `insert into projexa.official_tasks(
               id, project_id, certification, position, title, due_on, points,
               requires_evidence, task_owners, evidence_owners, origin, originator_id, milestone_id
             )
             select
               $1, $2, $3,
               coalesce(max(position), 0) + 1,
               $4, $5::date, $6, $7, $8::jsonb, $8::jsonb, 'mentor_assigned', $9, $10
             from projexa.official_tasks
             where project_id = $2 and state = 'todo'`,
            [
              taskId,
              ctx.id,
              versionId,
              body.title,
              body.due || null,
              body.points,
              requiresEvidenceFromText(body.evidence),
              JSON.stringify(body.owners),
              actor.id,
              null,
            ],
          );

          for (const dep of body.dependencies) {
            await db.query(`insert into projexa.task_dependencies(project_id, task_id, prerequisite) values($1, $2, $3)`, [
              ctx.id,
              taskId,
              dep,
            ]);
          }

          const ownerIds = body.owners.map((o) => o.id);
          await recordTaskEvent(db, actor, ctx, {
            taskId,
            kind: 'TASK_ASSIGNED',
            summary: `Mentor assigned official task · ${body.title}`,
            reason: reason || null,
            extra: { proposalId: taskId, versionId, approved: body },
          });
          await recordAuditEvent(db, {
            actorId: actor.id,
            actorRole: actor.role,
            teamId: ctx.team_id,
            action: 'TASK_MENTOR_ASSIGNED',
            reason: reason || `Assigned official task "${body.title}" (${body.points} pts).`,
            metadata: { projectId: ctx.id, taskId, versionId },
          });
          await notifyTaskUsers(db, ctx, ownerIds, {
            eventType: 'OFFICIAL_TASK_ASSIGNED',
            title: 'Official task assigned',
            message: `${actor.fullName} assigned "${body.title}" (${body.points} pts, due ${body.due}).`,
            taskId,
            dedupKey: `task-assigned:${taskId}:${versionId}`,
          });
          return { id: taskId, versionId };
        }

        // 4. Student Completion Submission (explicit or moving to in_review)
        if (action === 'submitCompletion') {
          requireStudentRole();
          if (!identity) throw invalid('Task ID is required.');
          const tRes = await db.query(`${TASK_SELECT_SQL} where t.project_id = $1 and t.id = $2`, [ctx.id, identity]);
          const t = tRes.rows[0];
          checkRevision(t);
          if (t.state === 'cancelled') throw conflict('Cancelled tasks cannot be submitted for completion.');
          if (t.state === 'completed') throw conflict('This task is already completion-certified.');
          if (!['in_progress', 'todo'].includes(t.state)) {
            throw conflict('Only active tasks in To Do or In Progress can be submitted for completion.');
          }
          if (!t.body.owners.some((o) => o.id === actor.id)) {
            throw forbidden('Only assigned task owners can submit completion.');
          }
          if (t.blocked.length > 0) {
            throw conflict('Complete prerequisite tasks before submitting this task for completion.');
          }

          const summary = cleanString(input.summary, 2000) || 'Work completed and submitted for mentor review.';
          const revIns = await db.query(
            `insert into projexa.task_completion_reviews(task_id, project_id, action, actor_id, summary)
             values($1, $2, 'submitted', $3, $4)
             returning id`,
            [identity, ctx.id, actor.id, summary],
          );
          await attachCompletionEvidence(db, identity, revIns.rows[0].id, input.evidenceVersionIds);

          await db.query(
            `update projexa.official_tasks
             set state = 'in_review',
                 completion_summary = $2,
                 completion_submitted_by = $3,
                 completion_submitted_at = now(),
                 completion_feedback = null,
                 revision = revision + 1,
                 updated_at = now()
             where id = $1`,
            [identity, summary, actor.id],
          );
          await recordTaskEvent(db, actor, ctx, {
            taskId: identity,
            kind: 'TASK_COMPLETION_SUBMITTED',
            summary: `Completion submitted for mentor review · ${t.body.title}`,
            extra: { summary, evidenceVersionIds: input.evidenceVersionIds },
          });
          await recordAuditEvent(db, {
            actorId: actor.id,
            actorRole: actor.role,
            teamId: ctx.team_id,
            action: 'TASK_COMPLETION_SUBMITTED',
            reason: `Submitted completion for "${t.body.title}" with ${(input.evidenceVersionIds ?? []).length} evidence version(s).`,
            metadata: { projectId: ctx.id, taskId: identity, evidenceVersionIds: input.evidenceVersionIds },
          });
          await notifyTaskUsers(db, ctx, [ctx.mentor_id], {
            eventType: 'TASK_COMPLETION_SUBMITTED',
            title: 'Task completion submitted for review',
            message: `${actor.fullName} submitted completion for "${t.body.title}".`,
            taskId: identity,
            dedupKey: `task-comp-sub:${identity}:${t.revision + 1}`,
          });
          return { id: identity, state: 'in_review' };
        }

        // 5. Mentor Completion Review (Certify Completion or Request Completion Corrections)
        if (action === 'reviewCompletion') {
          requireMentorRole('Only the assigned mentor can review task completion.');
          if (!identity) throw invalid('Task ID is required.');
          const tRes = await db.query(`${TASK_SELECT_SQL} where t.project_id = $1 and t.id = $2`, [ctx.id, identity]);
          const t = tRes.rows[0];
          checkRevision(t);
          if (t.state !== 'in_review') {
            throw conflict('Only tasks awaiting review (In Review) can be completion-reviewed.');
          }
          const decision = input.decision;
          const feedback = cleanString(input.feedback ?? input.reason, 1000);
          if (!['certify', 'corrections'].includes(decision)) {
            throw invalid('Choose a valid completion review decision (certify or corrections).');
          }
          if (decision === 'corrections' && feedback.length < 3) {
            throw invalid('Provide completion correction feedback (minimum 3 characters).');
          }

          const owners = t.body.owners.map((o) => o.id);
          if (decision === 'certify') {
            await db.query(
              `update projexa.official_tasks
               set state = 'completed',
                   completion_feedback = $2,
                   completion_reviewed_by = $3,
                   completion_reviewed_at = now(),
                   completion_certified_at = now(),
                   revision = revision + 1,
                   updated_at = now()
               where id = $1`,
              [identity, feedback || null, actor.id],
            );
            await db.query(
              `update projexa.official_tasks ot
               set task_owners = coalesce(
                 (select d.certified->'owners' from projexa.task_decisions d where d.version_id = ot.completion_certification),
                 ot.task_owners
               )
               where ot.id = $1`,
              [identity],
            );
            await db.query(
              `insert into projexa.task_completion_reviews(task_id, project_id, action, actor_id, feedback)
               values($1, $2, 'certified', $3, $4)`,
              [identity, ctx.id, actor.id, feedback || null],
            );
            await recordTaskEvent(db, actor, ctx, {
              taskId: identity,
              kind: 'TASK_COMPLETION_CERTIFIED',
              summary: `Task completion certified · ${t.body.title}`,
              reason: feedback || null,
            });
            await recordAuditEvent(db, {
              actorId: actor.id,
              actorRole: actor.role,
              teamId: ctx.team_id,
              action: 'TASK_COMPLETION_CERTIFIED',
              reason: feedback || `Certified completion of "${t.body.title}".`,
              metadata: { projectId: ctx.id, taskId: identity },
            });
            await notifyTaskUsers(db, ctx, owners, {
              eventType: 'TASK_COMPLETION_CERTIFIED',
              title: 'Task completion certified',
              message: `${actor.fullName} certified completion of "${t.body.title}".`,
              taskId: identity,
              dedupKey: `task-comp-cert:${identity}:${t.revision + 1}`,
            });
            return { id: identity, state: 'completed', decision: 'certify' };
          }

          await db.query(
            `update projexa.official_tasks
             set state = 'in_progress',
                 completion_feedback = $2,
                 completion_reviewed_by = $3,
                 completion_reviewed_at = now(),
                 revision = revision + 1,
                 updated_at = now()
             where id = $1`,
            [identity, feedback, actor.id],
          );
          await db.query(
            `insert into projexa.task_completion_reviews(task_id, project_id, action, actor_id, feedback)
             values($1, $2, 'corrections', $3, $4)`,
            [identity, ctx.id, actor.id, feedback],
          );
          await recordTaskEvent(db, actor, ctx, {
            taskId: identity,
            kind: 'TASK_COMPLETION_CORRECTIONS',
            summary: `Completion corrections requested · ${t.body.title}`,
            reason: feedback,
          });
          await recordAuditEvent(db, {
            actorId: actor.id,
            actorRole: actor.role,
            teamId: ctx.team_id,
            action: 'TASK_COMPLETION_CORRECTIONS',
            reason: feedback,
            metadata: { projectId: ctx.id, taskId: identity },
          });
          await notifyTaskUsers(db, ctx, owners, {
            eventType: 'TASK_COMPLETION_CORRECTIONS',
            title: 'Task completion corrections requested',
            message: `${actor.fullName} returned "${t.body.title}" to In Progress. Feedback: ${feedback}`,
            taskId: identity,
            priority: 'important',
            dedupKey: `task-comp-corr:${identity}:${t.revision + 1}`,
          });
          return { id: identity, state: 'in_progress', decision: 'corrections' };
        }

        // 6. Kanban Move (Stage transition / Reorder)
        if (action === 'move') {
          if (!identity) throw invalid('Task ID is required.');
          const tRes = await db.query(`${TASK_SELECT_SQL} where t.project_id = $1 and t.id = $2`, [ctx.id, identity]);
          const t = tRes.rows[0];
          checkRevision(t);
          if (t.state === 'cancelled') throw conflict('Cancelled tasks cannot be moved.');

          if (actor.role === 'student' && !t.body.owners.some((o) => o.id === actor.id)) {
            throw forbidden('Only assigned task owners can move this task.');
          }
          const dest = input.state;
          const reason = cleanString(input.reason, 500);
          if (!TASK_STAGES.includes(dest)) throw invalid('Invalid Kanban stage.');
          if (actor.role === 'student' && dest === 'completed') {
            throw forbidden('Students cannot mark tasks completed directly. Submit work for mentor completion review.');
          }
          if (Math.abs(TASK_STAGES.indexOf(dest) - TASK_STAGES.indexOf(t.state)) > 1) {
            throw conflict('Tasks can move only one stage at a time.');
          }
          if (
            t.blocked.length > 0 &&
            TASK_STAGES.indexOf(dest) > TASK_STAGES.indexOf(t.state) &&
            !(actor.role === 'mentor' && reason.length >= 3)
          ) {
            throw conflict('Complete prerequisite tasks first or obtain a reasoned mentor exception.');
          }

          const laneRes = await db.query(
            `select id from projexa.official_tasks
             where project_id = $1 and state = $2 and id <> $3
             order by position asc, id asc`,
            [ctx.id, dest, identity],
          );
          const lane = laneRes.rows.map((r) => r.id);
          const at = input.beforeId ? lane.indexOf(uuidParam(input.beforeId, 'Before task ID')) : lane.length;
          if (at < 0) throw conflict('The destination column order changed. Reload and try again.');
          lane.splice(at, 0, identity);

          const completionSummary = dest === 'in_review'
            ? cleanString(input.summary, 2000) || t.completion_summary || 'Work completed and submitted for mentor review.'
            : null;

          for (const [index, itemId] of lane.entries()) {
            const nextPos = index + 1;
            if (itemId === identity) {
              if (dest === 'in_review' && t.state !== 'in_review') {
                const revIns = await db.query(
                  `insert into projexa.task_completion_reviews(task_id, project_id, action, actor_id, summary)
                   values($1, $2, 'submitted', $3, $4)
                   returning id`,
                  [itemId, ctx.id, actor.id, completionSummary],
                );
                if (actor.role === 'student') {
                  await attachCompletionEvidence(db, itemId, revIns.rows[0].id, input.evidenceVersionIds);
                }
                await db.query(
                  `update projexa.official_tasks
                   set state = 'in_review',
                       position = $2,
                       completion_summary = $3,
                       completion_submitted_by = $4,
                       completion_submitted_at = now(),
                       completion_feedback = null,
                       revision = revision + 1,
                       updated_at = now()
                   where id = $1`,
                  [itemId, nextPos, completionSummary, actor.id],
                );
              } else {
                await db.query(
                  `update projexa.official_tasks
                   set state = $2,
                       position = $3,
                       completion_certified_at = case when $2 = 'completed' then coalesce(completion_certified_at, now()) else null end,
                       revision = revision + 1,
                       updated_at = now()
                   where id = $1`,
                  [itemId, dest, nextPos],
                );
              }
              await db.query(
                `update projexa.official_tasks t
                 set task_owners = coalesce(
                   (select d.certified->'owners' from projexa.task_decisions d where d.version_id = t.completion_certification),
                   (select d.certified->'owners' from projexa.task_decisions d where d.version_id = t.certification)
                 )
                 where t.id = $1`,
                [itemId],
              );
            } else {
              await db.query(
                `update projexa.official_tasks
                 set position = $2, revision = revision + 1, updated_at = now()
                 where id = $1 and position <> $2`,
                [itemId, nextPos],
              );
            }
          }

          await recordTaskEvent(db, actor, ctx, {
            taskId: identity,
            kind: dest === 'in_review' && t.state !== 'in_review' ? 'TASK_COMPLETION_SUBMITTED' : 'TASK_MOVED',
            summary:
              dest === t.state
                ? `Task reordered in ${dest.replaceAll('_', ' ')} · ${t.body.title}`
                : dest === 'in_review'
                  ? `Completion submitted for mentor review · ${t.body.title}`
                  : `Task moved from ${t.state.replaceAll('_', ' ')} to ${dest.replaceAll('_', ' ')} · ${t.body.title}`,
            reason: reason || null,
            extra: { from: t.state, to: dest },
          });

          if (dest === 'in_review' && t.state !== 'in_review' && actor.role === 'student') {
            await notifyTaskUsers(db, ctx, [ctx.mentor_id], {
              eventType: 'TASK_COMPLETION_SUBMITTED',
              title: 'Task completion submitted for review',
              message: `${actor.fullName} submitted "${t.body.title}" for completion review.`,
              taskId: identity,
              dedupKey: `task-comp-sub:${identity}:${t.revision + 1}`,
            });
          }
          return { id: identity, state: dest };
        }

        // 7. Reopen Completed Task (Mentor only)
        if (action === 'reopen') {
          requireMentorRole('Only the assigned mentor can reopen completed tasks.');
          if (!identity) throw invalid('Task ID is required.');
          const tRes = await db.query(`${TASK_SELECT_SQL} where t.project_id = $1 and t.id = $2`, [ctx.id, identity]);
          const t = tRes.rows[0];
          checkRevision(t);
          if (t.state !== 'completed') throw conflict('Only completed tasks can be reopened.');
          const reason = cleanString(input.reason, 500);
          if (reason.length < 3) throw invalid('Provide a reason for reopening this task (minimum 3 characters).');
          const targetState = input.state === 'in_progress' ? 'in_progress' : 'in_review';

          await db.query(
            `update projexa.official_tasks
             set state = $2,
                 task_owners = evidence_owners,
                 completion_certified_at = null,
                 completion_feedback = $4,
                 reopened_at = now(),
                 reopened_by = $3,
                 reopen_reason = $4,
                 revision = revision + 1,
                 updated_at = now()
             where id = $1`,
            [identity, targetState, actor.id, reason],
          );
          // Flag any completed milestone containing this task for reassessment
          await db.query(
            `update projexa.milestones m
             set needs_reassessment = true, updated_at = now()
             from projexa.milestone_tasks mt
             where mt.milestone_id = m.id and mt.task_id = $1 and m.state = 'completed'`,
            [identity],
          );
          await db.query(
            `insert into projexa.task_completion_reviews(task_id, project_id, action, actor_id, feedback)
             values($1, $2, 'reopened', $3, $4)`,
            [identity, ctx.id, actor.id, reason],
          );

          await recordTaskEvent(db, actor, ctx, {
            taskId: identity,
            kind: 'TASK_REOPENED',
            summary: `Task reopened to ${targetState.replaceAll('_', ' ')} · ${t.body.title}`,
            reason,
            extra: { from: 'completed', to: targetState },
          });
          await recordAuditEvent(db, {
            actorId: actor.id,
            actorRole: actor.role,
            teamId: ctx.team_id,
            action: 'TASK_REOPENED',
            reason,
            metadata: { projectId: ctx.id, taskId: identity, targetState },
          });
          await notifyTaskUsers(db, ctx, t.body.owners.map((o) => o.id), {
            eventType: 'TASK_REOPENED',
            title: 'Completed task reopened',
            message: `${actor.fullName} reopened "${t.body.title}". Reason: ${reason}`,
            taskId: identity,
            priority: 'important',
            dedupKey: `task-reopen:${identity}:${t.revision + 1}`,
          });
          return { id: identity, state: targetState };
        }

        // 8. Cancel Official Task (Mentor only)
        if (action === 'cancelTask') {
          requireMentorRole('Only the assigned mentor can cancel official tasks.');
          if (!identity) throw invalid('Task ID is required.');
          const tRes = await db.query(`${TASK_SELECT_SQL} where t.project_id = $1 and t.id = $2`, [ctx.id, identity]);
          const t = tRes.rows[0];
          checkRevision(t);
          if (t.state === 'cancelled') throw conflict('This task is already cancelled.');
          const reason = cleanString(input.reason, 500);
          if (reason.length < 3) throw invalid('Provide a cancellation reason (minimum 3 characters).');

          await db.query(
            `update projexa.official_tasks
             set state = 'cancelled',
                 cancelled_at = now(),
                 cancelled_by = $2,
                 cancel_reason = $3,
                 revision = revision + 1,
                 updated_at = now()
             where id = $1`,
            [identity, actor.id, reason],
          );
          await db.query(
            `update projexa.milestones m
             set needs_reassessment = true, updated_at = now()
             from projexa.milestone_tasks mt
             where mt.milestone_id = m.id and mt.task_id = $1 and m.state = 'completed'`,
            [identity],
          );
          await db.query(
            `update projexa.task_proposals
             set state = 'cancelled', revision = revision + 1, updated_at = now()
             where target_id = $1 and state in ('draft', 'submitted', 'corrections')`,
            [identity],
          );

          await recordTaskEvent(db, actor, ctx, {
            taskId: identity,
            kind: 'TASK_CANCELLED',
            summary: `Task cancelled · ${t.body.title}`,
            reason,
          });
          await recordAuditEvent(db, {
            actorId: actor.id,
            actorRole: actor.role,
            teamId: ctx.team_id,
            action: 'TASK_CANCELLED',
            reason,
            metadata: { projectId: ctx.id, taskId: identity },
          });
          await notifyTaskUsers(db, ctx, t.body.owners.map((o) => o.id), {
            eventType: 'TASK_CANCELLED',
            title: 'Task cancelled',
            message: `${actor.fullName} cancelled "${t.body.title}". Reason: ${reason}`,
            taskId: identity,
            priority: 'important',
            dedupKey: `task-cancel:${identity}:${t.revision + 1}`,
          });
          return { id: identity, state: 'cancelled' };
        }

        // 9. Subtasks (Checklist items inside official task)
        if (['subtaskAdd', 'subtaskToggle', 'subtaskDelete'].includes(action)) {
          if (!identity) throw invalid('Task ID is required.');
          const tRes = await db.query(`${TASK_SELECT_SQL} where t.project_id = $1 and t.id = $2`, [ctx.id, identity]);
          const t = tRes.rows[0];
          if (!t) throw notFound('Official task not found.');
          if (t.state === 'cancelled') throw conflict('Cannot modify subtasks on a cancelled task.');
          if (actor.role === 'student' && !t.body.owners.some((o) => o.id === actor.id)) {
            throw forbidden('Only assigned task owners or the project mentor can manage subtasks.');
          }

          if (action === 'subtaskAdd') {
            const { title } = subtaskInput(input);
            const ins = await db.query(
              `insert into projexa.task_subtasks(task_id, project_id, title, position, created_by)
               select $1, $2, $3, coalesce(max(position), 0) + 1, $4
               from projexa.task_subtasks where task_id = $1
               returning id`,
              [identity, ctx.id, title, actor.id],
            );
            await recordTaskEvent(db, actor, ctx, {
              taskId: identity,
              kind: 'TASK_SUBTASK_ADDED',
              summary: `Subtask added · ${title}`,
              extra: { subtaskId: ins.rows[0].id },
            });
            return { id: ins.rows[0].id };
          }

          const subtaskId = uuidParam(input.subtaskId, 'Subtask ID');
          const stRes = await db.query(
            `select * from projexa.task_subtasks where id = $1 and task_id = $2`,
            [subtaskId, identity],
          );
          const st = stRes.rows[0];
          if (!st) throw notFound('Subtask not found.');

          if (action === 'subtaskToggle') {
            const nextCompleted = !st.completed;
            await db.query(
              `update projexa.task_subtasks
               set completed = $2,
                   completed_by = $3,
                   completed_at = case when $2 then now() else null end,
                   updated_at = now()
               where id = $1`,
              [subtaskId, nextCompleted, nextCompleted ? actor.id : null],
            );
            return { id: subtaskId, completed: nextCompleted };
          }

          await db.query(`delete from projexa.task_subtasks where id = $1`, [subtaskId]);
          return { deleted: true };
        }

        // 10. Task Comments
        if (action === 'commentAdd') {
          if (!identity) throw invalid('Task ID is required.');
          const tRes = await db.query(`${TASK_SELECT_SQL} where t.project_id = $1 and t.id = $2`, [ctx.id, identity]);
          const t = tRes.rows[0];
          if (!t) throw notFound('Official task not found.');
          const { body } = commentInput(input);

          const ins = await db.query(
            `insert into projexa.task_comments(task_id, project_id, author_id, body)
             values($1, $2, $3, $4)
             returning id`,
            [identity, ctx.id, actor.id, body],
          );
          await recordTaskEvent(db, actor, ctx, {
            taskId: identity,
            kind: 'TASK_COMMENT_ADDED',
            summary: `Comment added on ${t.body.title}`,
            extra: { commentId: ins.rows[0].id },
          });
          const recipients = [ctx.mentor_id, ...t.body.owners.map((o) => o.id)].filter((id) => id !== actor.id);
          await notifyTaskUsers(db, ctx, recipients, {
            eventType: 'TASK_COMMENT_ADDED',
            title: 'New comment on task',
            message: `${actor.fullName} commented on "${t.body.title}".`,
            taskId: identity,
          });
          return { id: ins.rows[0].id };
        }

        // 11. Proposal Save / Submit / Cancel / Mentor Review (Approve, Modify & Approve, Request Changes, Deny)
        if (!identity) throw invalid('Task proposal ID is required.');
        const qRes = await db.query(
          `select * from projexa.task_proposals where project_id = $1 and id = $2 for update`,
          [ctx.id, identity],
        );
        const q = qRes.rows[0];
        checkRevision(q);
        const key = q.target_id ?? q.id;

        if (action === 'cancelProposal') {
          requireStudentRole();
          if (!['draft', 'corrections', 'rejected'].includes(q.state)) {
            throw conflict('Only uncertified draft, correction, or rejected proposals can be cancelled.');
          }
          if (q.author !== actor.id && ctx.leader_id !== actor.id) {
            throw forbidden('Only the proposal author or Team Leader can cancel this draft.');
          }
          await db.query(
            `update projexa.task_proposals set state = 'cancelled', revision = revision + 1, updated_at = now() where id = $1`,
            [q.id],
          );
          await recordTaskEvent(db, actor, ctx, {
            taskId: key,
            kind: 'TASK_PROPOSAL_CANCELLED',
            summary: `Task proposal cancelled · ${q.draft?.title || 'Untitled'}`,
            extra: { proposalId: q.id },
          });
          return { id: q.id, state: 'cancelled' };
        }

        if (action === 'save' || action === 'submit') {
          requireStudentRole();
          if (!['draft', 'rejected', 'corrections'].includes(q.state)) {
            throw conflict('This task proposal is locked while pending review or already approved.');
          }
          const isSubmit = action === 'submit';
          const body = studentProposalBody(input.body ?? q.draft, isSubmit, actor.id);
          await validateTargets(db, ctx, body, key);

          if (isSubmit) {
            const dupRes = await db.query(
              `select 1 from projexa.task_proposals
               where project_id = $1 and id <> $2 and state = 'submitted' and lower(btrim(draft->>'title')) = lower(btrim($3))
               limit 1`,
              [ctx.id, q.id, body.title],
            );
            if (dupRes.rows.length > 0) {
              throw conflict('An identical task proposal is already pending mentor review.');
            }
            await db.query(
              `insert into projexa.task_versions(proposal_id, revision, body, actor)
               values($1, $2, $3::jsonb, $4)`,
              [q.id, q.revision + 1, JSON.stringify(body), actor.id],
            );
          }
          await db.query(
            `update projexa.task_proposals
             set draft = $2::jsonb, state = $3, revision = revision + 1, updated_at = now()
             where id = $1`,
            [q.id, JSON.stringify(body), isSubmit ? 'submitted' : 'draft'],
          );
          await recordTaskEvent(db, actor, ctx, {
            taskId: key,
            kind: isSubmit ? 'TASK_SUBMITTED' : 'TASK_DRAFT_SAVED',
            summary: isSubmit
              ? `Task proposal submitted for mentor review · ${body.title}`
              : `Task draft saved · ${body.title || 'Untitled'}`,
            extra: { proposalId: q.id },
          });
          if (isSubmit) {
            const memRes = await db.query(
              `select student_id from projexa.team_memberships where team_id = $1 and ended_at is null`,
              [ctx.team_id],
            );
            const teammates = memRes.rows.map((r) => r.student_id).filter((id) => id !== actor.id);
            await notifyTaskUsers(db, ctx, [ctx.mentor_id, ...teammates], {
              eventType: 'TASK_PROPOSAL_SUBMITTED',
              title: q.target_id ? 'Task update submitted for review' : 'New task proposal submitted',
              message: `${actor.fullName} submitted "${body.title}" for mentor review.`,
              taskId: key,
              dedupKey: `task-prop-sub:${q.id}:${q.revision + 1}`,
            });
          }
          return { id: q.id, state: isSubmit ? 'submitted' : 'draft' };
        }

        if (action !== 'review') {
          throw invalid('Unknown task action.');
        }

        requireMentorRole('Only the assigned mentor may review task proposals.');
        const rawDecision = input.decision;
        const reason = cleanString(input.reason, 1000);

        const isModifyApprove = rawDecision === 'modify_approve';
        const dbDecision = ['approve', 'modify_approve', 'certified'].includes(rawDecision)
          ? 'certified'
          : rawDecision;

        if (!['certified', 'rejected', 'corrections'].includes(dbDecision)) {
          throw invalid('Choose a valid review decision.');
        }
        if ((isModifyApprove || dbDecision !== 'certified') && reason.length < 3) {
          throw invalid('Supply a meaningful reason or change summary (minimum 3 characters).');
        }
        if (q.state !== 'submitted') {
          throw conflict('This task proposal is no longer pending review.');
        }

        const versionId = uuidParam(input.versionId, 'Version ID');
        const vRes = await db.query(
          `select * from projexa.task_versions where proposal_id = $1 and revision = $2 and id = $3`,
          [q.id, q.revision, versionId],
        );
        const origVersion = vRes.rows[0];
        if (!origVersion) throw conflict('The submitted task version changed. Reload before reviewing.');

        let approvedVersion = origVersion;
        let cert = null;
        let nextProposalRevision = q.revision + 1;

        if (dbDecision === 'certified') {
          const mergedApproveBody = {
            ...(origVersion.body ?? {}),
            ...(input.body && typeof input.body === 'object' ? input.body : {}),
            ...(input.points !== undefined ? { points: input.points } : {}),
            ...(input.owners !== undefined ? { owners: input.owners } : {}),
          };
          cert = taskBody(mergedApproveBody, true);
          await validateTargets(db, ctx, cert, key);

          if (isModifyApprove) {
            // Preserve original student version unchanged; create new immutable mentor-modified version
            const modVerRes = await db.query(
              `insert into projexa.task_versions(
                 proposal_id, revision, body, actor, parent_version_id, is_mentor_modified, change_summary
               )
               values($1, $2, $3::jsonb, $4, $5, true, $6)
               returning *`,
              [q.id, q.revision + 1, JSON.stringify(cert), actor.id, origVersion.id, reason],
            );
            approvedVersion = modVerRes.rows[0];
            nextProposalRevision = q.revision + 2;
          }
        }

        const old = q.target_id
          ? (await db.query(`${TASK_SELECT_SQL} where t.id = $1`, [key])).rows[0] ?? null
          : null;

        await db.query(
          `insert into projexa.task_decisions(version_id, actor, decision, reason, certified)
           values($1, $2, $3, $4, $5::jsonb)`,
          [approvedVersion.id, actor.id, dbDecision, reason || null, cert ? JSON.stringify(cert) : null],
        );

        if (cert) {
          if (old) {
            await db.query(
              `update projexa.official_tasks
               set certification = $2,
                   title = $3,
                   due_on = $4::date,
                   points = $5,
                   requires_evidence = $6,
                   evidence_owners = $7::jsonb,
                   task_owners = case when state = 'completed' then task_owners else $7::jsonb end,
                   needs_reassignment = false,
                   revision = revision + 1,
                   updated_at = now()
               where id = $1`,
              [
                key,
                approvedVersion.id,
                cert.title,
                cert.due || null,
                cert.points,
                requiresEvidenceFromText(cert.evidence),
                JSON.stringify(cert.owners),
              ],
            );
            const evTable = await db.query(
              `select 1 from information_schema.tables where table_schema = 'projexa' and table_name = 'evidence_drafts'`,
            );
            if (evTable.rows.length > 0) {
              await db.query(
                `update projexa.evidence_drafts
                 set state = 'superseded'
                 where task_id = $1 and state = 'verified'`,
                [key],
              );
            }
          } else {
            await db.query(
              `insert into projexa.official_tasks(
                 id, project_id, certification, position, title, due_on, points,
                 requires_evidence, task_owners, evidence_owners, origin, originator_id, milestone_id
               )
               select
                 $1, $2, $3,
                 coalesce(max(position), 0) + 1,
                 $4, $5::date, $6, $7, $8::jsonb, $8::jsonb, 'student_proposal', $9, $10
               from projexa.official_tasks
               where project_id = $2 and state = 'todo'`,
              [
                key,
                ctx.id,
                approvedVersion.id,
                cert.title,
                cert.due || null,
                cert.points,
                requiresEvidenceFromText(cert.evidence),
                JSON.stringify(cert.owners),
                q.author,
                null,
              ],
            );
          }

          await db.query(`delete from projexa.task_dependencies where task_id = $1`, [key]);
          for (const dep of cert.dependencies) {
            await db.query(`insert into projexa.task_dependencies(project_id, task_id, prerequisite) values($1, $2, $3)`, [
              ctx.id,
              key,
              dep,
            ]);
          }

          if (isModifyApprove && Array.isArray(input.subtasks)) {
            await db.query(`delete from projexa.task_subtasks where task_id = $1`, [key]);
            for (const [idx, stTitle] of input.subtasks.entries()) {
              const cleaned = subtaskInput({ title: stTitle }).title;
              await db.query(
                `insert into projexa.task_subtasks(task_id, project_id, title, position, created_by)
                 values($1, $2, $3, $4, $5)`,
                [key, ctx.id, cleaned, idx + 1, actor.id],
              );
            }
          }
        }

        await db.query(
          `update projexa.task_proposals
           set state = $2,
               draft = coalesce($3::jsonb, draft),
               revision = $4,
               updated_at = now()
           where id = $1`,
          [q.id, dbDecision, cert ? JSON.stringify(cert) : null, nextProposalRevision],
        );

        const owners = [...(cert?.owners ?? origVersion.body.owners ?? []), ...(old?.body.owners ?? [])].map((o) => o.id);
        const eventKind = isModifyApprove
          ? 'TASK_PROPOSAL_MODIFIED_APPROVED'
          : dbDecision === 'certified'
            ? old
              ? 'TASK_REASSIGNED'
              : 'TASK_PROPOSAL_APPROVED'
            : dbDecision === 'corrections'
              ? 'TASK_PROPOSAL_CORRECTIONS'
              : 'TASK_PROPOSAL_REJECTED';

        await recordTaskEvent(db, actor, ctx, {
          taskId: key,
          kind: eventKind,
          summary: isModifyApprove
            ? `Task proposal modified & approved · ${cert.title}`
            : dbDecision === 'certified'
              ? `Task ${q.target_id ? 'update' : 'proposal'} approved · ${cert.title}`
              : `Task proposal ${dbDecision} · ${origVersion.body.title}`,
          reason: reason || null,
          extra: {
            proposalId: q.id,
            originalVersionId: origVersion.id,
            versionId: approvedVersion.id,
            isMentorModified: isModifyApprove,
            previous: old?.body ?? origVersion.body,
            approved: cert,
          },
        });
        await recordAuditEvent(db, {
          actorId: actor.id,
          actorRole: actor.role,
          teamId: ctx.team_id,
          action: eventKind,
          reason: reason || `Task "${cert?.title ?? origVersion.body.title}" ${dbDecision}.`,
          metadata: {
            projectId: ctx.id,
            taskId: key,
            proposalId: q.id,
            originalVersionId: origVersion.id,
            versionId: approvedVersion.id,
            isMentorModified: isModifyApprove,
          },
        });

        const teamMembersRes = dbDecision === 'certified'
          ? await db.query(`select student_id from projexa.team_memberships where team_id = $1 and ended_at is null`, [ctx.team_id])
          : { rows: [] };
        const activeMemberIds = teamMembersRes.rows.map((r) => r.student_id);
        const notifRecipients = [...new Set([...activeMemberIds, q.author, origVersion.actor, ...owners])].filter((id) => id !== actor.id);
        await notifyTaskUsers(db, ctx, notifRecipients, {
          eventType: eventKind,
          title: isModifyApprove
            ? 'Task proposal modified & approved'
            : dbDecision === 'certified'
              ? old
                ? 'Official task updated'
                : 'Task proposal approved'
              : dbDecision === 'corrections'
                ? 'Task proposal changes requested'
                : 'Task proposal denied',
          message: isModifyApprove
            ? `${actor.fullName} modified and approved "${cert.title}". Summary: ${reason}`
            : dbDecision === 'certified'
              ? `${actor.fullName} approved "${cert.title}" (${cert.points} pts). It is now in My To-Do and Team Kanban.`
              : `${actor.fullName} marked "${origVersion.body.title}" as ${dbDecision === 'corrections' ? 'needing changes' : 'denied'}. Reason: ${reason}`,
          taskId: key,
          priority: dbDecision === 'certified' ? 'normal' : 'important',
          dedupKey: `task-prop-rev:${q.id}:${approvedVersion.id}`,
        });

        return { id: key, decision: rawDecision, versionId: approvedVersion.id, isMentorModified: isModifyApprove };
      });
      if (
        teamIdForSnapshot &&
        ['review', 'mentorAssign', 'mentorUpdateAllocation', 'reviewCompletion', 'reopen', 'cancelTask'].includes(input?.action)
      ) {
        await safeRecordTeamSnapshot(pool, teamIdForSnapshot, `task_${input.action}`);
      }
      return result;
    },

    async adminTasksMonitoring(actor, query = {}) {
      requireAdmin(actor, 'Only administrators can access institutional task monitoring.');

      const search = cleanString(query.search, 120).toLowerCase();
      const mentorId = query.mentorId ? uuidParam(query.mentorId, 'Mentor ID') : null;
      const sessionId = query.sessionId ? uuidParam(query.sessionId, 'Session ID') : null;
      const department = cleanString(query.department, 120);

      const [projectsRes, statsRes, mentorsRes, sessionsRes, deptsRes] = await Promise.all([
        pool.query(
          `${PROJECT_SUMMARY_SQL}
           where p.approved_version_id is not null
             and ($3::uuid is null or t.mentor_id = $3)
             and ($4::uuid is null or t.session_id = $4)
             and ($5::text = '' or lower(trim(s.department)) = lower(trim($5)))
             and ($6::text = '' or lower(coalesce(v.proposal->>'title', p.title, t.name)) like '%' || $6 || '%' or lower(t.name) like '%' || $6 || '%' or lower(coalesce(p.project_code, '')) like '%' || $6 || '%')
           order by p.updated_at desc`,
          [actor.id, actor.role, mentorId, sessionId, department, search],
        ),
        pool.query(
          `select
             (select count(*)::int from projexa.projects where approved_version_id is not null) as "approvedProjects",
             (select count(*)::int from projexa.official_tasks where state <> 'cancelled') as "totalCertified",
             (select count(*)::int from projexa.official_tasks where state = 'todo') as todo,
             (select count(*)::int from projexa.official_tasks where state = 'in_progress') as "inProgress",
             (select count(*)::int from projexa.official_tasks where state = 'in_review') as "inReview",
             (select count(*)::int from projexa.official_tasks where state = 'completed') as completed,
             (select count(*)::int from projexa.official_tasks where state = 'cancelled') as cancelled,
             (select count(*)::int from projexa.official_tasks where state not in ('completed', 'cancelled') and due_on < projexa.institution_date()) as overdue,
             (select count(distinct dep.task_id)::int from projexa.task_dependencies dep join projexa.official_tasks cur on cur.id = dep.task_id join projexa.official_tasks pre on pre.id = dep.prerequisite where cur.state <> 'cancelled' and pre.state not in ('completed', 'cancelled')) as blocked,
             (select count(*)::int from projexa.task_proposals where state = 'submitted' and target_id is null) as "pendingProposals",
             (select count(*)::int from projexa.task_proposals where state = 'submitted' and target_id is not null) as "pendingChanges"`,
        ),
        pool.query(`select id, full_name as "fullName" from projexa.profiles where role = 'mentor' and status = 'active' order by full_name asc`),
        pool.query(`select id, code, label, academic_year as "academicYear", semester, department, eligible_batches as "eligibleBatches", state::text as state, (state::text = 'active') as open from projexa.academic_sessions order by label asc`),
        pool.query(`select distinct department from projexa.academic_sessions order by department asc`),
      ]);

      return {
        stats: statsRes.rows[0],
        items: projectsRes.rows,
        facets: {
          mentors: mentorsRes.rows,
          sessions: sessionsRes.rows,
          departments: deptsRes.rows.map((r) => r.department),
        },
      };
    },
  };
}
