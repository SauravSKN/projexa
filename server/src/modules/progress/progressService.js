import { resolveStudentStage } from '../studentDashboard/dashboardService.js';
import { ApiError, uuidParam } from '../accounts/validation.js';
import {
  CALCULATION_VERSION,
  PROGRESS_WEIGHTS,
  buildProgressFingerprint,
  calculateAuthoritativeProgress,
} from './progressCalculator.js';

const forbidden = (msg = 'You do not have permission to access this progress data.') =>
  new ApiError(403, 'FORBIDDEN', msg);
const notFound = (msg = 'Team progress record not found.') => new ApiError(404, 'NOT_FOUND', msg);

export async function safeRecordTeamSnapshot(pool, teamId, triggerEvent = 'academic_update') {
  if (!teamId) return;
  try {
    await createProgressService(pool).recordSnapshotsForTeam(teamId, triggerEvent);
  } catch (err) {
    console.error('[progressSnapshot]', triggerEvent, teamId, err?.message || err);
  }
}

export function createProgressService(pool) {
  async function loadTeamsInputs(db, teamIds) {
    if (!teamIds.length) {
      return {
        tasksByProject: new Map(),
        attendanceByTeam: new Map(),
        membersByTeam: new Map(),
        milestonesByProject: new Map(),
        pendingByProject: new Map(),
      };
    }

    const [taskRes, compEvRes, attRes, memRes, msRes, propRes, evStatRes] = await Promise.all([
      db.query(
        `select t.id, t.project_id, t.state::text as state, t.certification, t.completion_certification as "completionCertification",
                t.title, t.due_on::text as "dueOn", t.points, t.needs_reassignment as "needsReassignment",
                t.task_owners as "taskOwners",
                pin.certified->'owners' as "pinnedOwners",
                (t.due_on is not null and t.due_on < projexa.institution_date() and t.state::text <> 'completed') as overdue
         from projexa.official_tasks t
         join projexa.projects p on p.id = t.project_id
         left join projexa.task_decisions pin on pin.version_id = t.completion_certification
         where p.team_id = any($1::uuid[]) and t.state::text <> 'cancelled'
         order by t.position asc, t.id asc`,
        [teamIds],
      ),
      // Authoritative Phase 03.9 evidence attribution:
      // Only currently eligible verified evidence versions selected in the latest completion submission of a certified task!
      db.query(
        `select distinct on (t.id, ei.id, ev.id)
                t.id as task_id,
                ev.body->'contributors' as version_contributors,
                ei.contributors as item_contributors
         from projexa.official_tasks t
         join projexa.projects p on p.id = t.project_id
         join projexa.task_completion_reviews tcr on tcr.task_id = t.id and tcr.action = 'submitted'
         join projexa.task_completion_evidence tce on tce.completion_review_id = tcr.id
         join projexa.evidence_versions ev on ev.id = tce.evidence_version_id
         join projexa.evidence_items ei on ei.id = ev.evidence_id and ei.last_version = ev.number
         join projexa.evidence_reviews er on er.version_id = ev.id
         where p.team_id = any($1::uuid[])
           and t.state = 'completed'
           and t.completion_certification is not null
           and ei.state = 'verified'
           and er.decision = 'verified'
           and ev.task_certification = t.certification
           and (t.reopened_at is null or er.reviewed_at >= t.reopened_at)
           and not exists(
             select 1 from projexa.task_completion_reviews tcr2
             where tcr2.task_id = t.id and tcr2.action = 'submitted' and tcr2.created_at > tcr.created_at
           )
         order by t.id, ei.id, ev.id, er.reviewed_at desc`,
        [teamIds],
      ),
      db.query(
        `select ai.team_id, ai.meeting_id, ai.student_id, ai.meeting_state, ai.status,
                ai.eligible_record, ai.has_pending_correction
         from projexa.attendance_inputs ai
         where ai.team_id = any($1::uuid[])`,
        [teamIds],
      ),
      db.query(
        `select tm.team_id, tm.student_id, u.full_name as name,
                coalesce(tm.responsibilities, '[]'::jsonb) as responsibilities
         from projexa.team_memberships tm
         join projexa.profiles u on u.id = tm.student_id
         where tm.team_id = any($1::uuid[]) and tm.ended_at is null
         order by u.full_name asc`,
        [teamIds],
      ),
      db.query(
        `select ms.project_id, ms.id, ms.title, ms.state::text as state,
                coalesce((select sum(ot.points)::int from projexa.milestone_tasks mt join projexa.official_tasks ot on ot.id = mt.task_id where mt.milestone_id = ms.id and ot.state <> 'cancelled'), 0) as total_pts,
                coalesce((select sum(ot.points)::int from projexa.milestone_tasks mt join projexa.official_tasks ot on ot.id = mt.task_id where mt.milestone_id = ms.id and ot.state = 'completed'), 0) as cert_pts
         from projexa.milestones ms
         join projexa.projects p on p.id = ms.project_id
         where p.team_id = any($1::uuid[])
         order by (ms.state::text = 'completed') asc, ms.position asc`,
        [teamIds],
      ),
      db.query(
        `select p.id as project_id,
                count(*) filter (where tp.state in ('draft', 'submitted', 'corrections'))::int as unapproved,
                count(*) filter (where tp.state = 'submitted')::int as pending_reviews
         from projexa.task_proposals tp
         join projexa.projects p on p.id = tp.project_id
         where p.team_id = any($1::uuid[])
         group by p.id`,
        [teamIds],
      ),
      db.query(
        `select p.id as project_id,
                count(*) filter (where ei.state in ('submitted', 'corrections'))::int as pending_evidence,
                count(*) filter (where er.decision = 'verified' and (ev.task_certification <> ot.certification or (ot.reopened_at is not null and er.reviewed_at < ot.reopened_at)) and ot.state <> 'cancelled')::int as reverification
         from projexa.evidence_items ei
         join projexa.official_tasks ot on ot.id = ei.task_id
         join projexa.projects p on p.id = ot.project_id
         left join projexa.evidence_versions ev on ev.evidence_id = ei.id and ev.number = ei.last_version
         left join projexa.evidence_reviews er on er.version_id = ev.id
         where p.team_id = any($1::uuid[]) and ot.state <> 'cancelled'
         group by p.id`,
        [teamIds],
      ),
    ]);

    const contribByTask = new Map();
    for (const r of compEvRes.rows) {
      if (!contribByTask.has(r.task_id)) contribByTask.set(r.task_id, new Set());
      const set = contribByTask.get(r.task_id);
      const rawContribs = Array.isArray(r.version_contributors)
        ? r.version_contributors
        : Array.isArray(r.item_contributors)
          ? r.item_contributors
          : [];
      for (const c of rawContribs) {
        const cid = typeof c === 'string' ? c : c?.id;
        if (cid) set.add(cid);
      }
    }

    const tasksByProject = new Map();
    for (const t of taskRes.rows) {
      if (!tasksByProject.has(t.project_id)) tasksByProject.set(t.project_id, []);
      tasksByProject.get(t.project_id).push({
        ...t,
        eligibleEvidenceContributors: [...(contribByTask.get(t.id) ?? [])],
      });
    }

    const attendanceByTeam = new Map();
    for (const a of attRes.rows) {
      if (!attendanceByTeam.has(a.team_id)) attendanceByTeam.set(a.team_id, []);
      attendanceByTeam.get(a.team_id).push(a);
    }

    const membersByTeam = new Map();
    for (const m of memRes.rows) {
      if (!membersByTeam.has(m.team_id)) membersByTeam.set(m.team_id, []);
      membersByTeam.get(m.team_id).push(m);
    }

    const milestonesByProject = new Map();
    for (const ms of msRes.rows) {
      if (!milestonesByProject.has(ms.project_id)) milestonesByProject.set(ms.project_id, []);
      milestonesByProject.get(ms.project_id).push({
        ...ms,
        progressPercent: ms.total_pts > 0 ? Math.round((ms.cert_pts / ms.total_pts) * 100) : null,
      });
    }

    const pendingByProject = new Map();
    for (const r of propRes.rows) {
      pendingByProject.set(r.project_id, {
        unapprovedProposals: r.unapproved,
        pendingTaskReviews: r.pending_reviews,
        pendingEvidence: 0,
        reverificationEvidence: 0,
      });
    }
    for (const r of evStatRes.rows) {
      const cur = pendingByProject.get(r.project_id) ?? {
        unapprovedProposals: 0,
        pendingTaskReviews: 0,
        pendingEvidence: 0,
        reverificationEvidence: 0,
      };
      cur.pendingEvidence = r.pending_evidence;
      cur.reverificationEvidence = r.reverification;
      pendingByProject.set(r.project_id, cur);
    }

    return { tasksByProject, attendanceByTeam, membersByTeam, milestonesByProject, pendingByProject };
  }

  async function persistSnapshotIfChanged(db, { scope, team, studentId = null, result, triggerEvent = 'academic_update' }) {
    const fingerprint = buildProgressFingerprint(result);
    const cleanPayload = { ...result };
    delete cleanPayload._taskDetails;
    await db.query(
      `insert into projexa.progress_snapshots(
         scope, team_id, project_id, student_id, session_id, calculation_version,
         fingerprint, trigger_event, overall_percent, partial_earned, assessable_weight,
         calculation_state, task_earned, task_possible, task_percent,
         evidence_earned, evidence_possible, evidence_percent,
         attendance_earned, attendance_possible, attendance_percent, payload
       )
       values($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22::jsonb)
       on conflict do nothing`,
      [
        scope,
        team.id,
        team.projectId ?? null,
        studentId,
        team.sessionId,
        result.calculationVersion,
        fingerprint,
        triggerEvent,
        result.overallPercent,
        result.earnedAvailablePoints,
        result.assessableWeight,
        result.calculationState,
        result.components.task.earned,
        result.components.task.possible,
        result.components.task.percent,
        result.components.evidence.earned,
        result.components.evidence.possible,
        result.components.evidence.percent,
        result.components.attendance.earned,
        result.components.attendance.possible,
        result.components.attendance.percent,
        JSON.stringify(cleanPayload),
      ],
    );
  }

  function evaluateTeamBundle(teamRow, inputs, { includeTaskDetails = false } = {}) {
    const projectApproved = Boolean(teamRow.projectApproved);
    const tasks = projectApproved && teamRow.projectId ? (inputs.tasksByProject.get(teamRow.projectId) ?? []) : [];
    const attendance = inputs.attendanceByTeam.get(teamRow.id) ?? [];
    const members = inputs.membersByTeam.get(teamRow.id) ?? [];
    const pending = teamRow.projectId ? (inputs.pendingByProject.get(teamRow.projectId) ?? {}) : {};

    const teamCalc = calculateAuthoritativeProgress({ tasks, attendance, studentId: null, pending });
    const stage = resolveStudentStage({
      team: { state: teamRow.teamState },
      project: teamRow.projectId ? { state: teamRow.projectState } : null,
    });

    const teammates = members.map((m) => {
      const mCalc = calculateAuthoritativeProgress({ tasks, attendance, studentId: m.student_id, pending });
      const attentionReasons = [];
      if (mCalc.counts.reverificationEvidence > 0) {
        attentionReasons.push(`${mCalc.counts.reverificationEvidence} evidence awaiting reverification`);
      }
      if (mCalc.counts.absentMeetings >= 2) attentionReasons.push(`${mCalc.counts.absentMeetings} recorded absences`);
      if (mCalc.counts.unresolvedReassignments > 0) attentionReasons.push('Unresolved task reassignment');

      return {
        studentId: m.student_id,
        name: m.name,
        responsibilities: Array.isArray(m.responsibilities) ? m.responsibilities : [],
        overallPercent: mCalc.overallPercent,
        partialEarned: mCalc.earnedAvailablePoints,
        assessableWeight: mCalc.assessableWeight,
        calculationState: mCalc.calculationState,
        taskPercent: mCalc.components.task.percent,
        evidencePercent: mCalc.components.evidence.percent,
        attendancePercent: mCalc.components.attendance.percent,
        assignedTasks: mCalc.counts.assignedTasks,
        certifiedTasks: mCalc.counts.certifiedTasks,
        allocatedPoints: mCalc.components.task.possible,
        earnedTaskPoints: mCalc.components.task.earned,
        earnedEvidencePoints: mCalc.components.evidence.earned,
        attentionReasons,
        _calc: mCalc,
      };
    });

    return {
      teamRow,
      stage,
      teamCalc,
      teammates,
      taskDetails: includeTaskDetails ? teamCalc._taskDetails : undefined,
      milestoneSummary: null,
    };
  }

  async function getAllTeamsMeta(db) {
    const res = await db.query(
      `select t.id, t.name, t.state::text as "teamState", t.mentor_id as "mentorId",
              t.session_id as "sessionId", s.label as "sessionLabel", s.department,
              mn.full_name as "mentorName",
              p.id as "projectId", p.state::text as "projectState",
              coalesce(pv.proposal->>'title', p.title) as "projectTitle",
              (p.approved_version_id is not null) as "projectApproved"
       from projexa.teams t
       join projexa.academic_sessions s on s.id = t.session_id
       join projexa.profiles mn on mn.id = t.mentor_id
       left join projexa.projects p on p.team_id = t.id
       left join projexa.project_versions pv on pv.id = p.approved_version_id
       where t.state::text <> 'rejected'
       order by t.name asc`,
    );
    return res.rows;
  }

  function stripCalcInternal(obj) {
    const rest = { ...obj };
    delete rest._taskDetails;
    return rest;
  }

  async function recordSnapshotsForTeam(teamId, triggerEvent = 'academic_update') {
    const allMeta = await getAllTeamsMeta(pool);
    const team = allMeta.find((t) => t.id === teamId);
    if (!team) return;
    const inputs = await loadTeamsInputs(pool, [team.id]);
    const evaluated = evaluateTeamBundle(team, inputs);
    await persistSnapshotIfChanged(pool, { scope: 'team', team, result: evaluated.teamCalc, triggerEvent });
    for (const tm of evaluated.teammates) {
      await persistSnapshotIfChanged(pool, {
        scope: 'individual',
        team,
        studentId: tm.studentId,
        result: tm._calc,
        triggerEvent,
      });
    }
  }

  async function loadSnapshots(db, teamIds, studentId = null) {
    if (!teamIds.length) return { teamHistory: new Map(), individualHistory: [] };
    const [teamSnaps, indSnaps] = await Promise.all([
      db.query(
        `select id, team_id, scope, student_id as "studentId", calculation_version as "calculationVersion",
                trigger_event as "triggerEvent", overall_percent::float as "overallPercent",
                partial_earned::float as "partialEarned", assessable_weight as "assessableWeight",
                calculation_state as "calculationState", task_percent::float as "taskPercent",
                evidence_percent::float as "evidencePercent", attendance_percent::float as "attendancePercent",
                recorded_at::text as "recordedAt"
         from projexa.progress_snapshots
         where team_id = any($1::uuid[]) and scope = 'team'
         order by recorded_at desc
         limit 60`,
        [teamIds],
      ),
      studentId
        ? db.query(
            `select id, team_id, scope, student_id as "studentId", calculation_version as "calculationVersion",
                    trigger_event as "triggerEvent", overall_percent::float as "overallPercent",
                    partial_earned::float as "partialEarned", assessable_weight as "assessableWeight",
                    calculation_state as "calculationState", task_percent::float as "taskPercent",
                    evidence_percent::float as "evidencePercent", attendance_percent::float as "attendancePercent",
                    recorded_at::text as "recordedAt"
             from projexa.progress_snapshots
             where team_id = any($1::uuid[]) and scope = 'individual' and student_id = $2
             order by recorded_at desc
             limit 60`,
            [teamIds, studentId],
          )
        : Promise.resolve({ rows: [] }),
    ]);

    const teamHistory = new Map();
    for (const s of teamSnaps.rows) {
      if (!teamHistory.has(s.team_id)) teamHistory.set(s.team_id, []);
      teamHistory.get(s.team_id).push(s);
    }
    return { teamHistory, individualHistory: indSnaps.rows };
  }

  return {
    recordSnapshotsForTeam,

    /**
     * Minimal cross-team aggregate progress feed.
     * Enforces server-side field minimization: NEVER exposes member, task, evidence, or attendance breakdowns.
     */
    async getOtherTeamsProgress(actor, excludeTeamIds = []) {
      const excludeSet = new Set(excludeTeamIds);
      const allTeams = await getAllTeamsMeta(pool);
      const otherTeams = allTeams.filter((t) => !excludeSet.has(t.id));
      if (!otherTeams.length) return [];
      const inputs = await loadTeamsInputs(pool, otherTeams.map((t) => t.id));
      return otherTeams.map((t) => {
        const ev = evaluateTeamBundle(t, inputs);
        return {
          teamId: t.id,
          teamName: t.name,
          projectTitle: t.projectTitle ?? null,
          overallPercent: ev.teamCalc.overallPercent,
          partialEarned: ev.teamCalc.earnedAvailablePoints,
          assessableWeight: ev.teamCalc.assessableWeight,
          calculationState: ev.teamCalc.calculationState,
        };
      });
    },

    async getWorkspace(actor, query = {}) {
      if (!['student', 'mentor'].includes(actor.role)) {
        throw forbidden('Use /api/v1/admin/progress for administrator monitoring.');
      }

      const allTeams = await getAllTeamsMeta(pool);
      let myTeamRows = [];

      if (actor.role === 'student') {
        const memRes = await pool.query(
          `select team_id from projexa.team_memberships where student_id = $1 and ended_at is null`,
          [actor.id],
        );
        const myTeamIds = new Set(memRes.rows.map((r) => r.team_id));
        myTeamRows = allTeams.filter((t) => myTeamIds.has(t.id));
      } else {
        myTeamRows = allTeams.filter((t) => t.mentorId === actor.id);
        if (query.teamId) {
          const reqTeamId = uuidParam(query.teamId, 'Team ID');
          if (!myTeamRows.some((t) => t.id === reqTeamId)) {
            throw forbidden('You can only inspect detailed progress for your assigned teams.');
          }
          myTeamRows = myTeamRows.filter((t) => t.id === reqTeamId);
        }
      }

      const myTeamIds = myTeamRows.map((t) => t.id);
      const inputs = await loadTeamsInputs(pool, myTeamIds);

      // Record baseline snapshots idempotently when academic changes occur
      for (const team of myTeamRows) {
        const ev = evaluateTeamBundle(team, inputs);
        await persistSnapshotIfChanged(pool, { scope: 'team', team, result: ev.teamCalc, triggerEvent: 'baseline_or_sync' });
        if (actor.role === 'student') {
          const me = ev.teammates.find((tm) => tm.studentId === actor.id);
          if (me) {
            await persistSnapshotIfChanged(pool, {
              scope: 'individual',
              team,
              studentId: actor.id,
              result: me._calc,
              triggerEvent: 'baseline_or_sync',
            });
          }
        }
      }

      const snaps = await loadSnapshots(pool, myTeamIds, actor.role === 'student' ? actor.id : null);

      const evaluatedTeams = myTeamRows.map((t) => {
        const ev = evaluateTeamBundle(t, inputs, { includeTaskDetails: true });
        return {
          ...ev,
          teamHistory: snaps.teamHistory.get(t.id) ?? [],
        };
      });

      const otherTeamsProgress = await this.getOtherTeamsProgress(actor, myTeamIds);

      if (actor.role === 'student') {
        const primary = evaluatedTeams[0] ?? null;
        const myEntry = primary?.teammates.find((tm) => tm.studentId === actor.id) ?? null;
        const individualCalc = myEntry?._calc ?? null;

        return {
          role: actor.role,
          actor: actor.id,
          calculationVersion: CALCULATION_VERSION,
          weights: PROGRESS_WEIGHTS,
          individual: individualCalc ? stripCalcInternal(individualCalc) : null,
          individualHistory: snaps.individualHistory,
          individualTasks: individualCalc?._taskDetails ?? [],
          teamDetail: primary
            ? {
                teamId: primary.teamRow.id,
                teamName: primary.teamRow.name,
                sessionLabel: primary.teamRow.sessionLabel,
                department: primary.teamRow.department,
                mentorName: primary.teamRow.mentorName,
                projectId: primary.teamRow.projectId,
                projectTitle: primary.teamRow.projectTitle,
                stage: primary.stage,
                milestoneSummary: primary.milestoneSummary,
                teamProgress: stripCalcInternal(primary.teamCalc),
                teammates: primary.teammates.map(({ _calc: _c, attentionReasons: _a, ...safe }) => safe),
                teamHistory: primary.teamHistory,
              }
            : null,
          assignedTeams: [],
          otherTeamsProgress,
        };
      }

      return {
        role: actor.role,
        actor: actor.id,
        calculationVersion: CALCULATION_VERSION,
        weights: PROGRESS_WEIGHTS,
        individual: null,
        individualHistory: [],
        individualTasks: [],
        teamDetail: null,
        assignedTeams: evaluatedTeams.map((ev) => ({
          teamId: ev.teamRow.id,
          teamName: ev.teamRow.name,
          sessionLabel: ev.teamRow.sessionLabel,
          department: ev.teamRow.department,
          mentorName: ev.teamRow.mentorName,
          projectId: ev.teamRow.projectId,
          projectTitle: ev.teamRow.projectTitle,
          stage: ev.stage,
          milestoneSummary: ev.milestoneSummary,
          teamProgress: stripCalcInternal(ev.teamCalc),
          teammates: ev.teammates.map(({ _calc, ...safe }) => safe),
          teamHistory: ev.teamHistory,
          taskDetails: ev.taskDetails,
        })),
        otherTeamsProgress,
      };
    },

    async getMentorDashboardSummaries(mentorId) {
      const allTeams = await getAllTeamsMeta(pool);
      const myTeams = allTeams.filter((t) => t.mentorId === mentorId);
      const myTeamIds = myTeams.map((t) => t.id);
      const inputs = await loadTeamsInputs(pool, myTeamIds);
      const assignedTeamsProgress = myTeams.map((t) => {
        const ev = evaluateTeamBundle(t, inputs);
        return {
          teamId: t.id,
          teamName: t.name,
          projectTitle: t.projectTitle ?? null,
          stage: ev.stage,
          overallPercent: ev.teamCalc.overallPercent,
          partialEarned: ev.teamCalc.earnedAvailablePoints,
          assessableWeight: ev.teamCalc.assessableWeight,
          calculationState: ev.teamCalc.calculationState,
          taskPercent: ev.teamCalc.components.task.percent,
          evidencePercent: ev.teamCalc.components.evidence.percent,
          attendancePercent: ev.teamCalc.components.attendance.percent,
          attentionCount: ev.teammates.filter((m) => m.attentionReasons.length > 0).length,
        };
      });
      const otherTeamsProgress = await this.getOtherTeamsProgress({ id: mentorId, role: 'mentor' }, myTeamIds);
      return { assignedTeamsProgress, otherTeamsProgress };
    },

    async getTeamMemberDetailForMentor(actor, teamId, studentId) {
      if (actor.role !== 'mentor') throw forbidden();
      const tId = uuidParam(teamId, 'Team ID');
      const sId = uuidParam(studentId, 'Student ID');
      const allTeams = await getAllTeamsMeta(pool);
      const team = allTeams.find((t) => t.id === tId);
      if (!team) throw notFound('Team not found.');
      if (team.mentorId !== actor.id) throw forbidden('You are not the assigned mentor for this team.');
      const inputs = await loadTeamsInputs(pool, [tId]);
      const ev = evaluateTeamBundle(team, inputs);
      const member = ev.teammates.find((m) => m.studentId === sId);
      if (!member) throw notFound('Student is not an active member of this team.');
      const snaps = await loadSnapshots(pool, [tId], sId);
      return {
        studentId: sId,
        name: member.name,
        progress: stripCalcInternal(member._calc),
        tasks: member._calc._taskDetails,
        history: snaps.individualHistory,
      };
    },

    async adminProgressMonitoring(actor, query = {}) {
      if (actor.role !== 'admin') throw forbidden();
      const mentorId = query.mentorId ? uuidParam(query.mentorId, 'Mentor ID') : null;
      const sessionId = query.sessionId ? uuidParam(query.sessionId, 'Session ID') : null;
      const department = typeof query.department === 'string' ? query.department.trim().toLowerCase() : '';
      const search = typeof query.search === 'string' ? query.search.trim().toLowerCase() : '';
      const stateFilter = ['complete', 'provisional', 'unavailable'].includes(query.state) ? query.state : '';
      const page = Math.max(1, Number(query.page) || 1);
      const pageSize = Math.min(50, Math.max(1, Number(query.pageSize) || 20));
      const offset = (page - 1) * pageSize;

      const [allTeams, mentorsRes, sessionsRes, deptsRes] = await Promise.all([
        getAllTeamsMeta(pool),
        pool.query(`select id, full_name as "fullName" from projexa.profiles where role = 'mentor' and status = 'active' order by full_name asc`),
        pool.query(`select id, code, label, academic_year as "academicYear", semester, department, eligible_batches as "eligibleBatches", state::text as state, (state::text = 'active') as open from projexa.academic_sessions order by label asc`),
        pool.query(`select distinct department from projexa.academic_sessions order by department asc`),
      ]);

      const filteredMeta = allTeams.filter((t) => {
        if (mentorId && t.mentorId !== mentorId) return false;
        if (sessionId && t.sessionId !== sessionId) return false;
        if (department && t.department.trim().toLowerCase() !== department) return false;
        if (search && !t.name.toLowerCase().includes(search) && !(t.projectTitle ?? '').toLowerCase().includes(search)) {
          return false;
        }
        return true;
      });

      const inputs = await loadTeamsInputs(pool, filteredMeta.map((t) => t.id));
      const evaluated = filteredMeta.map((t) => evaluateTeamBundle(t, inputs));

      const stats = {
        totalTeams: evaluated.length,
        completeTeams: evaluated.filter((e) => e.teamCalc.calculationState === 'complete').length,
        provisionalTeams: evaluated.filter((e) => e.teamCalc.calculationState === 'provisional').length,
        unavailableTeams: evaluated.filter((e) => e.teamCalc.calculationState === 'unavailable').length,
        totalOfficialTaskPoints: evaluated.reduce((s, e) => s + e.teamCalc.components.task.possible, 0),
        totalCertifiedTaskPoints: evaluated.reduce((s, e) => s + e.teamCalc.components.task.earned, 0),
        totalEarnedEvidencePoints: evaluated.reduce((s, e) => s + e.teamCalc.components.evidence.earned, 0),
        totalPresentRecords: evaluated.reduce((s, e) => s + e.teamCalc.components.attendance.earned, 0),
        totalAbsentRecords: evaluated.reduce(
          (s, e) => s + (e.teamCalc.components.attendance.possible - e.teamCalc.components.attendance.earned),
          0,
        ),
      };

      const stateFiltered = stateFilter
        ? evaluated.filter((e) => e.teamCalc.calculationState === stateFilter)
        : evaluated;

      const items = stateFiltered.slice(offset, offset + pageSize).map((e) => ({
        teamId: e.teamRow.id,
        teamName: e.teamRow.name,
        projectId: e.teamRow.projectId,
        projectTitle: e.teamRow.projectTitle,
        mentorName: e.teamRow.mentorName,
        department: e.teamRow.department,
        sessionLabel: e.teamRow.sessionLabel,
        stage: e.stage,
        overallPercent: e.teamCalc.overallPercent,
        partialEarned: e.teamCalc.earnedAvailablePoints,
        assessableWeight: e.teamCalc.assessableWeight,
        calculationState: e.teamCalc.calculationState,
        taskPercent: e.teamCalc.components.task.percent,
        evidencePercent: e.teamCalc.components.evidence.percent,
        attendancePercent: e.teamCalc.components.attendance.percent,
        taskEarned: e.teamCalc.components.task.earned,
        taskPossible: e.teamCalc.components.task.possible,
        evidenceEarned: e.teamCalc.components.evidence.earned,
        evidencePossible: e.teamCalc.components.evidence.possible,
        presentCount: e.teamCalc.components.attendance.earned,
        absentCount: e.teamCalc.components.attendance.possible - e.teamCalc.components.attendance.earned,
      }));

      const otherTeamsProgress = await this.getOtherTeamsProgress(actor, []);

      return {
        calculationVersion: CALCULATION_VERSION,
        stats,
        items,
        otherTeamsProgress,
        total: stateFiltered.length,
        page,
        pageSize,
        hasNext: offset + pageSize < stateFiltered.length,
        facets: {
          mentors: mentorsRes.rows,
          sessions: sessionsRes.rows,
          departments: deptsRes.rows.map((r) => r.department),
        },
      };
    },
  };
}
