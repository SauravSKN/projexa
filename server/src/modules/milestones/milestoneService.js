import { requireAdmin } from '../accounts/authorization.js';
import { ApiError, uuidParam } from '../accounts/validation.js';
import { recordAuditEvent } from '../audit/auditHelper.js';
import { notifyMany } from '../notifications/notificationService.js';
import {
  cleanDate,
  cleanText,
  completionSubmissionInput,
  computeMilestoneProgress,
  extensionRequestInput,
  milestoneBody,
} from './milestoneValidation.js';

const invalid = (msg) => new ApiError(400, 'VALIDATION_ERROR', msg);
const forbidden = (msg = 'You are not authorized to perform this action.') => new ApiError(403, 'FORBIDDEN', msg);
const notFound = (msg = 'Milestone record not found.') => new ApiError(404, 'NOT_FOUND', msg);
const conflict = (msg) => new ApiError(409, 'CONFLICT', msg);

export function createMilestoneService(pool) {
  async function withTx(fn) {
    const db = await pool.connect();
    try {
      await db.query('begin');
      const res = await fn(db);
      await db.query('commit');
      return res;
    } catch (err) {
      await db.query('rollback').catch(() => {});
      throw err;
    } finally {
      db.release();
    }
  }

  async function loadProjectContext(db, actor, projectId, { lock = false } = {}) {
    const pId = uuidParam(projectId, 'Project ID');
    const lockSql = lock ? 'for update of p, t' : '';
    const res = await db.query(
      `select
         p.*,
         coalesce(v.proposal->>'title', p.title, t.name) as approved_title,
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

    if (actor.role === 'student') {
      const mem = await db.query(
        `select 1 from projexa.team_memberships where team_id = $1 and student_id = $2 and ended_at is null`,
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
      throw conflict('An approved project proposal is required before planning milestones.');
    }

    return row;
  }

  async function getTeamReadiness(db, ctx) {
    const memRes = await db.query(
      `select student_id from projexa.team_memberships where team_id = $1 and ended_at is null`,
      [ctx.team_id],
    );
    const memberCount = memRes.rows.length;
    const blockers = [];
    if (ctx.team_state !== 'approved') blockers.push('Team must be finalized.');
    if (memberCount < 2) blockers.push('Team must have at least 2 active members.');
    if (!ctx.leader_id || !memRes.rows.some((m) => m.student_id === ctx.leader_id)) {
      blockers.push('Team must have an appointed active Team Leader.');
    }
    if (ctx.session_state !== 'active') blockers.push('Academic session is not active.');
    return { isReady: blockers.length === 0, blockers, memberCount, memberIds: memRes.rows.map((m) => m.student_id) };
  }

  async function recordMilestoneEvent(db, actor, ctx, { milestoneId, kind, summary, reason = null, extra = {} }) {
    await db.query(
      `insert into projexa.workflow_events(team_id, project_id, actor_id, kind, summary, reason, details)
       values($1, $2, $3, $4, $5, $6, $7::jsonb)`,
      [ctx.team_id, ctx.id, actor.id, kind, summary, reason, JSON.stringify({ milestoneId, ...extra })],
    );
  }

  async function notifyMilestoneUsers(db, ctx, recipients, { eventType, title, message, milestoneId, priority = 'normal', dedupKey = null }) {
    const uniqueIds = [...new Set((recipients ?? []).filter(Boolean))];
    if (!uniqueIds.length) return;
    await notifyMany(
      db,
      uniqueIds.map((uid) => ({
        recipientId: uid,
        eventType,
        category: 'milestone',
        priority,
        title,
        message,
        entityType: 'milestone',
        entityId: milestoneId,
        dedupKey: dedupKey ? `${dedupKey}:${uid}` : null,
        href:
          uid === ctx.mentor_id
            ? `/mentor/milestones/${ctx.id}?item=${milestoneId}`
            : `/student/milestones/${ctx.id}?item=${milestoneId}`,
      })),
    );
  }

  async function validateMilestoneTargets(db, ctx, body, milestoneId = null) {
    for (const tId of body.taskIds) {
      const tRes = await db.query(
        `select id, state from projexa.official_tasks where id = $1 and project_id = $2 and state <> 'cancelled'`,
        [tId, ctx.id],
      );
      if (tRes.rows.length === 0) {
        throw invalid('Select active official tasks belonging to this approved project.');
      }
      const existingLink = await db.query(
        `select milestone_id from projexa.milestone_tasks where task_id = $1`,
        [tId],
      );
      if (existingLink.rows.length > 0 && existingLink.rows[0].milestone_id !== milestoneId) {
        throw conflict('One or more selected tasks are already linked to another milestone.');
      }
    }

    for (const depId of body.dependencyIds) {
      if (depId === milestoneId) {
        throw invalid('A milestone cannot depend on itself.');
      }
      const mRes = await db.query(
        `select id from projexa.milestones where id = $1 and project_id = $2`,
        [depId, ctx.id],
      );
      if (mRes.rows.length === 0) {
        throw invalid('Select prerequisite milestones belonging to this project.');
      }
      if (milestoneId) {
        const cycleRes = await db.query(
          `with recursive chain(id) as (
             select $1::uuid
             union
             select d.prerequisite_id
             from projexa.milestone_dependencies d
             join chain c on c.id = d.milestone_id
           )
           select id from chain where id = $2`,
          [depId, milestoneId],
        );
        if (cycleRes.rows.length > 0) {
          throw conflict('These milestone dependencies would create a circular dependency.');
        }
      }
    }
  }

  async function syncMilestoneLinks(db, actor, projectId, milestoneId, taskIds, dependencyIds, reason = null) {
    const oldTasksRes = await db.query(`select task_id from projexa.milestone_tasks where milestone_id = $1`, [milestoneId]);
    const oldTaskSet = new Set(oldTasksRes.rows.map((r) => r.task_id));
    const newTaskSet = new Set(taskIds);

    for (const oldId of oldTaskSet) {
      if (!newTaskSet.has(oldId)) {
        await db.query(`delete from projexa.milestone_tasks where milestone_id = $1 and task_id = $2`, [milestoneId, oldId]);
        await db.query(`update projexa.official_tasks set milestone_id = null where id = $1 and milestone_id = $2`, [oldId, milestoneId]);
        await db.query(
          `insert into projexa.milestone_link_history(milestone_id, project_id, action, target_id, actor_id, reason)
           values($1, $2, 'task_removed', $3, $4, $5)`,
          [milestoneId, projectId, oldId, actor.id, reason || 'Updated milestone task scope'],
        );
      }
    }
    for (const newId of newTaskSet) {
      if (!oldTaskSet.has(newId)) {
        await db.query(
          `insert into projexa.milestone_tasks(project_id, milestone_id, task_id) values($1, $2, $3) on conflict do nothing`,
          [projectId, milestoneId, newId],
        );
        await db.query(`update projexa.official_tasks set milestone_id = $2 where id = $1`, [newId, milestoneId]);
        await db.query(
          `insert into projexa.milestone_link_history(milestone_id, project_id, action, target_id, actor_id, reason)
           values($1, $2, 'task_linked', $3, $4, $5)`,
          [milestoneId, projectId, newId, actor.id, reason || 'Linked official task to milestone'],
        );
      }
    }

    const oldDepsRes = await db.query(`select prerequisite_id from projexa.milestone_dependencies where milestone_id = $1`, [milestoneId]);
    const oldDepSet = new Set(oldDepsRes.rows.map((r) => r.prerequisite_id));
    const newDepSet = new Set(dependencyIds);

    for (const oldDep of oldDepSet) {
      if (!newDepSet.has(oldDep)) {
        await db.query(`delete from projexa.milestone_dependencies where milestone_id = $1 and prerequisite_id = $2`, [milestoneId, oldDep]);
        await db.query(
          `insert into projexa.milestone_link_history(milestone_id, project_id, action, target_id, actor_id, reason)
           values($1, $2, 'dependency_removed', $3, $4, $5)`,
          [milestoneId, projectId, oldDep, actor.id, reason || 'Updated milestone dependencies'],
        );
      }
    }
    for (const newDep of newDepSet) {
      if (!oldDepSet.has(newDep)) {
        await db.query(
          `insert into projexa.milestone_dependencies(project_id, milestone_id, prerequisite_id) values($1, $2, $3) on conflict do nothing`,
          [projectId, milestoneId, newDep],
        );
        await db.query(
          `insert into projexa.milestone_link_history(milestone_id, project_id, action, target_id, actor_id, reason)
           values($1, $2, 'dependency_added', $3, $4, $5)`,
          [milestoneId, projectId, newDep, actor.id, reason || 'Added prerequisite milestone'],
        );
      }
    }
  }

  async function hydrateMilestones(db, projectIds, institutionDate) {
    if (!projectIds.length) return new Map();

    const [msRes, tasksRes, depsRes, compRes, extRes, propVerRes] = await Promise.all([
      db.query(
        `select m.*,
                m.starts_on::text as "startsOn",
                m.due_on::text as "dueOn",
                m.completed_at::text as "completedAt",
                m.reopened_at::text as "reopenedAt",
                orig.full_name as "originatorName",
                cmp.full_name as "completedByName",
                reo.full_name as "reopenedByName"
         from projexa.milestones m
         join projexa.profiles orig on orig.id = m.originator_id
         left join projexa.profiles cmp on cmp.id = m.completed_by
         left join projexa.profiles reo on reo.id = m.reopened_by
         where m.project_id = any($1::uuid[])
         order by m.position asc, m.due_on asc nulls last, m.id asc`,
        [projectIds],
      ),
      db.query(
        `select mt.milestone_id,
                ot.id,
                ot.title,
                ot.state,
                ot.points,
                ot.due_on::text as "dueOn",
                ot.certification,
                ot.completion_certification as "completionCertification",
                coalesce(cte.eligible, false) as "evidenceEligible",
                coalesce(cte.submitted_count, 0) as "evidenceCount",
                (select count(*)::int from projexa.evidence_items ei where ei.task_id = ot.id and ei.state = 'verified') as "verifiedEvidenceCount"
         from projexa.milestone_tasks mt
         join projexa.official_tasks ot on ot.id = mt.task_id
         left join projexa.current_task_evidence cte on cte.task_id = ot.id
         where mt.project_id = any($1::uuid[])
         order by ot.position asc, ot.id asc`,
        [projectIds],
      ),
      db.query(
        `select d.milestone_id, p.id, p.title, p.state, p.needs_reassessment as "needsReassessment", p.due_on::text as "dueOn"
         from projexa.milestone_dependencies d
         join projexa.milestones p on p.id = d.prerequisite_id
         where d.project_id = any($1::uuid[])
         order by p.position asc`,
        [projectIds],
      ),
      db.query(
        `select s.id, s.milestone_id as "milestoneId", s.approved_version_id as "approvedVersionId",
                s.submitted_by as "submittedBy", sb.full_name as "submittedByName",
                s.summary, s.outcomes_achieved as "outcomesAchieved", s.limitations,
                s.task_certifications as "taskCertifications", s.evidence_versions as "evidenceVersions",
                s.submitted_at::text as "submittedAt",
                r.decision, r.feedback, rv.full_name as "reviewerName", r.reviewed_at::text as "reviewedAt"
         from projexa.milestone_completion_submissions s
         join projexa.profiles sb on sb.id = s.submitted_by
         left join projexa.milestone_completion_reviews r on r.submission_id = s.id
         left join projexa.profiles rv on rv.id = r.reviewer_id
         where s.project_id = any($1::uuid[])
         order by s.submitted_at desc`,
        [projectIds],
      ),
      db.query(
        `select e.id, e.milestone_id as "milestoneId", m.title as "milestoneTitle",
                e.current_due_on::text as "currentDueOn", e.requested_due_on::text as "requestedDueOn",
                e.approved_due_on::text as "approvedDueOn", e.reason, e.state,
                rb.full_name as "requestedByName", rv.full_name as "reviewedByName",
                e.decision_reason as "decisionReason", e.created_at::text as "createdAt", e.reviewed_at::text as "reviewedAt"
         from projexa.milestone_extension_requests e
         join projexa.milestones m on m.id = e.milestone_id
         join projexa.profiles rb on rb.id = e.requested_by
         left join projexa.profiles rv on rv.id = e.reviewed_by
         where e.project_id = any($1::uuid[])
         order by e.created_at desc`,
        [projectIds],
      ),
      db.query(
        `select mp.target_milestone_id, mp.id as prop_id,
                v.id, v.proposal_id as "proposalId", v.revision, v.body,
                a.full_name as "actorName", v.parent_version_id as "parentVersionId",
                v.is_mentor_modified as "isMentorModified", v.change_summary as "changeSummary",
                v.created_at::text as "createdAt",
                d.decision, d.reason, rv.full_name as "reviewerName", d.created_at::text as "decidedAt"
         from projexa.milestone_proposal_versions v
         join projexa.milestone_proposals mp on mp.id = v.proposal_id
         join projexa.profiles a on a.id = v.actor_id
         left join projexa.milestone_proposal_decisions d on d.version_id = v.id
         left join projexa.profiles rv on rv.id = d.actor_id
         where mp.project_id = any($1::uuid[])
         order by v.created_at desc`,
        [projectIds],
      ),
    ]);

    const tasksByMs = new Map();
    for (const t of tasksRes.rows) {
      if (!tasksByMs.has(t.milestone_id)) tasksByMs.set(t.milestone_id, []);
      tasksByMs.get(t.milestone_id).push(t);
    }

    const depsByMs = new Map();
    for (const d of depsRes.rows) {
      if (!depsByMs.has(d.milestone_id)) depsByMs.set(d.milestone_id, []);
      depsByMs.get(d.milestone_id).push(d);
    }

    const compByMs = new Map();
    for (const c of compRes.rows) {
      if (!compByMs.has(c.milestoneId)) compByMs.set(c.milestoneId, []);
      compByMs.get(c.milestoneId).push(c);
    }

    const extByMs = new Map();
    for (const e of extRes.rows) {
      if (!extByMs.has(e.milestoneId)) extByMs.set(e.milestoneId, []);
      extByMs.get(e.milestoneId).push(e);
    }

    const versByMs = new Map();
    for (const v of propVerRes.rows) {
      const mId = v.target_milestone_id ?? v.prop_id;
      if (!versByMs.has(mId)) versByMs.set(mId, []);
      versByMs.get(mId).push(v);
    }

    const byProject = new Map(projectIds.map((pid) => [pid, []]));
    for (const m of msRes.rows) {
      const tasks = tasksByMs.get(m.id) ?? [];
      const prerequisites = depsByMs.get(m.id) ?? [];
      const progress = computeMilestoneProgress(tasks);
      const blocked = prerequisites.some((p) => p.state !== 'completed' || p.needsReassessment);
      const overdue = Boolean(
        m.dueOn && m.dueOn < institutionDate && !['completed', 'in_review'].includes(m.state),
      );
      let effectiveState = m.state;
      if (effectiveState === 'upcoming' && tasks.some((t) => ['in_progress', 'in_review', 'completed'].includes(t.state))) {
        effectiveState = 'in_progress';
      }
      const allTasksCertified =
        progress.taskCount > 0 &&
        tasks.filter((t) => t.state !== 'cancelled').every((t) => t.state === 'completed' && Boolean(t.completionCertification));
      const readyForCompletion =
        !['completed', 'in_review'].includes(effectiveState) && allTasksCertified && !blocked;

      byProject.get(m.project_id).push({
        id: m.id,
        projectId: m.project_id,
        approvedVersionId: m.approved_version_id,
        origin: m.origin,
        originatorName: m.originatorName,
        title: m.title,
        description: m.description,
        outcomes: m.outcomes,
        startsOn: m.startsOn,
        dueOn: m.dueOn,
        position: m.position,
        state: effectiveState,
        needsReassessment: m.needs_reassessment,
        revision: m.revision,
        ...progress,
        overdue,
        blocked,
        readyForCompletion,
        tasks,
        prerequisites,
        completions: compByMs.get(m.id) ?? [],
        extensions: extByMs.get(m.id) ?? [],
        versions: versByMs.get(m.id) ?? [],
        completedAt: m.completedAt,
        completedByName: m.completedByName,
        reopenedAt: m.reopenedAt,
        reopenedByName: m.reopenedByName,
        reopenReason: m.reopen_reason,
      });
    }
    return byProject;
  }

  return {
    async listProjects(actor) {
      let scopeSql = '$1::uuid is not null';
      if (actor.role === 'student') {
        scopeSql = `exists (
          select 1 from projexa.team_memberships tm
          where tm.team_id = t.id and tm.student_id = $1 and tm.ended_at is null
        )`;
      } else if (actor.role === 'mentor') {
        scopeSql = 't.mentor_id = $1';
      } else if (actor.role !== 'admin') {
        throw forbidden();
      }

      const res = await pool.query(
        `select
           p.id,
           p.project_code as "projectCode",
           coalesce(v.proposal->>'title', p.title, t.name) as title,
           t.name as team,
           t.group_number as "groupNumber",
           s.label as session,
           s.department,
           m.full_name as "mentorName",
           (select count(*)::int from projexa.milestones ms where ms.project_id = p.id) as "totalMilestones",
           (select count(*)::int from projexa.milestones ms where ms.project_id = p.id and ms.state = 'completed') as "completedMilestones",
           (select count(*)::int from projexa.milestones ms where ms.project_id = p.id and ms.state = 'in_review') as "inReviewMilestones",
           (select count(*)::int from projexa.milestone_proposals mp where mp.project_id = p.id and mp.state = 'submitted') as "pendingProposals",
           (select count(*)::int from projexa.milestone_extension_requests me where me.project_id = p.id and me.state = 'pending') as "pendingExtensions",
           (select count(*)::int from projexa.milestones ms where ms.project_id = p.id and ms.state not in ('completed', 'in_review') and ms.due_on < projexa.institution_date()) as "overdueMilestones",
           (select count(*)::int from projexa.milestones ms where ms.project_id = p.id and ms.needs_reassessment = true) as "needsReassessment"
         from projexa.projects p
         join projexa.project_versions v on v.id = p.approved_version_id
         join projexa.teams t on t.id = p.team_id
         join projexa.academic_sessions s on s.id = t.session_id
         join projexa.profiles m on m.id = t.mentor_id
         where p.approved_version_id is not null and ${scopeSql}
         order by p.updated_at desc`,
        [actor.id],
      );
      return res.rows;
    },

    async getWorkspace(actor, projectId) {
      const ctx = await loadProjectContext(pool, actor, projectId);
      const dateRes = await pool.query(`select projexa.institution_date()::text as today`);
      const institutionDate = dateRes.rows[0]?.today ?? new Date().toISOString().slice(0, 10);

      const [msMap, proposalsRes, propVersRes, availTasksRes, pendingTasksRes, linkHistRes, wfHistRes, readiness] =
        await Promise.all([
          hydrateMilestones(pool, [ctx.id], institutionDate),
          pool.query(
            `select mp.id, mp.project_id as "projectId", mp.target_milestone_id as "targetMilestoneId",
                    mp.origin, mp.state, mp.revision, mp.draft, mp.reason,
                    mp.author_id as "authorId", u.full_name as "authorName", mp.updated_at::text as "updatedAt"
             from projexa.milestone_proposals mp
             join projexa.profiles u on u.id = mp.author_id
             where mp.project_id = $1
             order by mp.updated_at desc`,
            [ctx.id],
          ),
          pool.query(
            `select v.id, v.proposal_id as "proposalId", v.revision, v.body,
                    a.full_name as "actorName", v.parent_version_id as "parentVersionId",
                    v.is_mentor_modified as "isMentorModified", v.change_summary as "changeSummary",
                    v.created_at::text as "createdAt",
                    d.decision, d.reason, rv.full_name as "reviewerName", d.created_at::text as "decidedAt"
             from projexa.milestone_proposal_versions v
             join projexa.milestone_proposals mp on mp.id = v.proposal_id
             join projexa.profiles a on a.id = v.actor_id
             left join projexa.milestone_proposal_decisions d on d.version_id = v.id
             left join projexa.profiles rv on rv.id = d.actor_id
             where mp.project_id = $1
             order by v.created_at desc`,
            [ctx.id],
          ),
          pool.query(
            `select ot.id, ot.title, ot.state, ot.points, mt.milestone_id as "milestoneId"
             from projexa.official_tasks ot
             left join projexa.milestone_tasks mt on mt.task_id = ot.id
             where ot.project_id = $1 and ot.state <> 'cancelled'
             order by ot.position asc, ot.id asc`,
            [ctx.id],
          ),
          pool.query(
            `select tp.id, coalesce(tp.draft->>'title', 'Untitled') as title, tp.state,
                    nullif(tp.draft->>'milestoneId', '')::uuid as "milestoneId"
             from projexa.task_proposals tp
             where tp.project_id = $1 and tp.state in ('draft', 'submitted', 'corrections')
             order by tp.updated_at desc`,
            [ctx.id],
          ),
          pool.query(
            `select lh.id, lh.milestone_id as "milestoneId", lh.action, lh.reason,
                    u.full_name as "actorName", lh.created_at::text as "createdAt"
             from projexa.milestone_link_history lh
             join projexa.profiles u on u.id = lh.actor_id
             where lh.project_id = $1
             order by lh.created_at desc
             limit 100`,
            [ctx.id],
          ),
          pool.query(
            `select e.kind, e.summary, e.reason, u.full_name as actor, e.created_at::text as "createdAt", e.details
             from projexa.workflow_events e
             join projexa.profiles u on u.id = e.actor_id
             where e.project_id = $1 and e.details ? 'milestoneId'
             order by e.created_at desc
             limit 100`,
            [ctx.id],
          ),
          getTeamReadiness(pool, ctx),
        ]);

      const versByProp = new Map();
      for (const v of propVersRes.rows) {
        if (!versByProp.has(v.proposalId)) versByProp.set(v.proposalId, []);
        versByProp.get(v.proposalId).push(v);
      }

      const proposals = proposalsRes.rows.map((p) => ({
        ...p,
        versions: versByProp.get(p.id) ?? [],
      }));

      return {
        id: ctx.id,
        projectCode: ctx.project_code,
        title: ctx.approved_title,
        teamId: ctx.team_id,
        team: ctx.team_name,
        groupNumber: ctx.group_number,
        sessionLabel: ctx.session_label,
        department: ctx.department,
        mentorName: ctx.mentor_name,
        isLeader: actor.id === ctx.leader_id,
        institutionDate,
        readiness: {
          isReady: readiness.isReady,
          blockers: readiness.blockers,
          memberCount: readiness.memberCount,
        },
        milestones: msMap.get(ctx.id) ?? [],
        proposals,
        availableTasks: availTasksRes.rows,
        pendingTaskProposals: pendingTasksRes.rows,
        linkHistory: linkHistRes.rows,
        history: wfHistRes.rows,
        role: actor.role,
        actor: actor.id,
      };
    },

    async executeAction(actor, projectId, input = {}) {
      if (actor.role === 'admin') {
        throw forbidden('Administrators have read-only monitoring access for milestone workflows.');
      }

      return withTx(async (db) => {
        const ctx = await loadProjectContext(db, actor, projectId, { lock: true });
        if (ctx.session_state !== 'active') {
          throw conflict('Academic session is closed. Milestone changes are disabled.');
        }

        const action = input?.action;
        const identity = input?.id ? uuidParam(input.id, 'Milestone or Proposal ID') : null;
        const requireStudentRole = () => {
          if (actor.role !== 'student') throw forbidden('Only active team students can perform this action.');
        };
        const requireMentorRole = (msg = 'Only the assigned mentor can perform this action.') => {
          if (actor.role !== 'mentor') throw forbidden(msg);
        };
        const checkRevision = (rec) => {
          if (!rec) throw notFound();
          if (rec.revision !== input?.revision) {
            throw conflict('This record changed since you loaded it. Reload and retry.');
          }
        };
        const readiness = await getTeamReadiness(db, ctx);

        // 1. Student Create Milestone Proposal / Modification Proposal
        if (action === 'createProposal') {
          requireStudentRole();
          const targetMilestoneId = input.targetMilestoneId ? uuidParam(input.targetMilestoneId, 'Target Milestone ID') : null;
          let baseBody = input.body ?? {};
          const reason = cleanText(input.reason, 1000);
          if (targetMilestoneId) {
            const msRes = await db.query(
              `select * from projexa.milestones where id = $1 and project_id = $2`,
              [targetMilestoneId, ctx.id],
            );
            const ms = msRes.rows[0];
            if (!ms) throw notFound('Official milestone not found.');
            if (reason.length < 3) throw invalid('Provide a modification reason (minimum 3 characters).');
            const [tRes, dRes] = await Promise.all([
              db.query(`select task_id from projexa.milestone_tasks where milestone_id = $1`, [ms.id]),
              db.query(`select prerequisite_id from projexa.milestone_dependencies where milestone_id = $1`, [ms.id]),
            ]);
            baseBody = {
              title: ms.title,
              description: ms.description,
              outcomes: ms.outcomes,
              startsOn: ms.starts_on ? new Date(ms.starts_on).toISOString().slice(0, 10) : '',
              dueOn: ms.due_on ? new Date(ms.due_on).toISOString().slice(0, 10) : '',
              position: ms.position,
              taskIds: tRes.rows.map((r) => r.task_id),
              dependencyIds: dRes.rows.map((r) => r.prerequisite_id),
              ...(input.body ?? {}),
            };
          }
          const body = milestoneBody(baseBody, false);
          const ins = await db.query(
            `insert into projexa.milestone_proposals(
               project_id, target_milestone_id, origin, state, draft, reason, author_id
             )
             values($1, $2, 'student_proposal', 'draft', $3::jsonb, $4, $5)
             returning id, revision`,
            [ctx.id, targetMilestoneId, JSON.stringify(body), reason || null, actor.id],
          );
          const prop = ins.rows[0];
          await recordMilestoneEvent(db, actor, ctx, {
            milestoneId: targetMilestoneId ?? prop.id,
            kind: 'MILESTONE_DRAFT_CREATED',
            summary: targetMilestoneId
              ? `Milestone modification draft created · ${body.title}`
              : `Milestone proposal draft created · ${body.title || 'Untitled'}`,
            extra: { proposalId: prop.id },
          });
          return prop;
        }

        // 2. Mentor Direct Official Milestone Creation
        if (action === 'mentorCreate') {
          requireMentorRole('Only the assigned mentor can directly create an official milestone.');
          const body = milestoneBody(input.body ?? {}, true);
          await validateMilestoneTargets(db, ctx, body, null);

          const propIns = await db.query(
            `insert into projexa.milestone_proposals(
               project_id, origin, state, revision, draft, author_id
             )
             values($1, 'mentor_created', 'approved', 1, $2::jsonb, $3)
             returning id`,
            [ctx.id, JSON.stringify(body), actor.id],
          );
          const msId = propIns.rows[0].id;

          const verIns = await db.query(
            `insert into projexa.milestone_proposal_versions(proposal_id, revision, body, actor_id)
             values($1, 1, $2::jsonb, $3)
             returning id`,
            [msId, JSON.stringify(body), actor.id],
          );
          const versionId = verIns.rows[0].id;

          await db.query(
            `insert into projexa.milestone_proposal_decisions(version_id, actor_id, decision, approved)
             values($1, $2, 'approved', $3::jsonb)`,
            [versionId, actor.id, JSON.stringify(body)],
          );

          await db.query(
            `insert into projexa.milestones(
               id, project_id, approved_version_id, origin, originator_id,
               title, description, outcomes, starts_on, due_on, position, state
             )
             values($1, $2, $3, 'mentor_created', $4, $5, $6, $7, $8::date, $9::date, $10, 'upcoming')`,
            [
              msId,
              ctx.id,
              versionId,
              actor.id,
              body.title,
              body.description,
              body.outcomes,
              body.startsOn || null,
              body.dueOn || null,
              body.position,
            ],
          );

          await syncMilestoneLinks(db, actor, ctx.id, msId, body.taskIds, body.dependencyIds, 'Initial mentor creation');

          await recordMilestoneEvent(db, actor, ctx, {
            milestoneId: msId,
            kind: 'MILESTONE_CREATED_BY_MENTOR',
            summary: `Mentor created official milestone · ${body.title}`,
            extra: { versionId },
          });
          await recordAuditEvent(db, {
            actorId: actor.id,
            actorRole: actor.role,
            teamId: ctx.team_id,
            action: 'MILESTONE_CREATED_BY_MENTOR',
            reason: `Created official milestone "${body.title}" (due ${body.dueOn}).`,
            metadata: { projectId: ctx.id, milestoneId: msId, versionId },
          });
          await notifyMilestoneUsers(db, ctx, readiness.memberIds, {
            eventType: 'MILESTONE_CREATED',
            title: 'New official milestone created',
            message: `${actor.fullName} created official milestone "${body.title}" (due ${body.dueOn}).`,
            milestoneId: msId,
            dedupKey: `ms-created:${msId}`,
          });
          return { id: msId, versionId };
        }

        // 3. Save / Submit / Cancel / Review Milestone Proposal or Modification
        if (['saveProposal', 'submitProposal', 'cancelProposal', 'reviewProposal'].includes(action)) {
          if (!identity) throw invalid('Milestone proposal ID is required.');
          const pRes = await db.query(
            `select * from projexa.milestone_proposals where id = $1 and project_id = $2 for update`,
            [identity, ctx.id],
          );
          const q = pRes.rows[0];
          checkRevision(q);
          const targetKey = q.target_milestone_id ?? q.id;

          if (action === 'cancelProposal') {
            requireStudentRole();
            if (!['draft', 'corrections', 'rejected'].includes(q.state)) {
              throw conflict('Only draft, correction, or rejected proposals can be cancelled.');
            }
            if (q.author_id !== actor.id && ctx.leader_id !== actor.id) {
              throw forbidden('Only the proposal author or Team Leader can cancel this draft.');
            }
            await db.query(
              `update projexa.milestone_proposals set state = 'cancelled', revision = revision + 1, updated_at = now() where id = $1`,
              [q.id],
            );
            return { id: q.id, state: 'cancelled' };
          }

          if (action === 'saveProposal' || action === 'submitProposal') {
            requireStudentRole();
            if (!['draft', 'corrections', 'rejected'].includes(q.state)) {
              throw conflict('This proposal is locked while pending review or already approved.');
            }
            const isSubmit = action === 'submitProposal';
            if (isSubmit && !readiness.isReady) {
              throw conflict(`Cannot submit milestone proposal: ${readiness.blockers[0]}`);
            }
            const body = milestoneBody(input.body ?? q.draft, isSubmit);
            await validateMilestoneTargets(db, ctx, body, q.target_milestone_id);

            const nextRev = q.revision + 1;
            if (isSubmit) {
              await db.query(
                `insert into projexa.milestone_proposal_versions(proposal_id, revision, body, actor_id)
                 values($1, $2, $3::jsonb, $4)`,
                [q.id, nextRev, JSON.stringify(body), actor.id],
              );
            }
            await db.query(
              `update projexa.milestone_proposals
               set draft = $2::jsonb,
                   reason = coalesce($3, reason),
                   state = $4,
                   revision = $5,
                   updated_at = now()
               where id = $1`,
              [q.id, JSON.stringify(body), cleanText(input.reason, 1000) || null, isSubmit ? 'submitted' : 'draft', nextRev],
            );
            await recordMilestoneEvent(db, actor, ctx, {
              milestoneId: targetKey,
              kind: isSubmit ? 'MILESTONE_PROPOSAL_SUBMITTED' : 'MILESTONE_DRAFT_SAVED',
              summary: isSubmit
                ? `Milestone ${q.target_milestone_id ? 'modification' : 'proposal'} submitted · ${body.title}`
                : `Milestone draft saved · ${body.title || 'Untitled'}`,
              extra: { proposalId: q.id },
            });
            if (isSubmit) {
              await notifyMilestoneUsers(db, ctx, [ctx.mentor_id], {
                eventType: q.target_milestone_id ? 'MILESTONE_MODIFICATION_SUBMITTED' : 'MILESTONE_PROPOSAL_SUBMITTED',
                title: q.target_milestone_id ? 'Milestone modification submitted' : 'New milestone proposal submitted',
                message: `${actor.fullName} submitted "${body.title}" for mentor review.`,
                milestoneId: targetKey,
                dedupKey: `ms-prop-sub:${q.id}:${nextRev}`,
              });
            }
            return { id: q.id, revision: nextRev, state: isSubmit ? 'submitted' : 'draft' };
          }

          // reviewProposal (Mentor 4 actions: approve, modify_approve, corrections, rejected)
          requireMentorRole('Only the assigned mentor can review milestone proposals.');
          if (q.state !== 'submitted') {
            throw conflict('This milestone proposal is no longer pending review.');
          }
          const rawDecision = input.decision;
          const reason = cleanText(input.reason, 1000);
          const isModifyApprove = rawDecision === 'modify_approve';
          const dbDecision = ['approve', 'modify_approve', 'approved'].includes(rawDecision) ? 'approved' : rawDecision;

          if (!['approved', 'corrections', 'rejected'].includes(dbDecision)) {
            throw invalid('Choose a valid review decision.');
          }
          if ((isModifyApprove || dbDecision !== 'approved') && reason.length < 3) {
            throw invalid('Provide a meaningful reason or change summary (minimum 3 characters).');
          }

          const versionId = uuidParam(input.versionId, 'Proposal Version ID');
          const vRes = await db.query(
            `select * from projexa.milestone_proposal_versions where id = $1 and proposal_id = $2 and revision = $3`,
            [versionId, q.id, q.revision],
          );
          const origVersion = vRes.rows[0];
          if (!origVersion) throw conflict('The submitted proposal version changed. Reload before reviewing.');

          let approvedVersion = origVersion;
          let approvedBody = null;
          let nextPropRev = q.revision + 1;

          if (dbDecision === 'approved') {
            if (!readiness.isReady) {
              throw conflict(`Cannot approve milestone: ${readiness.blockers[0]}`);
            }
            approvedBody = milestoneBody(isModifyApprove ? input.body : origVersion.body, true);
            await validateMilestoneTargets(db, ctx, approvedBody, q.target_milestone_id);

            if (isModifyApprove) {
              const modVer = await db.query(
                `insert into projexa.milestone_proposal_versions(
                   proposal_id, revision, body, actor_id, parent_version_id, is_mentor_modified, change_summary
                 )
                 values($1, $2, $3::jsonb, $4, $5, true, $6)
                 returning *`,
                [q.id, q.revision + 1, JSON.stringify(approvedBody), actor.id, origVersion.id, reason],
              );
              approvedVersion = modVer.rows[0];
              nextPropRev = q.revision + 2;
            }
          }

          await db.query(
            `insert into projexa.milestone_proposal_decisions(version_id, actor_id, decision, reason, approved)
             values($1, $2, $3, $4, $5::jsonb)`,
            [approvedVersion.id, actor.id, dbDecision, reason || null, approvedBody ? JSON.stringify(approvedBody) : null],
          );

          if (approvedBody) {
            if (q.target_milestone_id) {
              await db.query(
                `update projexa.milestones
                 set approved_version_id = $2,
                     title = $3,
                     description = $4,
                     outcomes = $5,
                     starts_on = $6::date,
                     due_on = $7::date,
                     position = $8,
                     needs_reassessment = case when state = 'completed' then true else needs_reassessment end,
                     revision = revision + 1,
                     updated_at = now()
                 where id = $1`,
                [
                  q.target_milestone_id,
                  approvedVersion.id,
                  approvedBody.title,
                  approvedBody.description,
                  approvedBody.outcomes,
                  approvedBody.startsOn || null,
                  approvedBody.dueOn || null,
                  approvedBody.position,
                ],
              );
              await syncMilestoneLinks(db, actor, ctx.id, q.target_milestone_id, approvedBody.taskIds, approvedBody.dependencyIds, reason || 'Approved modification');
            } else {
              await db.query(
                `insert into projexa.milestones(
                   id, project_id, approved_version_id, origin, originator_id,
                   title, description, outcomes, starts_on, due_on, position, state
                 )
                 values($1, $2, $3, 'student_proposal', $4, $5, $6, $7, $8::date, $9::date, $10, 'upcoming')`,
                [
                  q.id,
                  ctx.id,
                  approvedVersion.id,
                  q.author_id,
                  approvedBody.title,
                  approvedBody.description,
                  approvedBody.outcomes,
                  approvedBody.startsOn || null,
                  approvedBody.dueOn || null,
                  approvedBody.position,
                ],
              );
              await syncMilestoneLinks(db, actor, ctx.id, q.id, approvedBody.taskIds, approvedBody.dependencyIds, reason || 'Approved student proposal');
            }
          }

          await db.query(
            `update projexa.milestone_proposals
             set state = $2, draft = coalesce($3::jsonb, draft), revision = $4, updated_at = now()
             where id = $1`,
            [q.id, dbDecision, approvedBody ? JSON.stringify(approvedBody) : null, nextPropRev],
          );

          const kind = isModifyApprove
            ? 'MILESTONE_MODIFIED_APPROVED'
            : dbDecision === 'approved'
              ? q.target_milestone_id
                ? 'MILESTONE_MODIFICATION_APPROVED'
                : 'MILESTONE_PROPOSAL_APPROVED'
              : dbDecision === 'corrections'
                ? 'MILESTONE_CORRECTIONS_REQUESTED'
                : 'MILESTONE_PROPOSAL_DENIED';

          await recordMilestoneEvent(db, actor, ctx, {
            milestoneId: targetKey,
            kind,
            summary: `${kind.replaceAll('_', ' ')} · ${approvedBody?.title ?? origVersion.body.title}`,
            reason: reason || null,
            extra: { proposalId: q.id, versionId: approvedVersion.id, isMentorModified: isModifyApprove },
          });
          await recordAuditEvent(db, {
            actorId: actor.id,
            actorRole: actor.role,
            teamId: ctx.team_id,
            action: kind,
            reason: reason || `Milestone "${approvedBody?.title ?? origVersion.body.title}" ${dbDecision}.`,
            metadata: { projectId: ctx.id, milestoneId: targetKey, proposalId: q.id, versionId: approvedVersion.id },
          });
          await notifyMilestoneUsers(db, ctx, readiness.memberIds, {
            eventType: kind,
            title: isModifyApprove
              ? 'Milestone proposal modified & approved'
              : dbDecision === 'approved'
                ? 'Milestone proposal approved'
                : dbDecision === 'corrections'
                  ? 'Milestone changes requested'
                  : 'Milestone proposal denied',
            message: `${actor.fullName} ${isModifyApprove ? 'modified and approved' : dbDecision} "${approvedBody?.title ?? origVersion.body.title}".${reason ? ` Reason: ${reason}` : ''}`,
            milestoneId: targetKey,
            priority: dbDecision === 'approved' ? 'normal' : 'important',
            dedupKey: `ms-rev:${q.id}:${approvedVersion.id}`,
          });

          return { id: targetKey, decision: rawDecision, versionId: approvedVersion.id, isMentorModified: isModifyApprove };
        }

        // 4. Official Milestone Operations (linkTask, unlinkTask, setDependencies, reorder, submitCompletion, reviewCompletion, reopen, requestExtension, reviewExtension)
        if (action === 'reviewExtension') {
          requireMentorRole('Only the assigned mentor can review deadline extension requests.');
          const extId = uuidParam(input.extensionId, 'Extension Request ID');
          const eRes = await db.query(
            `select e.*, m.starts_on, m.title as milestone_title, m.revision as milestone_revision
             from projexa.milestone_extension_requests e
             join projexa.milestones m on m.id = e.milestone_id
             where e.id = $1 and e.project_id = $2
             for update of e, m`,
            [extId, ctx.id],
          );
          const ext = eRes.rows[0];
          if (!ext) throw notFound('Extension request not found.');
          if (ext.state !== 'pending') throw conflict('This extension request has already been decided.');

          const decision = input.decision; // approve, modify_approve, corrections, rejected
          const reason = cleanText(input.reason, 1000);
          if (!['approve', 'modify_approve', 'corrections', 'rejected'].includes(decision)) {
            throw invalid('Choose a valid extension review decision.');
          }
          if (decision !== 'approve' && reason.length < 3) {
            throw invalid('Provide a meaningful decision reason (minimum 3 characters).');
          }

          const finalDue =
            decision === 'modify_approve'
              ? cleanDate(input.approvedDueOn)
              : decision === 'approve'
                ? new Date(ext.requested_due_on).toISOString().slice(0, 10)
                : null;

          if ((decision === 'approve' || decision === 'modify_approve') && !finalDue) {
            throw invalid('Specify a valid approved deadline.');
          }
          if (finalDue && ext.starts_on && finalDue < new Date(ext.starts_on).toISOString().slice(0, 10)) {
            throw invalid('Approved deadline cannot be earlier than the milestone start date.');
          }

          const dbState = decision === 'modify_approve' ? 'approved' : decision === 'approve' ? 'approved' : decision;
          await db.query(
            `update projexa.milestone_extension_requests
             set state = $2, approved_due_on = $3::date, reviewed_by = $4, decision_reason = $5, reviewed_at = now()
             where id = $1`,
            [ext.id, dbState, finalDue, actor.id, reason || null],
          );

          if (dbState === 'approved') {
            await db.query(
              `update projexa.milestones set due_on = $2::date, revision = revision + 1, updated_at = now() where id = $1`,
              [ext.milestone_id, finalDue],
            );
          }

          const kind = dbState === 'approved' ? 'MILESTONE_EXTENSION_APPROVED' : dbState === 'corrections' ? 'MILESTONE_EXTENSION_CORRECTIONS' : 'MILESTONE_EXTENSION_DENIED';
          await recordMilestoneEvent(db, actor, ctx, {
            milestoneId: ext.milestone_id,
            kind,
            summary: `Deadline extension ${dbState} · ${ext.milestone_title}${finalDue ? ` (New due: ${finalDue})` : ''}`,
            reason: reason || null,
            extra: { extensionId: ext.id, finalDue },
          });
          await recordAuditEvent(db, {
            actorId: actor.id,
            actorRole: actor.role,
            teamId: ctx.team_id,
            action: kind,
            reason: reason || `Approved deadline extension to ${finalDue}.`,
            metadata: { projectId: ctx.id, milestoneId: ext.milestone_id, extensionId: ext.id, finalDue },
          });
          await notifyMilestoneUsers(db, ctx, readiness.memberIds, {
            eventType: kind,
            title: dbState === 'approved' ? 'Milestone deadline extended' : 'Deadline extension update',
            message:
              dbState === 'approved'
                ? `${actor.fullName} updated "${ext.milestone_title}" deadline to ${finalDue}.`
                : `${actor.fullName} marked extension for "${ext.milestone_title}" as ${dbState}. Reason: ${reason}`,
            milestoneId: ext.milestone_id,
            dedupKey: `ms-ext:${ext.id}:${dbState}`,
          });
          return { id: ext.id, state: dbState, approvedDueOn: finalDue };
        }

        // All remaining actions require an official milestone ID
        if (!identity) throw invalid('Official milestone ID is required.');
        const msRes = await db.query(
          `select * from projexa.milestones where id = $1 and project_id = $2 for update`,
          [identity, ctx.id],
        );
        const ms = msRes.rows[0];
        checkRevision(ms);

        if (action === 'linkTask' || action === 'unlinkTask') {
          requireMentorRole('Only the assigned mentor can directly manage milestone task links.');
          const taskId = uuidParam(input.taskId, 'Task ID');
          const reason = cleanText(input.reason, 500);
          if (action === 'unlinkTask') {
            if (reason.length < 3) throw invalid('Provide a reason for removing this task from the milestone.');
            const del = await db.query(
              `delete from projexa.milestone_tasks where milestone_id = $1 and task_id = $2 returning task_id`,
              [ms.id, taskId],
            );
            if (del.rowCount === 0) throw notFound('Task is not linked to this milestone.');
            await db.query(`update projexa.official_tasks set milestone_id = null where id = $1 and milestone_id = $2`, [taskId, ms.id]);
            await db.query(
              `insert into projexa.milestone_link_history(milestone_id, project_id, action, target_id, actor_id, reason)
               values($1, $2, 'task_removed', $3, $4, $5)`,
              [ms.id, ctx.id, taskId, actor.id, reason],
            );
          } else {
            const tRes = await db.query(
              `select id from projexa.official_tasks where id = $1 and project_id = $2 and state <> 'cancelled'`,
              [taskId, ctx.id],
            );
            if (tRes.rows.length === 0) throw invalid('Choose an active official task from this project.');
            const existing = await db.query(`select milestone_id from projexa.milestone_tasks where task_id = $1`, [taskId]);
            if (existing.rows.length > 0) throw conflict('This task is already linked to a milestone.');
            await db.query(`insert into projexa.milestone_tasks(project_id, milestone_id, task_id) values($1, $2, $3)`, [ctx.id, ms.id, taskId]);
            await db.query(`update projexa.official_tasks set milestone_id = $2 where id = $1`, [taskId, ms.id]);
            await db.query(
              `insert into projexa.milestone_link_history(milestone_id, project_id, action, target_id, actor_id, reason)
               values($1, $2, 'task_linked', $3, $4, $5)`,
              [ms.id, ctx.id, taskId, actor.id, reason || 'Linked by mentor'],
            );
          }
          await db.query(`update projexa.milestones set revision = revision + 1, updated_at = now() where id = $1`, [ms.id]);
          await recordAuditEvent(db, {
            actorId: actor.id,
            actorRole: actor.role,
            teamId: ctx.team_id,
            action: action === 'linkTask' ? 'MILESTONE_TASK_LINKED' : 'MILESTONE_TASK_REMOVED',
            reason: reason || 'Updated milestone task linkage.',
            metadata: { projectId: ctx.id, milestoneId: ms.id, taskId },
          });
          return { id: ms.id };
        }

        if (action === 'setDependencies') {
          requireMentorRole('Only the assigned mentor can update milestone dependencies.');
          const depIds = [...new Set((input.dependencyIds ?? []).map((d) => uuidParam(d, 'Prerequisite ID')))];
          await validateMilestoneTargets(db, ctx, { taskIds: [], dependencyIds: depIds }, ms.id);
          const curTasks = (await db.query(`select task_id from projexa.milestone_tasks where milestone_id = $1`, [ms.id])).rows.map((r) => r.task_id);
          await syncMilestoneLinks(db, actor, ctx.id, ms.id, curTasks, depIds, cleanText(input.reason, 500) || 'Mentor updated dependencies');
          await db.query(`update projexa.milestones set revision = revision + 1, updated_at = now() where id = $1`, [ms.id]);
          return { id: ms.id };
        }

        if (action === 'reorder') {
          requireMentorRole('Only the assigned mentor can reorder roadmap milestones.');
          const pos = Number(input.position);
          if (!Number.isInteger(pos) || pos < 1 || pos > 1000) throw invalid('Position must be between 1 and 1000.');
          await db.query(`update projexa.milestones set position = $2, revision = revision + 1, updated_at = now() where id = $1`, [ms.id, pos]);
          await db.query(
            `insert into projexa.milestone_link_history(milestone_id, project_id, action, actor_id, reason)
             values($1, $2, 'reordered', $3, $4)`,
            [ms.id, ctx.id, actor.id, `Moved to roadmap position ${pos}`],
          );
          return { id: ms.id, position: pos };
        }

        if (action === 'requestExtension') {
          requireStudentRole();
          if (ms.state === 'completed') throw conflict('Completed milestones cannot request deadline extensions.');
          const { requestedDueOn, reason } = extensionRequestInput(input);
          if (ms.starts_on && requestedDueOn < new Date(ms.starts_on).toISOString().slice(0, 10)) {
            throw invalid('Requested deadline cannot be earlier than the milestone start date.');
          }
          if (ms.due_on && requestedDueOn <= new Date(ms.due_on).toISOString().slice(0, 10)) {
            throw invalid('Requested deadline must be later than the current target deadline.');
          }
          const extIns = await db.query(
            `insert into projexa.milestone_extension_requests(
               milestone_id, project_id, current_due_on, requested_due_on, reason, requested_by
             )
             values($1, $2, $3, $4::date, $5, $6)
             returning id`,
            [ms.id, ctx.id, ms.due_on, requestedDueOn, reason, actor.id],
          );
          await recordMilestoneEvent(db, actor, ctx, {
            milestoneId: ms.id,
            kind: 'MILESTONE_EXTENSION_REQUESTED',
            summary: `Deadline extension requested for ${ms.title} (to ${requestedDueOn})`,
            reason,
            extra: { extensionId: extIns.rows[0].id },
          });
          await notifyMilestoneUsers(db, ctx, [ctx.mentor_id], {
            eventType: 'MILESTONE_EXTENSION_REQUESTED',
            title: 'Milestone deadline extension requested',
            message: `${actor.fullName} requested extending "${ms.title}" to ${requestedDueOn}. Reason: ${reason}`,
            milestoneId: ms.id,
            dedupKey: `ms-ext-req:${extIns.rows[0].id}`,
          });
          return { id: extIns.rows[0].id };
        }

        if (action === 'submitCompletion') {
          requireStudentRole();
          if (actor.id !== ctx.leader_id) {
            throw forbidden('Only the current Team Leader can submit milestone completion.');
          }
          if (!readiness.isReady) {
            throw conflict(`Cannot submit milestone completion: ${readiness.blockers[0]}`);
          }
          if (ms.state === 'completed' || ms.state === 'in_review') {
            throw conflict('This milestone is already completed or awaiting completion review.');
          }

          const { summary, outcomesAchieved, limitations, evidenceVersionIds } = completionSubmissionInput(input);

          const linkedTasksRes = await db.query(
            `select ot.id, ot.title, ot.state, ot.points, ot.certification, ot.completion_certification
             from projexa.milestone_tasks mt
             join projexa.official_tasks ot on ot.id = mt.task_id
             where mt.milestone_id = $1 and ot.state <> 'cancelled'`,
            [ms.id],
          );
          const linkedTasks = linkedTasksRes.rows;
          if (linkedTasks.length === 0) {
            throw conflict('Cannot submit completion for an empty milestone with no linked tasks.');
          }
          if (linkedTasks.some((t) => t.state !== 'completed' || !t.completion_certification)) {
            throw conflict('All linked official tasks must be completion-certified before submitting the milestone.');
          }

          const prereqsRes = await db.query(
            `select p.id, p.title, p.state, p.needs_reassessment
             from projexa.milestone_dependencies d
             join projexa.milestones p on p.id = d.prerequisite_id
             where d.milestone_id = $1`,
            [ms.id],
          );
          if (prereqsRes.rows.some((p) => p.state !== 'completed' || p.needs_reassessment)) {
            throw conflict('All prerequisite milestones must be completed before submitting this milestone.');
          }

          let selectedEvidence = [];
          if (evidenceVersionIds.length > 0) {
            const linkedTaskIds = linkedTasks.map((t) => t.id);
            const evRes = await db.query(
              `select ev.id as "versionId", ei.id as "evidenceId", ev.body->>'title' as title, ev.number, er.decision
               from projexa.evidence_versions ev
               join projexa.evidence_items ei on ei.id = ev.evidence_id
               left join projexa.evidence_reviews er on er.version_id = ev.id
               where ev.id = any($1::uuid[]) and ev.task_id = any($2::uuid[]) and ei.state <> 'draft'`,
              [evidenceVersionIds, linkedTaskIds],
            );
            if (evRes.rows.length !== evidenceVersionIds.length) {
              throw invalid('Selected evidence versions must belong to tasks linked to this milestone.');
            }
            selectedEvidence = evRes.rows;
          }

          const subIns = await db.query(
            `insert into projexa.milestone_completion_submissions(
               milestone_id, project_id, approved_version_id, submitted_by,
               summary, outcomes_achieved, limitations, task_certifications, evidence_versions
             )
             values($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb)
             returning id`,
            [
              ms.id,
              ctx.id,
              ms.approved_version_id,
              actor.id,
              summary,
              outcomesAchieved,
              limitations,
              JSON.stringify(
                linkedTasks.map((t) => ({
                  taskId: t.id,
                  title: t.title,
                  points: t.points,
                  certification: t.certification,
                  completionCertification: t.completion_certification,
                })),
              ),
              JSON.stringify(selectedEvidence),
            ],
          );

          await db.query(
            `update projexa.milestones set state = 'in_review', revision = revision + 1, updated_at = now() where id = $1`,
            [ms.id],
          );
          await recordMilestoneEvent(db, actor, ctx, {
            milestoneId: ms.id,
            kind: 'MILESTONE_COMPLETION_SUBMITTED',
            summary: `Milestone completion submitted · ${ms.title}`,
            extra: { submissionId: subIns.rows[0].id },
          });
          await recordAuditEvent(db, {
            actorId: actor.id,
            actorRole: actor.role,
            teamId: ctx.team_id,
            action: 'MILESTONE_COMPLETION_SUBMITTED',
            reason: summary,
            metadata: { projectId: ctx.id, milestoneId: ms.id, submissionId: subIns.rows[0].id },
          });
          await notifyMilestoneUsers(db, ctx, [ctx.mentor_id], {
            eventType: 'MILESTONE_COMPLETION_SUBMITTED',
            title: 'Milestone completion submitted for review',
            message: `${actor.fullName} submitted "${ms.title}" for mentor completion approval.`,
            milestoneId: ms.id,
            dedupKey: `ms-comp-sub:${subIns.rows[0].id}`,
          });
          return { id: ms.id, submissionId: subIns.rows[0].id, state: 'in_review' };
        }

        if (action === 'reviewCompletion') {
          requireMentorRole('Only the assigned mentor can review milestone completion.');
          if (ms.state !== 'in_review') {
            throw conflict('Only milestones awaiting completion review can be decided.');
          }
          const decision = input.decision; // 'approved' | 'corrections'
          const feedback = cleanText(input.feedback ?? input.reason, 1000);
          if (!['approved', 'corrections'].includes(decision)) {
            throw invalid('Choose approved or corrections.');
          }
          if (decision === 'corrections' && feedback.length < 3) {
            throw invalid('Provide completion correction feedback (minimum 3 characters).');
          }

          const subRes = await db.query(
            `select * from projexa.milestone_completion_submissions where milestone_id = $1 order by submitted_at desc limit 1`,
            [ms.id],
          );
          const sub = subRes.rows[0];
          if (!sub) throw notFound('Milestone completion submission not found.');

          if (decision === 'approved') {
            // Revalidate eligibility transactionally
            const linkedTasks = (
              await db.query(
                `select ot.id, ot.state, ot.completion_certification
                 from projexa.milestone_tasks mt
                 join projexa.official_tasks ot on ot.id = mt.task_id
                 where mt.milestone_id = $1 and ot.state <> 'cancelled'`,
                [ms.id],
              )
            ).rows;
            if (linkedTasks.length === 0 || linkedTasks.some((t) => t.state !== 'completed' || !t.completion_certification)) {
              throw conflict('Cannot approve completion: one or more required tasks are no longer completion-certified.');
            }
            const prereqs = (
              await db.query(
                `select p.state, p.needs_reassessment
                 from projexa.milestone_dependencies d
                 join projexa.milestones p on p.id = d.prerequisite_id
                 where d.milestone_id = $1`,
                [ms.id],
              )
            ).rows;
            if (prereqs.some((p) => p.state !== 'completed' || p.needs_reassessment)) {
              throw conflict('Cannot approve completion: prerequisite milestones are not completed.');
            }
          }

          await db.query(
            `insert into projexa.milestone_completion_reviews(submission_id, reviewer_id, decision, feedback)
             values($1, $2, $3, $4)`,
            [sub.id, actor.id, decision, feedback || null],
          );

          const nextState = decision === 'approved' ? 'completed' : 'corrections';
          await db.query(
            `update projexa.milestones
             set state = $2,
                 needs_reassessment = case when $2 = 'completed' then false else needs_reassessment end,
                 completed_at = case when $2 = 'completed' then now() else completed_at end,
                 completed_by = case when $2 = 'completed' then $3 else completed_by end,
                 revision = revision + 1,
                 updated_at = now()
             where id = $1`,
            [ms.id, nextState, actor.id],
          );

          const kind = decision === 'approved' ? 'MILESTONE_COMPLETED' : 'MILESTONE_COMPLETION_CORRECTIONS';
          await recordMilestoneEvent(db, actor, ctx, {
            milestoneId: ms.id,
            kind,
            summary: decision === 'approved' ? `Milestone completed · ${ms.title}` : `Milestone completion corrections requested · ${ms.title}`,
            reason: feedback || null,
            extra: { submissionId: sub.id },
          });
          await recordAuditEvent(db, {
            actorId: actor.id,
            actorRole: actor.role,
            teamId: ctx.team_id,
            action: kind,
            reason: feedback || `Approved milestone completion for "${ms.title}".`,
            metadata: { projectId: ctx.id, milestoneId: ms.id, submissionId: sub.id },
          });
          await notifyMilestoneUsers(db, ctx, readiness.memberIds, {
            eventType: kind,
            title: decision === 'approved' ? 'Milestone completed' : 'Milestone completion corrections requested',
            message:
              decision === 'approved'
                ? `${actor.fullName} approved completion of "${ms.title}".`
                : `${actor.fullName} requested corrections on "${ms.title}". Feedback: ${feedback}`,
            milestoneId: ms.id,
            priority: decision === 'approved' ? 'normal' : 'important',
            dedupKey: `ms-comp-rev:${sub.id}:${decision}`,
          });
          return { id: ms.id, state: nextState };
        }

        if (action === 'reopen') {
          requireMentorRole('Only the assigned mentor can reopen completed milestones.');
          if (ms.state !== 'completed') throw conflict('Only completed milestones can be reopened.');
          const reason = cleanText(input.reason, 500);
          if (reason.length < 3) throw invalid('Provide a reason for reopening this milestone (minimum 3 characters).');

          await db.query(
            `update projexa.milestones
             set state = 'reopened', reopened_at = now(), reopened_by = $2, reopen_reason = $3, revision = revision + 1, updated_at = now()
             where id = $1`,
            [ms.id, actor.id, reason],
          );
          await db.query(
            `insert into projexa.milestone_link_history(milestone_id, project_id, action, actor_id, reason)
             values($1, $2, 'reopened', $3, $4)`,
            [ms.id, ctx.id, actor.id, reason],
          );
          // Flag dependent completed milestones for reassessment
          await db.query(
            `update projexa.milestones m
             set needs_reassessment = true, updated_at = now()
             from projexa.milestone_dependencies d
             where d.milestone_id = m.id and d.prerequisite_id = $1 and m.state = 'completed'`,
            [ms.id],
          );

          await recordMilestoneEvent(db, actor, ctx, {
            milestoneId: ms.id,
            kind: 'MILESTONE_REOPENED',
            summary: `Milestone reopened · ${ms.title}`,
            reason,
          });
          await recordAuditEvent(db, {
            actorId: actor.id,
            actorRole: actor.role,
            teamId: ctx.team_id,
            action: 'MILESTONE_REOPENED',
            reason,
            metadata: { projectId: ctx.id, milestoneId: ms.id },
          });
          await notifyMilestoneUsers(db, ctx, readiness.memberIds, {
            eventType: 'MILESTONE_REOPENED',
            title: 'Completed milestone reopened',
            message: `${actor.fullName} reopened "${ms.title}". Reason: ${reason}`,
            milestoneId: ms.id,
            priority: 'important',
            dedupKey: `ms-reopen:${ms.id}:${ms.revision + 1}`,
          });
          return { id: ms.id, state: 'reopened' };
        }

        throw invalid('Unknown milestone action.');
      });
    },

    async adminMilestonesMonitoring(actor, query = {}) {
      requireAdmin(actor, 'Only administrators can access institutional milestone monitoring.');
      const search = cleanText(query.search, 120).toLowerCase();
      const mentorId = query.mentorId ? uuidParam(query.mentorId, 'Mentor ID') : null;
      const sessionId = query.sessionId ? uuidParam(query.sessionId, 'Session ID') : null;
      const department = cleanText(query.department, 120);
      const stateFilter = cleanText(query.state, 40);
      const page = Math.max(1, Math.min(10000, Number.parseInt(query.page, 10) || 1));
      const pageSize = 25;
      const offset = (page - 1) * pageSize;

      const dateRes = await pool.query(`select projexa.institution_date()::text as today`);
      const institutionDate = dateRes.rows[0]?.today ?? new Date().toISOString().slice(0, 10);

      const [msRes, statsRes, mentorsRes, sessionsRes, deptsRes] = await Promise.all([
        pool.query(
          `select m.id, m.project_id as "projectId",
                  coalesce(v.proposal->>'title', p.title, t.name) as "projectTitle",
                  p.project_code as "projectCode",
                  t.name as "teamName",
                  mt.full_name as "mentorName",
                  s.department,
                  s.label as "sessionLabel",
                  exists(select 1 from projexa.milestone_extension_requests me where me.milestone_id = m.id and me.state = 'pending') as "pendingExtension"
           from projexa.milestones m
           join projexa.projects p on p.id = m.project_id
           join projexa.teams t on t.id = p.team_id
           join projexa.academic_sessions s on s.id = t.session_id
           join projexa.profiles mt on mt.id = t.mentor_id
           left join projexa.project_versions v on v.id = p.approved_version_id
           where ($1::uuid is null or t.mentor_id = $1)
             and ($2::uuid is null or t.session_id = $2)
             and ($3::text = '' or lower(trim(s.department)) = lower(trim($3)))
             and ($4::text = '' or lower(m.title) like '%' || $4 || '%' or lower(t.name) like '%' || $4 || '%' or lower(coalesce(p.project_code, '')) like '%' || $4 || '%')
           order by m.due_on asc nulls last, m.id asc`,
          [mentorId, sessionId, department, search],
        ),
        pool.query(
          `select
             (select count(*)::int from projexa.milestones) as "totalMilestones",
             (select count(*)::int from projexa.milestones where state = 'upcoming') as upcoming,
             (select count(*)::int from projexa.milestones where state in ('in_progress', 'reopened', 'corrections')) as "inProgress",
             (select count(*)::int from projexa.milestones where state = 'completed') as completed,
             (select count(*)::int from projexa.milestones where state = 'in_review') as "pendingCompletionReviews",
             (select count(*)::int from projexa.milestones where state not in ('completed', 'in_review') and due_on < projexa.institution_date()) as overdue,
             (select count(distinct d.milestone_id)::int from projexa.milestone_dependencies d join projexa.milestones p on p.id = d.prerequisite_id where p.state <> 'completed' or p.needs_reassessment = true) as blocked,
             (select count(*)::int from projexa.milestone_proposals where state = 'submitted') as "pendingProposals",
             (select count(*)::int from projexa.milestone_extension_requests where state = 'pending') as "pendingExtensions",
             (select count(*)::int from projexa.milestones where needs_reassessment = true) as "needsReassessment"`,
        ),
        pool.query(`select id, full_name as "fullName" from projexa.profiles where role = 'mentor' and status = 'active' order by full_name asc`),
        pool.query(`select id, code, label, academic_year as "academicYear", semester, department, eligible_batches as "eligibleBatches", state::text as state, (state::text = 'active') as open from projexa.academic_sessions order by label asc`),
        pool.query(`select distinct department from projexa.academic_sessions order by department asc`),
      ]);

      const projectIds = [...new Set(msRes.rows.map((r) => r.projectId))];
      const hydratedMap = await hydrateMilestones(pool, projectIds, institutionDate);
      const metaById = new Map(msRes.rows.map((r) => [r.id, r]));

      let items = [];
      for (const pid of projectIds) {
        for (const ms of hydratedMap.get(pid) ?? []) {
          const meta = metaById.get(ms.id);
          if (!meta) continue;
          if (stateFilter && ms.state !== stateFilter) continue;
          items.push({ ...ms, ...meta });
        }
      }

      const total = items.length;
      const paged = items.slice(offset, offset + pageSize);

      return {
        stats: statsRes.rows[0],
        items: paged,
        total,
        page,
        pageSize,
        hasNext: offset + pageSize < total,
        facets: {
          mentors: mentorsRes.rows,
          sessions: sessionsRes.rows,
          departments: deptsRes.rows.map((r) => r.department),
        },
      };
    },
  };
}
