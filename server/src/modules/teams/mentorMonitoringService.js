import { requireMentor } from '../accounts/authorization.js';
import { ApiError, uuidParam } from '../accounts/validation.js';
import { createProgressService } from '../progress/progressService.js';

export function createMentorMonitoringService(pool) {
  const progressService = createProgressService(pool);

  async function loadTeamSummariesMap(mentorId, teamIds) {
    if (!teamIds.length) return new Map();

    const [projRes, taskRes, evRes, meetRes, fsRes, revRes, progressWs] = await Promise.all([
      pool.query(
        `select
           p.id,
           p.team_id as "teamId",
           p.project_code as "projectCode",
           p.state::text as state,
           p.approved_version_id as "approvedVersionId",
           coalesce(av.proposal->>'title', pv.proposal->>'title', pd.proposal->>'title', '') as title,
           coalesce(av.proposal->>'domain', '') as domain,
           pm.id as "openModificationId",
           pm.state::text as "openModificationState"
         from projexa.projects p
         left join projexa.project_versions av on av.id = p.approved_version_id
         left join projexa.project_versions pv on pv.id = p.pending_version_id
         left join projexa.project_drafts pd on pd.project_id = p.id
         left join projexa.project_modifications pm on pm.id = p.open_modification_id
         where p.team_id = any($1::uuid[])`,
        [teamIds],
      ),
      pool.query(
        `select
           p.team_id as "teamId",
           count(*) filter (where ot.state <> 'cancelled')::int as total,
           count(*) filter (where ot.state = 'todo')::int as todo,
           count(*) filter (where ot.state = 'in_progress')::int as "inProgress",
           count(*) filter (where ot.state = 'in_review')::int as "inReview",
           count(*) filter (where ot.state = 'completed')::int as completed,
           coalesce(sum(ot.points) filter (where ot.state <> 'cancelled'), 0)::int as "totalPoints",
           coalesce(sum(ot.points) filter (where ot.state = 'completed' and ot.completion_certification is not null), 0)::int as "certifiedPoints",
           count(*) filter (where ot.state = 'in_review')::int as "pendingCompletions"
         from projexa.official_tasks ot
         join projexa.projects p on p.id = ot.project_id
         where p.team_id = any($1::uuid[])
         group by p.team_id`,
        [teamIds],
      ),
      pool.query(
        `select
           p.team_id as "teamId",
           count(*) filter (where ei.state <> 'draft')::int as total,
           count(*) filter (where ei.state = 'verified')::int as verified,
           count(*) filter (where ei.state = 'submitted')::int as pending,
           count(*) filter (where ei.state = 'corrections')::int as corrections,
           count(*) filter (where ei.state = 'rejected')::int as rejected
         from projexa.evidence_items ei
         join projexa.projects p on p.id = ei.project_id
         where p.team_id = any($1::uuid[])
         group by p.team_id`,
        [teamIds],
      ),
      pool.query(
        `select
           mt.team_id as "teamId",
           count(*) filter (where mt.state <> 'cancelled')::int as total,
           count(*) filter (where mt.state = 'scheduled' and mt.ends_at > now())::int as upcoming,
           count(*) filter (where mt.state = 'completed')::int as completed
         from projexa.meetings mt
         where mt.team_id = any($1::uuid[])
         group by mt.team_id`,
        [teamIds],
      ),
      pool.query(
        `select
           fs.team_id as "teamId",
           fs.id,
           fs.state::text as state,
           lv.version_number as "currentVersionNumber",
           av.version_number as "approvedVersionNumber",
           lv.submitted_at::text as "submittedAt",
           av.submitted_at::text as "approvedAt"
         from projexa.final_submissions fs
         left join projexa.final_submission_versions lv on lv.id = fs.latest_version_id
         left join projexa.final_submission_versions av on av.id = fs.approved_version_id
         where fs.team_id = any($1::uuid[])`,
        [teamIds],
      ),
      pool.query(
        `select
           t.id as "teamId",
           (select count(*)::int from projexa.projects p where p.team_id = t.id and p.state = 'awaiting_review') as "projectProposals",
           (select count(*)::int from projexa.project_modifications pm join projexa.projects p on p.id = pm.project_id where p.team_id = t.id and pm.state = 'awaiting_review') as "projectModifications",
           (select count(*)::int from projexa.task_proposals tp join projexa.projects p on p.id = tp.project_id where p.team_id = t.id and tp.state = 'submitted') as "taskProposals",
           (select count(*)::int from projexa.official_tasks ot join projexa.projects p on p.id = ot.project_id where p.team_id = t.id and ot.state = 'in_review') as "taskCompletions",
           (select count(*)::int from projexa.evidence_items ei join projexa.projects p on p.id = ei.project_id where p.team_id = t.id and ei.state = 'submitted') as "evidenceReviews",
           (select count(*)::int from projexa.meeting_requests mr where mr.team_id = t.id and mr.state = 'pending') as "meetingRequests",
           (select count(*)::int from projexa.attendance_correction_requests acr join projexa.meetings mt on mt.id = acr.meeting_id where mt.team_id = t.id and acr.state = 'pending') as "attendanceCorrections",
           (select count(*)::int from projexa.final_submissions fs where fs.team_id = t.id and fs.state = 'submitted') as "finalSubmissions"
         from projexa.teams t
         where t.id = any($1::uuid[])`,
        [teamIds],
      ),
      progressService.getMentorDashboardSummaries(mentorId).catch(() => ({ assignedTeamsProgress: [] })),
    ]);

    const projByTeam = new Map(projRes.rows.map((r) => [r.teamId, r]));
    const taskByTeam = new Map(taskRes.rows.map((r) => [r.teamId, r]));
    const evByTeam = new Map(evRes.rows.map((r) => [r.teamId, r]));
    const meetByTeam = new Map(meetRes.rows.map((r) => [r.teamId, r]));
    const fsByTeam = new Map(fsRes.rows.map((r) => [r.teamId, r]));
    const revByTeam = new Map(revRes.rows.map((r) => [r.teamId, r]));
    const progByTeam = new Map((progressWs.assignedTeamsProgress ?? []).map((r) => [r.teamId, r]));

    const map = new Map();
    for (const id of teamIds) {
      const p = projByTeam.get(id) ?? null;
      const tk = taskByTeam.get(id) ?? { total: 0, todo: 0, inProgress: 0, inReview: 0, completed: 0, totalPoints: 0, certifiedPoints: 0 };
      const ev = evByTeam.get(id) ?? { total: 0, verified: 0, pending: 0, corrections: 0, rejected: 0 };
      const mt = meetByTeam.get(id) ?? { total: 0, upcoming: 0, completed: 0 };
      const fs = fsByTeam.get(id) ?? null;
      const rv = revByTeam.get(id) ?? {
        projectProposals: 0,
        projectModifications: 0,
        taskProposals: 0,
        taskCompletions: 0,
        evidenceReviews: 0,
        meetingRequests: 0,
        attendanceCorrections: 0,
        finalSubmissions: 0,
      };
      const pr = progByTeam.get(id) ?? null;
      const pendingReviewCount =
        rv.projectProposals +
        rv.projectModifications +
        rv.taskProposals +
        rv.taskCompletions +
        rv.evidenceReviews +
        rv.meetingRequests +
        rv.attendanceCorrections +
        rv.finalSubmissions;

      map.set(id, {
        projectId: p?.id ?? null,
        projectCode: p?.projectCode ?? null,
        projectTitle: p?.title || null,
        projectStatus: p?.state ?? 'not_started',
        overallProgress: pr?.overallPercent ?? null,
        progressCalculationState: pr?.calculationState ?? 'unavailable',
        pendingReviewCount,
        pendingReviews: rv,
        finalSubmissionStatus: fs?.state ?? 'not_started',
        finalSubmissionApprovedVersion: fs?.approvedVersionNumber ?? null,
        taskSummary: tk,
        evidenceSummary: ev,
        meetingSummary: mt,
      });
    }
    return map;
  }

  async function getMentorTeamMonitoring(actor, teamIdRaw, { allowAdmin = false } = {}) {
    if (allowAdmin && actor?.role === 'admin') {
      // Admin read-only access permitted for institutional reporting
    } else {
      requireMentor(actor, 'Mentor access is required.');
    }
    const teamId = uuidParam(teamIdRaw, 'Team ID');

    const teamRes = await pool.query(
      `select
         t.id,
         t.name,
         t.state::text as state,
         t.group_number as "groupNumber",
         t.leader_id as "leaderId",
         t.mentor_id as "mentorId",
         t.session_id as "sessionId",
         s.code as "sessionCode",
         s.label as "sessionLabel",
         s.academic_year as "academicYear",
         s.semester,
         s.department,
         m.full_name as "mentorName",
         m.email as "mentorEmail"
       from projexa.teams t
       join projexa.academic_sessions s on s.id = t.session_id
       join projexa.profiles m on m.id = t.mentor_id
       where t.id = $1`,
      [teamId],
    );
    const team = teamRes.rows[0];
    if (!team) throw new ApiError(404, 'NOT_FOUND', 'Team not found.');
    if (!(allowAdmin && actor.role === 'admin') && team.mentorId !== actor.id) {
      throw new ApiError(403, 'FORBIDDEN', 'You may only view monitoring details for your assigned teams.');
    }

    const [summariesMap, progressWs, membersRes, projectRes] = await Promise.all([
      loadTeamSummariesMap(team.mentorId, [teamId]),
      progressService.getWorkspace({ id: team.mentorId, role: 'mentor' }),
      pool.query(
        `select
           tm.student_id as "studentId",
           p.full_name as "fullName",
           p.email,
           sa.enrollment,
           sa.roll_number as "rollNumber",
           sa.batch,
           (t.leader_id = tm.student_id) as "isLeader",
           coalesce(ti.assigned_responsibilities, '[]'::jsonb) as "assignedResponsibilities"
         from projexa.team_memberships tm
         join projexa.teams t on t.id = tm.team_id
         join projexa.profiles p on p.id = tm.student_id
         left join projexa.student_academics sa on sa.profile_id = p.id
         left join projexa.team_invitations ti
           on ti.team_id = tm.team_id and ti.student_id = tm.student_id and ti.state = 'accepted'
         where tm.team_id = $1 and tm.ended_at is null
         order by (t.leader_id = tm.student_id) desc, p.full_name asc`,
        [teamId],
      ),
      pool.query(
        `select
           p.id,
           p.project_code as "projectCode",
           p.state::text as state,
           av.number as "approvedVersionNumber",
           av.proposal as "approvedProposal"
         from projexa.projects p
         left join projexa.project_versions av on av.id = p.approved_version_id
         where p.team_id = $1`,
        [teamId],
      ),
    ]);

    const summary = summariesMap.get(teamId);
    const progTeam = (progressWs.assignedTeams ?? []).find((t) => t.teamId === teamId) ?? null;
    const projRow = projectRes.rows[0] ?? null;

    return {
      team: {
        id: team.id,
        name: team.name,
        state: team.state,
        groupNumber: team.groupNumber,
        leaderId: team.leaderId,
        sessionId: team.sessionId,
        sessionCode: team.sessionCode,
        sessionLabel: team.sessionLabel,
        academicYear: team.academicYear,
        semester: team.semester,
        department: team.department,
        mentorId: team.mentorId,
        mentorName: team.mentorName,
        mentorEmail: team.mentorEmail,
      },
      members: membersRes.rows,
      project: projRow
        ? {
            id: projRow.id,
            projectCode: projRow.projectCode,
            state: projRow.state,
            title: summary?.projectTitle ?? null,
            approvedVersionNumber: projRow.approvedVersionNumber ?? null,
            approvedProposal: projRow.approvedProposal ?? null,
          }
        : null,
      summary,
      teamProgress: progTeam?.teamProgress ?? null,
      teammatesProgress: progTeam?.teammates ?? [],
    };
  }

  return {
    loadTeamSummariesMap,
    getMentorTeamMonitoring,
  };
}
