import { requireAdmin, requireRole } from '../accounts/authorization.js';
import { ApiError, optionalText, uuidParam } from '../accounts/validation.js';
import { createAdminOperationsService } from '../admin/adminOperationsService.js';
import { recordAuditEvent } from '../audit/auditHelper.js';
import { createProgressService } from '../progress/progressService.js';
import { createMentorMonitoringService } from '../teams/mentorMonitoringService.js';
import { renderPdf, renderXlsx, REPORT_MEDIA, safeFilename } from './reportFormats.js';

function parseFormat(raw) {
  const fmt = String(raw || 'pdf').trim().toLowerCase();
  if (fmt !== 'pdf' && fmt !== 'xlsx') {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Report format must be pdf or xlsx.');
  }
  return fmt;
}

function progressStateLabel(calc) {
  if (!calc) return 'Unavailable';
  if (calc.calculationState === 'complete') return 'Fully Calculated (40/40/20)';
  if (calc.calculationState === 'provisional') return 'Provisional (N/A components excluded without redistribution)';
  return 'Unavailable (N/A)';
}

export function createMentorReportService(pool) {
  const monitoring = createMentorMonitoringService(pool);
  const progressService = createProgressService(pool);
  const adminOps = createAdminOperationsService(pool);

  async function finalizeExport(actor, reportType, filenameBase, format, reportPayload, entityId) {
    const buffer = format === 'xlsx' ? await renderXlsx(reportPayload) : await renderPdf(reportPayload);
    await recordAuditEvent(pool, {
      actorId: actor.id,
      action: `${actor.role === 'admin' ? 'ADMIN' : 'MENTOR'}_REPORT_EXPORTED_${reportType.toUpperCase()}`,
      entityType: 'report',
      entityId,
      details: { reportType, format },
    });
    return {
      buffer,
      mimeType: REPORT_MEDIA[format],
      filename: safeFilename(filenameBase, format),
    };
  }

  return {
    async exportStudentReport(actor, teamIdRaw, studentIdRaw, formatRaw, { allowAdmin = false } = {}) {
      if (allowAdmin) requireRole(actor, ['mentor', 'admin']);
      else requireRole(actor, ['mentor'], 'Mentor access is required.');
      const format = parseFormat(formatRaw);
      const teamId = uuidParam(teamIdRaw, 'Team ID');
      const studentId = uuidParam(studentIdRaw, 'Student ID');

      const data = await monitoring.getMentorTeamMonitoring(actor, teamId, { allowAdmin });
      const member = data.members.find((m) => m.studentId === studentId);
      if (!member) {
        throw new ApiError(404, 'NOT_FOUND', 'Student is not an active member of this team.');
      }
      const prog = data.teammatesProgress.find((m) => m.studentId === studentId);

      const [memberDetail, evRes, attRes] = await Promise.all([
        progressService.getTeamMemberDetailForMentor({ id: data.team.mentorId, role: 'mentor' }, teamId, studentId),
        pool.query(
          `select
             ei.title,
             ei.category,
             ei.state::text as state,
             ot.title as "taskTitle"
           from projexa.evidence_items ei
           join projexa.official_tasks ot on ot.id = ei.task_id
           join projexa.projects p on p.id = ei.project_id
           where p.team_id = $1
             and (ei.creator_id = $2 or exists (select 1 from jsonb_array_elements_text(ei.contributors) c where c = $2::text))
             and ei.state <> 'draft'
           order by ei.updated_at desc`,
          [teamId, studentId],
        ),
        pool.query(
          `select
             mt.title as "meetingTitle",
             to_char(mt.starts_at at time zone 'Asia/Kolkata', 'YYYY-MM-DD') as "meetingDate",
             ai.status::text as status
           from projexa.attendance_inputs ai
           join projexa.meetings mt on mt.id = ai.meeting_id
           where ai.team_id = $1 and ai.student_id = $2 and ai.eligible_record = true
           order by mt.starts_at desc`,
          [teamId, studentId],
        ),
      ]);
      const studentTasks = memberDetail.tasks ?? [];

      const generatedAt = new Date().toISOString();
      const report = {
        title: `Individual Student Report — ${member.fullName}`,
        subtitle: `PROJEXA · ${data.team.sessionLabel} (${data.team.department}) · Team: ${data.team.name}`,
        generatedAt,
        summary: [
          ['Institution', 'PROJEXA'],
          ['Academic Session', data.team.sessionLabel],
          ['Department & Batch', `${data.team.department}${member.batch ? ` / ${member.batch}` : ''}`],
          ['Student Name', member.fullName],
          ['Enrollment / Roll Number', `${member.enrollment ?? 'N/A'} / ${member.rollNumber ?? 'N/A'}`],
          ['Team & Role', `${data.team.name}${member.isLeader ? ' (Team Leader)' : ' (Member)'}`],
          ['Project Title', data.project?.title || 'Project Pending Approval'],
          ['Assigned Mentor', data.team.mentorName],
          ['Progress Status', progressStateLabel(prog)],
          ['Individual Overall Progress', prog?.overallPercent ?? null, 'percent'],
          ['Task Contribution (40%)', prog?.taskPercent ?? null, 'percent'],
          ['Certified / Assigned Task Points', `${prog?.earnedTaskPoints ?? 0} / ${prog?.allocatedPoints ?? 0}`],
          ['Evidence Contribution (40%)', prog?.evidencePercent ?? null, 'percent'],
          ['Attendance Component (20%)', prog?.attendancePercent ?? null, 'percent'],
          ['Pending / Attention Items', (prog?.attentionReasons ?? []).join('; ') || 'None'],
          ['Generated At (UTC)', generatedAt],
        ],
        tables: [
          {
            title: 'Task Contributions',
            columns: [
              { label: 'Task Title', type: 'text', width: 34 },
              { label: 'Stage', type: 'text', width: 16 },
              { label: 'Points', type: 'number', width: 12 },
              { label: 'Share (%)', type: 'percent', width: 14 },
              { label: 'Certified', type: 'text', width: 14 },
            ],
            rows: studentTasks.map((r) => [
              r.title,
              r.state,
              r.points,
              r.contributionShare,
              r.certified ? 'Yes' : 'No',
            ]),
          },
          {
            title: 'Evidence Submissions',
            columns: [
              { label: 'Evidence Title', type: 'text', width: 30 },
              { label: 'Task', type: 'text', width: 28 },
              { label: 'Category', type: 'text', width: 18 },
              { label: 'Status', type: 'text', width: 16 },
            ],
            rows: evRes.rows.map((r) => [r.title, r.taskTitle, r.category, r.state]),
          },
          {
            title: 'Finalized Attendance Records',
            columns: [
              { label: 'Meeting Title', type: 'text', width: 36 },
              { label: 'Date (IST)', type: 'text', width: 18 },
              { label: 'Status', type: 'text', width: 16 },
            ],
            rows: attRes.rows.map((r) => [r.meetingTitle, r.meetingDate, r.status]),
          },
        ],
      };

      return finalizeExport(actor, 'student', `student-report-${member.fullName}-${data.team.name}`, format, report, studentId);
    },

    async exportTeamReport(actor, teamIdRaw, formatRaw, { allowAdmin = false } = {}) {
      if (allowAdmin) requireRole(actor, ['mentor', 'admin']);
      else requireRole(actor, ['mentor'], 'Mentor access is required.');
      const format = parseFormat(formatRaw);
      const teamId = uuidParam(teamIdRaw, 'Team ID');
      const data = await monitoring.getMentorTeamMonitoring(actor, teamId, { allowAdmin });
      const generatedAt = new Date().toISOString();

      const report = {
        title: `Team Progress Report — ${data.team.name}`,
        subtitle: `PROJEXA · ${data.team.sessionLabel} (${data.team.department}) · Mentor: ${data.team.mentorName}`,
        generatedAt,
        summary: [
          ['Institution', 'PROJEXA'],
          ['Team Name', data.team.name],
          ['Group Number', data.team.groupNumber || 'Pending Finalization'],
          ['Academic Session', data.team.sessionLabel],
          ['Project Title', data.project?.title || 'Project Pending Approval'],
          ['Project Status', data.project?.state ?? 'not_started'],
          ['Assigned Mentor', data.team.mentorName],
          ['Progress Model', 'Provisional 40/40/20 (Workload-based)'],
          ['Progress Status', progressStateLabel(data.teamProgress)],
          ['Overall Team Progress', data.teamProgress?.overallPercent ?? null, 'percent'],
          ['Team Task Contribution (40%)', data.teamProgress?.components?.task?.percent ?? null, 'percent'],
          ['Team Evidence Contribution (40%)', data.teamProgress?.components?.evidence?.percent ?? null, 'percent'],
          ['Team Attendance Component (20%)', data.teamProgress?.components?.attendance?.percent ?? null, 'percent'],
          ['Official Tasks (Completed / Total)', `${data.summary.taskSummary.completed} / ${data.summary.taskSummary.total}`],
          ['Pending Mentor Reviews', data.summary.pendingReviewCount, 'number'],
          ['Final Submission Status', data.summary.finalSubmissionStatus],
          ['Generated At (UTC)', generatedAt],
        ],
        tables: [
          {
            title: 'Individual Contributions',
            columns: [
              { label: 'Member Name', type: 'text', width: 26 },
              { label: 'Responsibilities', type: 'text', width: 28 },
              { label: 'Overall (%)', type: 'percent', width: 14 },
              { label: 'Tasks (%)', type: 'percent', width: 14 },
              { label: 'Evidence (%)', type: 'percent', width: 14 },
              { label: 'Attendance (%)', type: 'percent', width: 14 },
            ],
            rows: data.members.map((m) => {
              const p = data.teammatesProgress.find((tp) => tp.studentId === m.studentId);
              return [
                `${m.fullName}${m.isLeader ? ' (Leader)' : ''}`,
                m.assignedResponsibilities.join(', ') || 'None assigned',
                p?.overallPercent ?? null,
                p?.taskPercent ?? null,
                p?.evidencePercent ?? null,
                p?.attendancePercent ?? null,
              ];
            }),
          },
        ],
      };

      return finalizeExport(actor, 'team', `team-progress-${data.team.name}`, format, report, teamId);
    },

    async exportAttendanceReport(actor, teamIdRaw, studentIdRaw, formatRaw, { allowAdmin = false } = {}) {
      if (allowAdmin) requireRole(actor, ['mentor', 'admin']);
      else requireRole(actor, ['mentor'], 'Mentor access is required.');
      const format = parseFormat(formatRaw);
      const teamId = uuidParam(teamIdRaw, 'Team ID');
      const studentId = studentIdRaw ? uuidParam(studentIdRaw, 'Student ID') : null;
      const data = await monitoring.getMentorTeamMonitoring(actor, teamId, { allowAdmin });

      let targetStudent = null;
      if (studentId) {
        targetStudent = data.members.find((m) => m.studentId === studentId);
        if (!targetStudent) {
          throw new ApiError(404, 'NOT_FOUND', 'Student is not an active member of this team.');
        }
      }

      const attRes = await pool.query(
        `select
           mt.title as "meetingTitle",
           to_char(mt.starts_at at time zone 'Asia/Kolkata', 'YYYY-MM-DD') as "meetingDate",
           p.full_name as "studentName",
           ai.status::text as status
         from projexa.attendance_inputs ai
         join projexa.meetings mt on mt.id = ai.meeting_id
         join projexa.profiles p on p.id = ai.student_id
         where ai.team_id = $1
           and ai.eligible_record = true
           and ($2::uuid is null or ai.student_id = $2::uuid)
         order by mt.starts_at desc, p.full_name asc`,
        [teamId, studentId],
      );

      const presentCount = attRes.rows.filter((r) => r.status === 'present').length;
      const totalEligible = attRes.rows.length;
      const pct = totalEligible > 0 ? Math.round((presentCount / totalEligible) * 10000) / 100 : null;
      const generatedAt = new Date().toISOString();

      const report = {
        title: targetStudent
          ? `Attendance Report — ${targetStudent.fullName}`
          : `Attendance Report — ${data.team.name}`,
        subtitle: `PROJEXA · ${data.team.sessionLabel} · Finalized Present/Absent Records Only`,
        generatedAt,
        summary: [
          ['Institution', 'PROJEXA'],
          ['Team Name', data.team.name],
          ['Academic Session', data.team.sessionLabel],
          ['Scope', targetStudent ? `Individual: ${targetStudent.fullName}` : `Team (${data.members.length} active members)`],
          ['Finalized Present Records', presentCount, 'number'],
          ['Finalized Absent Records', totalEligible - presentCount, 'number'],
          ['Total Eligible Records', totalEligible, 'number'],
          ['Attendance Percentage', pct, 'percent'],
          ['Generated At (UTC)', generatedAt],
        ],
        tables: [
          {
            title: 'Finalized Attendance',
            columns: [
              { label: 'Meeting Title', type: 'text', width: 32 },
              { label: 'Meeting Date (IST)', type: 'text', width: 18 },
              { label: 'Student', type: 'text', width: 24 },
              { label: 'Recorded Status', type: 'text', width: 16 },
            ],
            rows: attRes.rows.map((r) => [r.meetingTitle, r.meetingDate, r.studentName, r.status]),
          },
        ],
      };

      const base = targetStudent ? `attendance-${targetStudent.fullName}` : `attendance-${data.team.name}`;
      return finalizeExport(actor, 'attendance', base, format, report, studentId ?? teamId);
    },

    async exportProjectSummaryReport(actor, teamIdRaw, formatRaw, { allowAdmin = false } = {}) {
      if (allowAdmin) requireRole(actor, ['mentor', 'admin']);
      else requireRole(actor, ['mentor'], 'Mentor access is required.');
      const format = parseFormat(formatRaw);
      const teamId = uuidParam(teamIdRaw, 'Team ID');
      const data = await monitoring.getMentorTeamMonitoring(actor, teamId, { allowAdmin });
      const generatedAt = new Date().toISOString();
      const ap = data.project?.approvedProposal ?? null;

      const report = {
        title: `Project Summary Report — ${ap?.title || data.team.name}`,
        subtitle: `PROJEXA · ${data.team.sessionLabel} · Mentor: ${data.team.mentorName}`,
        generatedAt,
        summary: [
          ['Institution', 'PROJEXA'],
          ['Team Name', data.team.name],
          ['Assigned Mentor', data.team.mentorName],
          ['Academic Session', data.team.sessionLabel],
          ['Project Code', data.project?.projectCode || 'Not Assigned'],
          ['Approval Status', ap ? `Approved (v${data.project.approvedVersionNumber})` : `Not Yet Approved (${data.project?.state ?? 'not_started'})`],
          ['Approved Project Title', ap?.title || 'Not Yet Approved'],
          ['Project Domain', ap?.domain || 'N/A'],
          ['Abstract', ap?.abstract || 'N/A'],
          ['Problem Statement', ap?.problem || 'N/A'],
          ['Objectives', ap?.objectives || 'N/A'],
          ['Proposed Solution', ap?.solution || 'N/A'],
          ['Technology Stack', ap?.technology || 'N/A'],
          ['Project Scope', ap?.scope || 'N/A'],
          ['Expected Outcomes', ap?.outcomes || 'N/A'],
          ['Overall Team Progress', data.teamProgress?.overallPercent ?? null, 'percent'],
          ['Official Tasks (Completed / Total)', `${data.summary.taskSummary.completed} / ${data.summary.taskSummary.total}`],
          ['Verified Evidence Items', `${data.summary.evidenceSummary.verified} / ${data.summary.evidenceSummary.total}`],
          ['Final Submission Status', data.summary.finalSubmissionStatus],
          [
            'Latest Approved Final Version',
            data.summary.finalSubmissionApprovedVersion ? `v${data.summary.finalSubmissionApprovedVersion}` : 'None',
          ],
          ['Generated At (UTC)', generatedAt],
        ],
        tables: [
          {
            title: 'Team Members',
            columns: [
              { label: 'Name', type: 'text', width: 26 },
              { label: 'Enrollment', type: 'text', width: 18 },
              { label: 'Responsibilities', type: 'text', width: 32 },
            ],
            rows: data.members.map((m) => [
              `${m.fullName}${m.isLeader ? ' (Leader)' : ''}`,
              m.enrollment ?? 'N/A',
              m.assignedResponsibilities.join(', ') || 'None assigned',
            ]),
          },
        ],
      };

      return finalizeExport(actor, 'project', `project-summary-${data.team.name}`, format, report, teamId);
    },

    async exportInstitutionalSummaryReport(actor, query = {}, formatRaw = 'pdf') {
      requireAdmin(actor);
      const format = parseFormat(formatRaw);
      const dash = await adminOps.getAdminDashboard(actor, query);
      const generatedAt = new Date().toISOString();

      const report = {
        title: 'PROJEXA Institutional Summary Report',
        subtitle: `Scope: ${dash.scope.sessionId ? 'Selected Academic Session' : 'All Academic Sessions'}${dash.scope.department ? ` · Dept: ${dash.scope.department}` : ''}${dash.scope.batch ? ` · Batch: ${dash.scope.batch}` : ''}`,
        generatedAt,
        summary: [
          ['Institution', 'PROJEXA'],
          ['Total / Active Students', `${dash.institution.totalStudents} / ${dash.institution.activeStudents}`],
          ['Total / Active Mentors', `${dash.institution.totalMentors} / ${dash.institution.activeMentors}`],
          ['Academic Sessions (Active / Draft / Archived)', `${dash.institution.activeSessions} / ${dash.institution.draftSessions} / ${dash.institution.archivedSessions}`],
          ['Active Finalized Teams', dash.academic.activeTeams, 'number'],
          ['Incomplete Teams (< 2 members)', dash.academic.incompleteTeams, 'number'],
          ['Unassigned Eligible Students', dash.academic.unassignedEligibleStudents, 'number'],
          ['Approved Projects', dash.academic.approvedProjects, 'number'],
          ['Pending Project Reviews', dash.academic.pendingProjectReviews, 'number'],
          ['Official Tasks (Completed / Total)', `${dash.academic.officialTasksCompleted} / ${dash.academic.officialTasksTotal}`],
          ['Verified Evidence Items', dash.academic.verifiedEvidence, 'number'],
          ['Finalized Attendance (%)', dash.academic.attendancePercent, 'percent'],
          ['Final Submissions (Approved / Pending)', `${dash.academic.finalSubmissionsApproved} / ${dash.academic.finalSubmissionsPending}`],
          ['Progress Distribution (Complete / Provisional / N/A)', `${dash.academic.progressDistribution.complete} / ${dash.academic.progressDistribution.provisional} / ${dash.academic.progressDistribution.unavailable}`],
          ['Generated At (UTC)', generatedAt],
        ],
        tables: [
          {
            title: 'Institutional Metrics',
            columns: [
              { label: 'Category', type: 'text', width: 28 },
              { label: 'Metric', type: 'text', width: 34 },
              { label: 'Value', type: 'text', width: 20 },
            ],
            rows: [
              ['Accounts', 'Active Students', String(dash.institution.activeStudents)],
              ['Accounts', 'Active Mentors', String(dash.institution.activeMentors)],
              ['Teams', 'Active Teams', String(dash.academic.activeTeams)],
              ['Teams', 'Incomplete Teams', String(dash.academic.incompleteTeams)],
              ['Projects', 'Approved Projects', String(dash.academic.approvedProjects)],
              ['Tasks', 'Certified Completed Tasks', String(dash.academic.officialTasksCompleted)],
              ['Evidence', 'Verified Evidence Items', String(dash.academic.verifiedEvidence)],
              ['Final Submissions', 'Approved Final Submissions', String(dash.academic.finalSubmissionsApproved)],
            ],
          },
        ],
      };

      return finalizeExport(actor, 'institutional', 'institutional-summary', format, report, dash.scope.sessionId ?? actor.id);
    },

    async exportMentorWorkloadReport(actor, query = {}, formatRaw = 'pdf') {
      requireAdmin(actor);
      const format = parseFormat(formatRaw);
      const sessionId = query.sessionId ? uuidParam(query.sessionId, 'Academic session') : null;
      const department = optionalText(query.department, 'Department', 100);
      const rows = await adminOps.computeMentorWorkloadRows({ sessionId, department });
      const generatedAt = new Date().toISOString();

      const report = {
        title: 'PROJEXA Mentor Workload Report',
        subtitle: `Scope: ${sessionId ? 'Selected Session' : 'All Sessions'}${department ? ` · Department: ${department}` : ''}`,
        generatedAt,
        summary: [
          ['Institution', 'PROJEXA'],
          ['Mentors Included', rows.length, 'number'],
          ['Total Assigned Teams', rows.reduce((s, r) => s + r.assignedTeamsCount, 0), 'number'],
          ['Total Pending Reviews', rows.reduce((s, r) => s + r.totalPending, 0), 'number'],
          ['Generated At (UTC)', generatedAt],
        ],
        tables: [
          {
            title: 'Mentor Workload',
            columns: [
              { label: 'Mentor Name', type: 'text', width: 24 },
              { label: 'Department', type: 'text', width: 18 },
              { label: 'Status', type: 'text', width: 12 },
              { label: 'Teams', type: 'number', width: 10 },
              { label: 'Students', type: 'number', width: 12 },
              { label: 'Pending Reviews', type: 'number', width: 16 },
            ],
            rows: rows.map((r) => [
              r.fullName,
              r.department || 'Institutional',
              r.status,
              r.assignedTeamsCount,
              r.assignedStudentsCount,
              r.totalPending,
            ]),
          },
        ],
      };

      return finalizeExport(actor, 'mentor_workload', 'mentor-workload', format, report, sessionId ?? actor.id);
    },
  };
}
