import { requireStudent } from '../accounts/authorization.js';
import { PROVISIONAL_POLICY, percent, score } from '../progress/calculation.js';
import { createProgressService } from '../progress/progressService.js';

async function existingTables(pool) {
  const res = await pool.query(`
    select table_name
    from information_schema.tables
    where table_schema = 'projexa'
  `);
  return new Set(res.rows.map((r) => r.table_name));
}

export function resolveStudentStage({ team, project }) {
  if (project?.completionState === 'archived' || project?.completionState === 'closed') {
    return 'archived';
  }
  if (
    project?.completionState &&
    ['submitted', 'under_review', 'resubmitted', 'mentor_approved', 'awaiting_closure'].includes(
      project.completionState,
    )
  ) {
    return 'final_pending';
  }
  if (!team) return 'no_team';
  if (team.state !== 'approved') return 'team_pending';
  if (!project) return 'needs_project';
  if (project.state !== 'approved') return 'proposal_pending';
  return 'active';
}

export function createStudentDashboardService(pool) {
  return {
    async getDashboard(actor) {
      requireStudent(actor, 'Student access is required.');

      const [tables, dateRes] = await Promise.all([
        existingTables(pool),
        pool.query(`select projexa.institution_date()::text as today`),
      ]);
      const institutionDate = dateRes.rows[0]?.today ?? new Date().toISOString().slice(0, 10);

      const hasTeams = tables.has('teams') && tables.has('team_memberships');
      const hasProjects = hasTeams && tables.has('projects');
      const hasTasks = hasProjects && tables.has('official_tasks');
      const hasEvidence = hasTasks && tables.has('evidence_items') && tables.has('evidence_versions') && tables.has('evidence_reviews');
      const hasMilestones = hasProjects && tables.has('milestones');
      const hasMeetings = hasTeams && tables.has('meetings') && tables.has('meeting_participants');
      const hasAttendance = hasMeetings && tables.has('meeting_attendance');
      const hasActivity = hasTeams && tables.has('workflow_events');

      let teamData = null;
      if (hasTeams) {
        const finalizedRes = await pool.query(
          `select
             t.id,
             t.name,
             t.group_number as "groupNumber",
             t.state::text as state,
             m.full_name as "mentorName",
             l.full_name as "leaderName",
             coalesce(tm.responsibilities, '[]'::jsonb) as "myResponsibilities",
             (select count(*)::int from projexa.team_memberships tm2 where tm2.team_id = t.id and tm2.ended_at is null) as "memberCount"
           from projexa.team_memberships tm
           join projexa.teams t on t.id = tm.team_id
           left join projexa.profiles m on m.id = t.mentor_id
           left join projexa.profiles l on l.id = t.leader_id
           where tm.student_id = $1 and tm.ended_at is null and t.state::text <> 'rejected'
           order by tm.joined_at desc
           limit 1`,
          [actor.id],
        );
        teamData = finalizedRes.rows[0] ?? null;

        if (!teamData && tables.has('team_invitations')) {
          const formingRes = await pool.query(
            `select
               t.id,
               t.name,
               t.group_number as "groupNumber",
               t.state::text as state,
               m.full_name as "mentorName",
               l.full_name as "leaderName",
               coalesce(i.assigned_responsibilities, '[]'::jsonb) as "myResponsibilities",
               (select count(*)::int from projexa.team_invitations i2 where i2.team_id = t.id and i2.state = 'accepted') as "memberCount"
             from projexa.team_invitations i
             join projexa.teams t on t.id = i.team_id
             left join projexa.profiles m on m.id = t.mentor_id
             left join projexa.profiles l on l.id = t.leader_id
             where i.student_id = $1 and i.state = 'accepted' and t.state::text = 'forming'
             order by i.decided_at desc
             limit 1`,
            [actor.id],
          );
          teamData = formingRes.rows[0] ?? null;
        }

        if (teamData) {
          teamData.myResponsibilities = Array.isArray(teamData.myResponsibilities) ? teamData.myResponsibilities : [];
          teamData.isIncomplete = teamData.state === 'approved' && Number(teamData.memberCount) < 2;
        }
      }

      let projectData = null;
      if (hasProjects && teamData) {
        const hasVersions = tables.has('project_versions') && tables.has('project_reviews') && tables.has('project_modifications');
        const projRes = await pool.query(
          hasVersions
            ? `select
                 p.id,
                 p.project_code as "projectCode",
                 coalesce(av.proposal->>'title', pv.proposal->>'title', p.title, t.name) as title,
                 p.state::text as state,
                 p.completion_state::text as "completionState",
                 coalesce(av.number, pv.number) as "currentVersionNumber",
                 pm.state as "openModificationState",
                 (
                   select pr.feedback
                   from projexa.project_versions v2
                   join projexa.project_reviews pr on pr.version_id = v2.id
                   where v2.project_id = p.id
                   order by v2.number desc
                   limit 1
                 ) as "latestFeedback"
               from projexa.projects p
               join projexa.teams t on t.id = p.team_id
               left join projexa.project_versions av on av.id = p.approved_version_id
               left join projexa.project_versions pv on pv.id = p.pending_version_id
               left join projexa.project_modifications pm on pm.id = p.open_modification_id
               where p.team_id = $1
               limit 1`
            : `select
                 p.id,
                 coalesce(p.title, t.name) as title,
                 p.state::text as state,
                 p.completion_state::text as "completionState"
               from projexa.projects p
               join projexa.teams t on t.id = p.team_id
               where p.team_id = $1
               limit 1`,
          [teamData.id],
        );
        projectData = projRes.rows[0] ?? null;
      }

      // Tasks & Progress
      let tasksSection = {
        available: false,
        total: 0,
        todoCount: 0,
        inProgressCount: 0,
        inReviewCount: 0,
        correctionsCount: 0,
        completedCount: 0,
        pendingProposalsCount: 0,
        overdueCount: 0,
        upcoming: [],
      };
      let progressSection = { available: false, team: null, individual: null };
      let scoredTasks = [];

      if (hasTasks && projectData && projectData.state === 'approved') {
        const hasCompletionCols = tables.has('task_completion_reviews');
        const hasProposalsTable = tables.has('task_proposals');
        const [taskRes, propRes] = await Promise.all([
          pool.query(
            `select
               ot.id,
               ot.title,
               ot.state::text as state,
               ot.due_on::text as "dueOn",
               ot.points,
               ot.requires_evidence as "requiresEvidence",
               coalesce(ot.task_owners, '[]'::jsonb) as "taskOwners",
               coalesce(ot.evidence_owners, '[]'::jsonb) as "evidenceOwners",
               ${hasCompletionCols ? 'ot.completion_feedback' : 'null::text'} as "completionFeedback",
               ${hasEvidence
                 ? `exists(
                      select 1
                      from projexa.evidence_items ei
                      join projexa.evidence_versions ev on ev.evidence_id = ei.id and ev.number = ei.last_version
                      join projexa.evidence_reviews er on er.version_id = ev.id
                      where ei.task_id = ot.id
                        and ei.state = 'verified'
                        and ev.task_certification = ot.certification
                        and er.decision = 'verified'
                        and (ot.reopened_at is null or er.reviewed_at >= ot.reopened_at)
                    )`
                 : 'false'} as eligible
             from projexa.official_tasks ot
             where ot.project_id = $1
               and ot.state::text <> 'cancelled'
             order by ot.due_on asc nulls last, ot.id asc`,
            [projectData.id],
          ),
          hasProposalsTable
            ? pool.query(
                `select count(*)::int as cnt
                 from projexa.task_proposals
                 where project_id = $1 and state in ('draft', 'submitted', 'corrections')`,
                [projectData.id],
              )
            : Promise.resolve({ rows: [{ cnt: 0 }] }),
        ]);

        scoredTasks = taskRes.rows.map((r) => ({
          id: r.id,
          title: r.title,
          state: r.state,
          dueOn: r.dueOn,
          points: Number(r.points),
          requiresEvidence: Boolean(r.requiresEvidence),
          taskOwners: Array.isArray(r.taskOwners) ? r.taskOwners : [],
          evidenceOwners: Array.isArray(r.evidenceOwners) ? r.evidenceOwners : [],
          completionFeedback: r.completionFeedback ?? null,
          eligible: Boolean(r.eligible),
          overdue: Boolean(r.dueOn && r.dueOn < institutionDate && r.state !== 'completed'),
        }));

        const myTasks = scoredTasks.filter((t) =>
          t.taskOwners.some((owner) => owner.id === actor.id && owner.share > 0),
        );

        let evidenceSummary = undefined;
        if (hasEvidence) {
          const evRes = await pool.query(
            `select
               count(*) filter (where ei.state <> 'draft')::int as submitted,
               count(*) filter (where ei.state = 'submitted')::int as pending,
               count(*) filter (where ei.state = 'corrections')::int as corrections,
               count(*) filter (where ei.state = 'verified' and ev.task_certification = ot.certification and ot.state <> 'cancelled')::int as verified,
               count(*) filter (where er.decision = 'verified' and ev.task_certification <> ot.certification and ot.state <> 'cancelled')::int as reverification
             from projexa.evidence_items ei
             join projexa.official_tasks ot on ot.id = ei.task_id
             left join projexa.evidence_versions ev on ev.evidence_id = ei.id and ev.number = ei.last_version
             left join projexa.evidence_reviews er on er.version_id = ev.id
             where ei.project_id = $1
               and (ei.creator_id = $2::uuid or ei.contributors @> jsonb_build_array($2::uuid::text))`,
            [projectData.id, actor.id],
          );
          evidenceSummary = evRes.rows[0];
        }

        tasksSection = {
          available: true,
          total: myTasks.length,
          todoCount: myTasks.filter((t) => t.state === 'todo').length,
          inProgressCount: myTasks.filter((t) => t.state === 'in_progress').length,
          inReviewCount: myTasks.filter((t) => t.state === 'in_review').length,
          correctionsCount: myTasks.filter((t) => t.state === 'in_progress' && Boolean(t.completionFeedback)).length,
          completedCount: myTasks.filter((t) => t.state === 'completed').length,
          pendingProposalsCount: propRes.rows[0]?.cnt ?? 0,
          overdueCount: myTasks.filter((t) => t.overdue).length,
          upcoming: myTasks
            .filter((t) => t.state !== 'completed')
            .slice(0, 5)
            .map(({ id, title, state, dueOn, overdue, points }) => ({
              id,
              title,
              state,
              dueOn,
              overdue,
              points,
            })),
          ...(evidenceSummary ? { evidenceSummary } : {}),
        };
      }

      // Meetings & Attendance
      let meetingsSection = { available: false, nextMeeting: null, attendanceSummary: null };
      let teamAttendanceRows = [];
      let myAttendanceRows = [];

      if (hasMeetings && teamData) {
        const [meetRes, countsRes] = await Promise.all([
          pool.query(
            `select
               m.id,
               m.title,
               m.starts_at::text as "startsAt",
               m.ends_at::text as "endsAt",
               m.state::text as state,
               m.mode,
               m.venue as location
             from projexa.meetings m
             join projexa.meeting_participants mp on mp.meeting_id = m.id
             where m.team_id = $1
               and mp.student_id = $2
               and mp.removed_at is null
               and m.state::text = 'scheduled'
               and m.ends_at > now()
             order by m.starts_at asc`,
            [teamData.id, actor.id],
          ),
          pool.query(
            `select
               (select count(*)::int from projexa.meeting_requests mr where mr.team_id = $1 and mr.requested_by = $2 and mr.state in ('pending', 'corrections')) as "pendingRequestsCount",
               (select count(*)::int from projexa.attendance_correction_requests acr join projexa.meetings m on m.id = acr.meeting_id where m.team_id = $1 and acr.student_id = $2 and acr.state = 'pending') as "pendingCorrectionsCount",
               (select count(*)::int from projexa.meeting_action_items ai join projexa.meetings m on m.id = ai.meeting_id where m.team_id = $1::uuid and ai.task_proposal_id is null and (ai.assignee_ids @> jsonb_build_array($2::uuid::text) or jsonb_array_length(ai.assignee_ids) = 0)) as "actionItemsCount"`,
            [teamData.id, actor.id],
          ),
        ]);

        let attendanceSummary = null;
        if (hasAttendance) {
          const attRes = await pool.query(
            `select ai.student_id, ai.status::text as status, ai.has_pending_correction
             from projexa.attendance_inputs ai
             where ai.team_id = $1 and ai.meeting_state = 'completed'`,
            [teamData.id],
          );
          teamAttendanceRows = attRes.rows.filter((r) => r.status === 'present' || r.status === 'absent');
          myAttendanceRows = attRes.rows.filter((r) => r.student_id === actor.id);

          let present = 0;
          let absent = 0;
          let notRecorded = 0;
          for (const row of myAttendanceRows) {
            if (row.status === 'present') present += 1;
            else if (row.status === 'absent') absent += 1;
            else notRecorded += 1;
          }
          const eligible = present + absent;
          attendanceSummary = {
            present,
            absent,
            excused: 0,
            notRecorded,
            eligible,
            percent: eligible > 0 ? percent(present, eligible) : null,
          };
        }

        meetingsSection = {
          available: true,
          nextMeeting: meetRes.rows[0] ?? null,
          upcomingCount: meetRes.rows.length,
          pendingRequestsCount: countsRes.rows[0]?.pendingRequestsCount ?? 0,
          pendingCorrectionsCount: countsRes.rows[0]?.pendingCorrectionsCount ?? 0,
          actionItemsCount: countsRes.rows[0]?.actionItemsCount ?? 0,
          attendanceSummary,
        };
      }

      let otherTeamsProgress = [];
      if (hasTasks && tables.has('progress_snapshots')) {
        try {
          const pSvc = createProgressService(pool);
          const pWs = await pSvc.getWorkspace(actor);
          otherTeamsProgress = pWs.otherTeamsProgress ?? [];
          const toLegacyScore = (res) => {
            if (!res) return null;
            const mapComp = (c, isAtt = false) => ({
              earned: c.earned,
              possible: c.possible,
              missing: isAtt ? res.counts.unrecordedMeetings : 0,
              eligible: isAtt ? c.possible + res.counts.unrecordedMeetings : c.possible,
              status: c.available ? 'available' : 'unavailable',
              complete: c.available,
              percent: c.percent,
              weight: c.weight,
              contribution: c.weightedEarned,
            });
            return {
              components: {
                task: mapComp(res.components.task),
                evidence: mapComp(res.components.evidence),
                attendance: mapComp(res.components.attendance, true),
              },
              overall: res.overallPercent,
              partial: res.assessableWeight > 0 && res.assessableWeight < 100 ? res.earnedAvailablePoints : null,
              coveredWeight: res.assessableWeight,
              status: res.calculationState === 'complete' ? 'complete' : res.calculationState === 'provisional' ? 'partial' : 'unavailable',
              provisional: true,
              outstanding: Math.max(0, res.components.task.possible - res.components.task.earned),
              pendingCorrections: res.counts.pendingCorrections,
              excused: 0,
              counts: {
                task: {
                  total: res.counts.assignedTasks,
                  completed: res.counts.certifiedTasks,
                  points: res.components.task.possible,
                  completedPoints: res.components.task.earned,
                },
                evidence: {
                  required: res.counts.assignedTasks,
                  verified: res.counts.certifiedTasks,
                  points: res.components.evidence.possible,
                  verifiedPoints: res.components.evidence.earned,
                },
                attendance: {
                  present: res.counts.presentMeetings,
                  absent: res.counts.absentMeetings,
                  excused: 0,
                  includedExcused: 0,
                  notRecorded: res.counts.unrecordedMeetings,
                  eligible: res.counts.presentMeetings + res.counts.absentMeetings + res.counts.unrecordedMeetings,
                  recorded: res.counts.presentMeetings + res.counts.absentMeetings,
                  completeness:
                    res.counts.presentMeetings + res.counts.absentMeetings + res.counts.unrecordedMeetings > 0
                      ? percent(
                          res.counts.presentMeetings + res.counts.absentMeetings,
                          res.counts.presentMeetings + res.counts.absentMeetings + res.counts.unrecordedMeetings,
                        )
                      : null,
                },
              },
            };
          };
          if (projectData && projectData.state === 'approved' && pWs.teamDetail && pWs.individual) {
            progressSection = {
              available: true,
              team: toLegacyScore(pWs.teamDetail.teamProgress),
              individual: toLegacyScore(pWs.individual),
            };
          }
        } catch {
          // Fallback to legacy scoring if foundation schema
        }
      }

      if (!progressSection.available && hasTasks && projectData && projectData.state === 'approved') {
        progressSection = {
          available: true,
          team: score(scoredTasks, teamAttendanceRows, PROVISIONAL_POLICY, null),
          individual: score(scoredTasks, myAttendanceRows, PROVISIONAL_POLICY, actor.id),
        };
      }

      // Current milestone & summary
      let milestoneSection = { available: false, current: null, summary: null };
      if (hasMilestones && projectData) {
        const msRes = await pool.query(
          `select m.id, m.title, m.state::text as state, m.due_on::text as "dueOn", m.position,
                  m.needs_reassessment as "needsReassessment",
                  (m.due_on is not null and m.due_on < $2::date and m.state::text not in ('completed', 'in_review')) as overdue,
                  coalesce((select sum(ot.points)::int from projexa.milestone_tasks mt join projexa.official_tasks ot on ot.id = mt.task_id where mt.milestone_id = m.id and ot.state <> 'cancelled'), 0) as "totalPoints",
                  coalesce((select sum(ot.points)::int from projexa.milestone_tasks mt join projexa.official_tasks ot on ot.id = mt.task_id where mt.milestone_id = m.id and ot.state = 'completed'), 0) as "certifiedPoints",
                  (select count(*)::int from projexa.milestone_tasks mt join projexa.official_tasks ot on ot.id = mt.task_id where mt.milestone_id = m.id and ot.state <> 'cancelled') as "taskCount"
           from projexa.milestones m
           where m.project_id = $1
           order by (m.state::text = 'completed') asc, m.position asc, m.due_on asc nulls last, m.id asc`,
          [projectData.id, institutionDate],
        );
        const allMs = msRes.rows.map((m) => ({
          ...m,
          progressPercent: m.totalPoints > 0 ? Math.round((m.certifiedPoints / m.totalPoints) * 100) : null,
        }));
        const current = allMs.find((m) => m.state !== 'completed') ?? allMs[0] ?? null;
        milestoneSection = {
          available: true,
          current,
          summary: {
            total: allMs.length,
            upcoming: allMs.filter((m) => m.state === 'upcoming').length,
            inProgress: allMs.filter((m) => ['in_progress', 'reopened', 'corrections'].includes(m.state)).length,
            inReview: allMs.filter((m) => m.state === 'in_review').length,
            completed: allMs.filter((m) => m.state === 'completed').length,
            overdue: allMs.filter((m) => m.overdue).length,
          },
        };
      }

      // Pending approvals / invitations / corrections (distinct from unread notifications)
      const approvalItems = [];
      let approvalsAvailable = false;
      if (tables.has('team_invitations')) {
        approvalsAvailable = true;
        const invRes = await pool.query(
          `select i.id, t.name as title, i.state::text as status, i.created_at::text as "updatedAt"
           from projexa.team_invitations i
           join projexa.teams t on t.id = i.team_id
           where i.student_id = $1 and i.state::text = 'pending'`,
          [actor.id],
        );
        for (const r of invRes.rows) {
          approvalItems.push({
            id: r.id,
            kind: 'team_invitation',
            title: `Team invitation: ${r.title}`,
            status: r.status,
            updatedAt: r.updatedAt,
          });
        }
      }
      if (hasProjects && projectData && ['awaiting_review', 'corrections'].includes(projectData.state)) {
        approvalsAvailable = true;
        approvalItems.push({
          id: projectData.id,
          kind: 'proposal',
          title: projectData.title,
          status: projectData.state,
          updatedAt: institutionDate,
        });
      }

      // Recent activity
      let activitySection = { available: false, items: [] };
      if (hasActivity && teamData) {
        const actRes = await pool.query(
          `select id::text as id, summary, kind as category, created_at::text as "createdAt"
           from projexa.workflow_events
           where team_id = $1
           order by created_at desc, id desc
           limit 6`,
          [teamData.id],
        );
        const seen = new Set();
        const deduped = [];
        for (const row of actRes.rows) {
          const key = row.summary.trim().toLowerCase();
          if (seen.has(key)) continue;
          seen.add(key);
          deduped.push(row);
        }
        activitySection = { available: true, items: deduped };
      }

      const stage = resolveStudentStage({ team: teamData, project: projectData });

      return {
        student: {
          id: actor.id,
          fullName: actor.fullName,
          email: actor.email,
          enrollment: actor.enrollment ?? null,
          rollNumber: actor.rollNumber ?? null,
          department: actor.department ?? null,
          academicSession: actor.academicSession ?? null,
          academicYear: actor.academicYear ?? null,
          semester: actor.semester ?? null,
          batch: actor.batch ?? null,
        },
        stage,
        institutionDate,
        team: { available: hasTeams, data: teamData },
        project: { available: hasProjects, data: projectData },
        progress: progressSection,
        tasks: tasksSection,
        approvals: {
          available: approvalsAvailable,
          pendingCount: approvalItems.length,
          items: approvalItems,
        },
        milestone: milestoneSection,
        meetings: meetingsSection,
        otherTeamsProgress,
        activity: activitySection,
      };
    },
  };
}
