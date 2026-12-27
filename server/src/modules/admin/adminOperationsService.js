import { requireAdmin } from '../accounts/authorization.js';
import { ApiError, field, optionalText, uuidParam } from '../accounts/validation.js';
import { recordAuditEvent } from '../audit/auditHelper.js';
import { notify, notifyMany } from '../notifications/notificationService.js';
import { createProgressService } from '../progress/progressService.js';
import { renderPdf, renderXlsx, REPORT_MEDIA, safeFilename } from '../reports/reportFormats.js';
import { assertSessionMutable, assertTeamSessionMutable } from './adminSessionGuard.js';

const invalid = (msg) => new ApiError(400, 'VALIDATION_ERROR', msg);
const conflict = (msg) => new ApiError(409, 'CONFLICT', msg);
const notFound = (msg) => new ApiError(404, 'NOT_FOUND', msg);

export function createAdminOperationsService(pool) {
  const progressService = createProgressService(pool);

  async function withTx(fn) {
    const client = await pool.connect();
    try {
      await client.query('begin');
      const res = await fn(client);
      await client.query('commit');
      return res;
    } catch (err) {
      await client.query('rollback');
      throw err;
    } finally {
      client.release();
    }
  }

  async function computeMentorWorkloadRows({ search = '', department = '', sessionId = null, status = '', assignmentStatus = '', pendingStatus = '' } = {}) {
    const mentorsRes = await pool.query(
      `select
         p.id,
         p.full_name as "fullName",
         p.email,
         p.status::text as status,
         p.department,
         coalesce(mp.designation, '') as designation,
         coalesce(mp.specialization, '') as specialization,
         coalesce(mp.technical_expertise, '{}'::text[]) as "technicalExpertise"
       from projexa.profiles p
       left join projexa.mentor_profiles mp on mp.mentor_id = p.id
       where p.role = 'mentor'
       order by p.full_name asc`,
    );

    const teamsRes = await pool.query(
      `select
         t.id,
         t.name,
         t.mentor_id as "mentorId",
         t.session_id as "sessionId",
         t.state::text as state,
         s.label as "sessionLabel",
         (select count(*)::int from projexa.team_memberships tm where tm.team_id = t.id and tm.ended_at is null) as "memberCount",
         (select count(*)::int from projexa.projects p where p.team_id = t.id and p.state = 'awaiting_review') as "projectProposals",
         (select count(*)::int from projexa.project_modifications pm join projexa.projects p on p.id = pm.project_id where p.team_id = t.id and pm.state = 'awaiting_review') as "projectModifications",
         (select count(*)::int from projexa.task_proposals tp join projexa.projects p on p.id = tp.project_id where p.team_id = t.id and tp.state = 'submitted') as "taskProposals",
         (select count(*)::int from projexa.official_tasks ot join projexa.projects p on p.id = ot.project_id where p.team_id = t.id and ot.state = 'in_review') as "taskCompletions",
         (select count(*)::int from projexa.evidence_items ei join projexa.projects p on p.id = ei.project_id where p.team_id = t.id and ei.state = 'submitted') as "evidenceReviews",
         (select count(*)::int from projexa.meeting_requests mr where mr.team_id = t.id and mr.state = 'pending') as "meetingRequests",
         (select count(*)::int from projexa.attendance_correction_requests acr join projexa.meetings mt on mt.id = acr.meeting_id where mt.team_id = t.id and acr.state = 'pending') as "attendanceCorrections",
         (select count(*)::int from projexa.final_submissions fs where fs.team_id = t.id and fs.state = 'submitted') as "finalSubmissions"
       from projexa.teams t
       join projexa.academic_sessions s on s.id = t.session_id
       where t.state <> 'rejected'
         and ($1::uuid is null or t.session_id = $1::uuid)`,
      [sessionId],
    );

    const teamsByMentor = new Map();
    for (const t of teamsRes.rows) {
      if (!teamsByMentor.has(t.mentorId)) teamsByMentor.set(t.mentorId, []);
      teamsByMentor.get(t.mentorId).push(t);
    }

    const q = search.trim().toLowerCase();
    const deptQ = department.trim().toLowerCase();

    return mentorsRes.rows
      .map((m) => {
        const mTeams = teamsByMentor.get(m.id) ?? [];
        const assignedStudentsCount = mTeams.reduce((sum, t) => sum + t.memberCount, 0);
        const pending = {
          projectProposals: mTeams.reduce((s, t) => s + t.projectProposals, 0),
          projectModifications: mTeams.reduce((s, t) => s + t.projectModifications, 0),
          taskProposals: mTeams.reduce((s, t) => s + t.taskProposals, 0),
          taskCompletions: mTeams.reduce((s, t) => s + t.taskCompletions, 0),
          evidenceReviews: mTeams.reduce((s, t) => s + t.evidenceReviews, 0),
          meetingRequests: mTeams.reduce((s, t) => s + t.meetingRequests, 0),
          attendanceCorrections: mTeams.reduce((s, t) => s + t.attendanceCorrections, 0),
          finalSubmissions: mTeams.reduce((s, t) => s + t.finalSubmissions, 0),
        };
        const totalPending = Object.values(pending).reduce((a, b) => a + b, 0);
        return {
          ...m,
          assignedTeamsCount: mTeams.length,
          assignedStudentsCount,
          teams: mTeams.map((t) => ({ id: t.id, name: t.name, state: t.state, sessionLabel: t.sessionLabel, memberCount: t.memberCount })),
          pending,
          totalPending,
        };
      })
      .filter((m) => {
        if (q && !m.fullName.toLowerCase().includes(q) && !m.email.toLowerCase().includes(q) && !m.specialization.toLowerCase().includes(q)) {
          return false;
        }
        if (deptQ && (m.department ?? '').trim().toLowerCase() !== deptQ) return false;
        if (status && m.status !== status) return false;
        if (assignmentStatus === 'assigned' && m.assignedTeamsCount === 0) return false;
        if (assignmentStatus === 'unassigned' && m.assignedTeamsCount > 0) return false;
        if (pendingStatus === 'has_pending' && m.totalPending === 0) return false;
        if (pendingStatus === 'none' && m.totalPending > 0) return false;
        return true;
      });
  }

  return {
    computeMentorWorkloadRows,

    async createTeamAsAdmin(actor, body = {}) {
      requireAdmin(actor);
      const sessionId = uuidParam(body.sessionId, 'Academic session');
      const mentorId = uuidParam(body.mentorId, 'Mentor');
      const name = field(body.name || 'Draft Project Team', 'Team name', 2, 80);
      const rawIds = Array.isArray(body.studentIds) ? body.studentIds : [];
      if (rawIds.length === 0 || rawIds.length > 4) {
        throw invalid('Select between 1 and 4 eligible students to invite.');
      }
      const studentIds = [...new Set(rawIds.map((id) => uuidParam(id, 'Student ID')))];

      return withTx(async (db) => {
        await assertSessionMutable(db, sessionId);
        const sRes = await db.query(`select * from projexa.academic_sessions where id = $1 for update`, [sessionId]);
        const session = sRes.rows[0];
        if (!session) throw notFound('Academic session not found.');
        if (session.state !== 'active') throw conflict('Teams can only be formed in an active academic session.');

        const mRes = await db.query(
          `select id, full_name as "fullName", role::text as role, status::text as status
           from projexa.profiles where id = $1 for update`,
          [mentorId],
        );
        const mentor = mRes.rows[0];
        if (!mentor || mentor.role !== 'mentor' || mentor.status !== 'active') {
          throw conflict('Selected mentor must be an active mentor account.');
        }

        const students = [];
        for (const sid of studentIds) {
          const stRes = await db.query(
            `select p.id, p.full_name as "fullName", p.role::text as role, p.status::text as status,
                    sa.academic_session_id as "sessionId", sa.department, sa.batch, sa.division,
                    coalesce(sa.semester, $2) as semester,
                    projexa.student_matches_session(s, sa.department, sa.batch, coalesce(sa.semester, s.semester)) as matches
             from projexa.profiles p
             join projexa.student_academics sa on sa.profile_id = p.id
             join projexa.academic_sessions s on s.id = $3
             where p.id = $1`,
            [sid, session.semester, sessionId],
          );
          const st = stRes.rows[0];
          if (!st || st.role !== 'student' || st.status !== 'active' || st.sessionId !== sessionId || !st.matches) {
            throw conflict('One or more selected students are not eligible for this academic session.');
          }
          const busyRes = await db.query(
            `select 1 from projexa.team_memberships where student_id = $1 and session_id = $2 and ended_at is null
             union all
             select 1 from projexa.team_invitations where student_id = $1 and session_id = $2 and state in ('pending', 'accepted') and consumed_at is null`,
            [sid, sessionId],
          );
          if (busyRes.rows.length > 0) {
            throw conflict(`${st.fullName} already has an active team or pending invitation in this session.`);
          }
          students.push(st);
        }

        let teamDept = null;
        let teamDiv = null;
        if (students.length > 0) {
          const normD = (v) => {
            const c = String(v ?? '').trim().toUpperCase();
            if (c === 'CO' || c === 'COMPUTER ENGINEERING') return 'CO';
            if (c === 'IT' || c === 'INFORMATION TECHNOLOGY') return 'IT';
            if (c === 'EJ' || c === 'ELECTRONICS ENGINEERING') return 'EJ';
            if (c === 'COMPUTER SCIENCE') return 'CS';
            return c.replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'TM';
          };
          teamDept = normD(students[0].department);
          teamDiv = (students[0].division ?? '').trim().toUpperCase() || null;
          for (const st of students) {
            if (normD(st.department) !== teamDept) {
              throw conflict('All selected students must belong to the same department.');
            }
            if (((st.division ?? '').trim().toUpperCase() || null) !== teamDiv) {
              throw conflict('All selected students must belong to the same division.');
            }
          }
        }

        const teamRes = await db.query(
          `insert into projexa.teams(session_id, name, state, mentor_id, department, division)
           values($1, $2, 'forming', $3, $4, $5)
           returning id, name, session_id as "sessionId", state, mentor_id as "mentorId", department, division, created_at::text as "createdAt"`,
          [sessionId, name, mentorId, teamDept, teamDiv],
        );
        const team = teamRes.rows[0];

        await db.query(
          `insert into projexa.team_mentor_history(team_id, previous_mentor_id, new_mentor_id, assigned_by, reason)
           values($1, null, $2, $3, 'Admin-assisted team formation')`,
          [team.id, mentorId, actor.id],
        );

        for (const st of students) {
          const invRes = await db.query(
            `insert into projexa.team_invitations(team_id, session_id, inviter_id, student_id, state)
             values($1, $2, $3, $4, 'pending')
             returning id`,
            [team.id, sessionId, actor.id, st.id],
          );
          await notify(db, {
            recipientId: st.id,
            eventType: 'TEAM_INVITATION_SENT',
            title: 'New team invitation',
            message: `${actor.fullName} invited you to join ${team.name} (Mentor: ${mentor.fullName}).`,
            entityType: 'invitation',
            entityId: invRes.rows[0].id,
            href: '/student/team',
            dedupKey: `invite:${invRes.rows[0].id}`,
          });
        }

        await notify(db, {
          recipientId: mentorId,
          eventType: 'TEAM_DRAFT_CREATED',
          title: 'Team assigned for supervision',
          message: `Administrator ${actor.fullName} initiated draft team ${team.name} under your supervision.`,
          entityType: 'team',
          entityId: team.id,
          href: '/mentor/teams',
          dedupKey: `admin-team:${team.id}`,
        });

        await db.query(
          `insert into projexa.workflow_events(team_id, actor_id, kind, summary)
           values($1, $2, 'ADMIN_TEAM_DRAFT_CREATED', $3)`,
          [team.id, actor.id, `${actor.fullName} formed draft team ${team.name} with mentor ${mentor.fullName}.`],
        );

        await recordAuditEvent(db, {
          actorId: actor.id,
          action: 'ADMIN_TEAM_CREATED',
          entityType: 'team',
          entityId: team.id,
          details: { name, sessionId, mentorId, invitedCount: students.length },
        });

        return team;
      });
    },

    async disbandTeamAsAdmin(actor, teamIdRaw, body = {}) {
      requireAdmin(actor);
      const teamId = uuidParam(teamIdRaw, 'Team ID');
      const reason = field(body.reason, 'Disband reason', 3, 500);
      return withTx(async (db) => {
        await assertTeamSessionMutable(db, teamId);
        const tRes = await db.query(`select * from projexa.teams where id = $1 for update`, [teamId]);
        const team = tRes.rows[0];
        if (!team) throw notFound('Team not found.');
        if (team.state === 'disbanded') throw conflict('This team has already been disbanded.');

        const memRes = await db.query(
          `select student_id from projexa.team_memberships where team_id = $1 and ended_at is null`,
          [team.id],
        );
        const affectedIds = memRes.rows.map((r) => r.student_id);

        await db.query(
          `update projexa.team_memberships
           set ended_at = now(), ended_reason = $2, removed_by = $3
           where team_id = $1 and ended_at is null`,
          [team.id, reason, actor.id],
        );
        await db.query(
          `update projexa.team_invitations
           set state = 'cancelled', decided_at = now()
           where team_id = $1 and state in ('pending', 'accepted') and consumed_at is null`,
          [team.id],
        );
        await db.query(
          `update projexa.teams
           set state = 'disbanded',
               disbanded_at = now(),
               disbanded_by = $2,
               disband_reason = $3,
               updated_at = now()
           where id = $1`,
          [team.id, actor.id, reason],
        );
        await db.query(
          `insert into projexa.workflow_events(team_id, actor_id, kind, summary)
           values($1, $2, 'TEAM_DISBANDED', $3)`,
          [
            team.id,
            actor.id,
            `Administrator ${actor.fullName} disbanded team ${team.name}${team.group_number ? ` (${team.group_number})` : ''}: ${reason}`,
          ],
        );
        await recordAuditEvent(db, {
          actorId: actor.id,
          action: 'TEAM_DISBANDED',
          entityType: 'team',
          entityId: team.id,
          reason,
          details: { teamId: team.id, historicalGroupNumber: team.group_number ?? null },
        });
        for (const sid of affectedIds) {
          await notify(db, {
            recipientId: sid,
            eventType: 'TEAM_DISBANDED',
            title: 'Team disbanded',
            message: `${team.name}${team.group_number ? ` (${team.group_number})` : ''} was disbanded by Admin. Reason: ${reason}`,
            entityType: 'team',
            entityId: team.id,
            href: '/student/team',
            dedupKey: `team-disband:${team.id}`,
          });
        }
        return { id: team.id, state: 'disbanded', groupNumber: team.group_number ?? null };
      });
    },

    async assignOrReassignMentor(actor, teamIdRaw, body = {}) {
      requireAdmin(actor);
      const teamId = uuidParam(teamIdRaw, 'Team ID');
      const newMentorId = uuidParam(body.mentorId, 'Replacement mentor');
      const reason = field(body.reason, 'Reassignment reason', 3, 500);

      return withTx(async (db) => {
        await assertTeamSessionMutable(db, teamId);
        const tRes = await db.query(`select * from projexa.teams where id = $1 for update`, [teamId]);
        const team = tRes.rows[0];
        if (!team) throw notFound('Team not found.');
        if (team.state === 'rejected') throw conflict('Cannot assign a mentor to a rejected team.');
        if (team.mentor_id === newMentorId) {
          throw conflict('Selected mentor is already assigned to this team.');
        }

        const mRes = await db.query(
          `select id, full_name as "fullName", role::text as role, status::text as status
           from projexa.profiles where id = $1 for update`,
          [newMentorId],
        );
        const newMentor = mRes.rows[0];
        if (!newMentor || newMentor.role !== 'mentor' || newMentor.status !== 'active') {
          throw conflict('Replacement mentor must be an active mentor account.');
        }

        const prevMentorId = team.mentor_id;
        await db.query(`update projexa.teams set mentor_id = $2, updated_at = now() where id = $1`, [teamId, newMentorId]);

        await db.query(
          `insert into projexa.team_mentor_history(team_id, previous_mentor_id, new_mentor_id, assigned_by, reason)
           values($1, $2, $3, $4, $5)`,
          [teamId, prevMentorId, newMentorId, actor.id, reason],
        );

        await db.query(
          `insert into projexa.workflow_events(team_id, actor_id, kind, summary)
           values($1, $2, 'MENTOR_REASSIGNED', $3)`,
          [teamId, actor.id, `Mentor reassigned to ${newMentor.fullName}. Reason: ${reason}`],
        );

        await recordAuditEvent(db, {
          actorId: actor.id,
          action: prevMentorId ? 'ADMIN_MENTOR_REASSIGNED' : 'ADMIN_MENTOR_ASSIGNED',
          entityType: 'team',
          entityId: teamId,
          reason,
          details: { previousMentorId: prevMentorId, newMentorId, newMentorName: newMentor.fullName },
        });

        const memRes = await db.query(
          `select student_id as "studentId" from projexa.team_memberships where team_id = $1 and ended_at is null`,
          [teamId],
        );
        const recipientIds = [...memRes.rows.map((r) => r.studentId), newMentorId];
        if (prevMentorId) recipientIds.push(prevMentorId);

        await notifyMany(db, recipientIds, (rid) => ({
          eventType: 'MENTOR_REASSIGNED',
          title: 'Team mentor updated',
          message:
            rid === newMentorId
              ? `You have been assigned to supervise ${team.name}.`
              : rid === prevMentorId
                ? `${team.name} has been reassigned to ${newMentor.fullName}.`
                : `Your team's mentor is now ${newMentor.fullName}.`,
          entityType: 'team',
          entityId: teamId,
          href: rid === newMentorId || rid === prevMentorId ? '/mentor/teams' : '/student/team',
          dedupKey: `mentor-reassign:${teamId}:${newMentorId}:${Date.now()}`,
        }));

        return { teamId, previousMentorId: prevMentorId, newMentorId, newMentorName: newMentor.fullName };
      });
    },

    async getTeamMentorHistory(actor, teamIdRaw) {
      requireAdmin(actor);
      const teamId = uuidParam(teamIdRaw, 'Team ID');
      const res = await pool.query(
        `select
           h.id,
           h.team_id as "teamId",
           pm.full_name as "previousMentorName",
           nm.full_name as "newMentorName",
           ab.full_name as "assignedByName",
           h.reason,
           h.created_at::text as "createdAt"
         from projexa.team_mentor_history h
         left join projexa.profiles pm on pm.id = h.previous_mentor_id
         join projexa.profiles nm on nm.id = h.new_mentor_id
         join projexa.profiles ab on ab.id = h.assigned_by
         where h.team_id = $1
         order by h.created_at desc`,
        [teamId],
      );
      return res.rows;
    },

    async getMentorWorkload(actor, query = {}) {
      requireAdmin(actor);
      const sessionId = query.sessionId ? uuidParam(query.sessionId, 'Academic session') : null;
      return computeMentorWorkloadRows({
        search: optionalText(query.search, 'Search', 100),
        department: optionalText(query.department, 'Department', 100),
        sessionId,
        status: optionalText(query.status, 'Status', 20),
        assignmentStatus: optionalText(query.assignmentStatus, 'Assignment status', 20),
        pendingStatus: optionalText(query.pendingStatus, 'Pending status', 20),
      });
    },

    async getAdminDashboard(actor, query = {}) {
      requireAdmin(actor);
      const sessionId = query.sessionId ? uuidParam(query.sessionId, 'Academic session') : null;
      const department = optionalText(query.department, 'Department', 100).toLowerCase();
      const batch = optionalText(query.batch, 'Batch', 30).toUpperCase();

      const [instRes, scopeRes, adminProg] = await Promise.all([
        pool.query(
          `select
             (select count(*)::int from projexa.profiles where role = 'student') as "totalStudents",
             (select count(*)::int from projexa.profiles where role = 'student' and status = 'active') as "activeStudents",
             (select count(*)::int from projexa.profiles where role = 'mentor') as "totalMentors",
             (select count(*)::int from projexa.profiles where role = 'mentor' and status = 'active') as "activeMentors",
             (select count(*)::int from projexa.academic_sessions where state = 'active') as "activeSessions",
             (select count(*)::int from projexa.academic_sessions where state = 'closed') as "archivedSessions",
             (select count(*)::int from projexa.academic_sessions where state = 'draft') as "draftSessions"`,
        ),
        pool.query(
          `select
             (select count(*)::int from projexa.teams t join projexa.academic_sessions s on s.id = t.session_id
              where t.state = 'approved' and ($1::uuid is null or t.session_id = $1::uuid) and ($2 = '' or lower(btrim(s.department)) = $2)) as "activeTeams",
             (select count(*)::int from projexa.teams t join projexa.academic_sessions s on s.id = t.session_id
              where t.state = 'approved' and ($1::uuid is null or t.session_id = $1::uuid) and ($2 = '' or lower(btrim(s.department)) = $2)
                and (select count(*) from projexa.team_memberships tm where tm.team_id = t.id and tm.ended_at is null) < 2) as "incompleteTeams",
             (select count(*)::int from projexa.profiles p join projexa.student_academics sa on sa.profile_id = p.id join projexa.academic_sessions s on s.id = sa.academic_session_id
              where p.role = 'student' and p.status = 'active' and s.state = 'active'
                and ($1::uuid is null or sa.academic_session_id = $1::uuid)
                and ($2 = '' or lower(btrim(sa.department)) = $2)
                and ($3 = '' or upper(btrim(coalesce(sa.batch, ''))) = $3)
                and projexa.student_matches_session(s, sa.department, sa.batch, coalesce(sa.semester, s.semester))
                and not exists (select 1 from projexa.team_memberships tm where tm.student_id = p.id and tm.session_id = sa.academic_session_id and tm.ended_at is null)) as "unassignedEligibleStudents",
             (select count(*)::int from projexa.projects pr join projexa.teams t on t.id = pr.team_id join projexa.academic_sessions s on s.id = t.session_id
              where pr.state = 'approved' and ($1::uuid is null or t.session_id = $1::uuid) and ($2 = '' or lower(btrim(s.department)) = $2)) as "approvedProjects",
             (select count(*)::int from projexa.projects pr join projexa.teams t on t.id = pr.team_id join projexa.academic_sessions s on s.id = t.session_id
              where pr.state = 'awaiting_review' and ($1::uuid is null or t.session_id = $1::uuid) and ($2 = '' or lower(btrim(s.department)) = $2)) as "pendingProjectReviews",
             (select count(*)::int from projexa.official_tasks ot join projexa.projects pr on pr.id = ot.project_id join projexa.teams t on t.id = pr.team_id join projexa.academic_sessions s on s.id = t.session_id
              where ot.state <> 'cancelled' and ($1::uuid is null or t.session_id = $1::uuid) and ($2 = '' or lower(btrim(s.department)) = $2)) as "officialTasksTotal",
             (select count(*)::int from projexa.official_tasks ot join projexa.projects pr on pr.id = ot.project_id join projexa.teams t on t.id = pr.team_id join projexa.academic_sessions s on s.id = t.session_id
              where ot.state = 'completed' and ot.completion_certification is not null and ($1::uuid is null or t.session_id = $1::uuid) and ($2 = '' or lower(btrim(s.department)) = $2)) as "officialTasksCompleted",
             (select count(*)::int from projexa.evidence_items ei join projexa.projects pr on pr.id = ei.project_id join projexa.teams t on t.id = pr.team_id join projexa.academic_sessions s on s.id = t.session_id
              where ei.state = 'verified' and ($1::uuid is null or t.session_id = $1::uuid) and ($2 = '' or lower(btrim(s.department)) = $2)) as "verifiedEvidence",
             (select count(*) filter (where ai.status = 'present')::int from projexa.attendance_inputs ai join projexa.teams t on t.id = ai.team_id join projexa.academic_sessions s on s.id = t.session_id
              where ai.eligible_record = true and ($1::uuid is null or t.session_id = $1::uuid) and ($2 = '' or lower(btrim(s.department)) = $2)) as "attendancePresent",
             (select count(*)::int from projexa.attendance_inputs ai join projexa.teams t on t.id = ai.team_id join projexa.academic_sessions s on s.id = t.session_id
              where ai.eligible_record = true and ($1::uuid is null or t.session_id = $1::uuid) and ($2 = '' or lower(btrim(s.department)) = $2)) as "attendanceTotal",
             (select count(*)::int from projexa.final_submissions fs join projexa.teams t on t.id = fs.team_id join projexa.academic_sessions s on s.id = t.session_id
              where fs.state = 'submitted' and ($1::uuid is null or fs.session_id = $1::uuid) and ($2 = '' or lower(btrim(s.department)) = $2)) as "finalSubmissionsPending",
             (select count(*)::int from projexa.final_submissions fs join projexa.teams t on t.id = fs.team_id join projexa.academic_sessions s on s.id = t.session_id
              where fs.state = 'approved' and ($1::uuid is null or fs.session_id = $1::uuid) and ($2 = '' or lower(btrim(s.department)) = $2)) as "finalSubmissionsApproved"`,
          [sessionId, department, batch],
        ),
        progressService.adminProgressMonitoring(actor, { sessionId, department }),
      ]);

      const dist = { complete: 0, provisional: 0, unavailable: 0 };
      for (const item of adminProg.items ?? []) {
        const st = item.teamProgress?.calculationState ?? 'unavailable';
        if (dist[st] !== undefined) dist[st] += 1;
      }

      const sc = scopeRes.rows[0];
      return {
        scope: { sessionId, department: department || null, batch: batch || null },
        institution: instRes.rows[0],
        academic: {
          ...sc,
          attendancePercent:
            sc.attendanceTotal > 0 ? Math.round((sc.attendancePresent / sc.attendanceTotal) * 10000) / 100 : null,
          progressDistribution: dist,
        },
      };
    },

    async queryAuditLogs(actor, query = {}) {
      requireAdmin(actor);
      const search = optionalText(query.search, 'Search', 100).toLowerCase();
      const actorId = query.actorId ? uuidParam(query.actorId, 'Actor ID') : null;
      const role = optionalText(query.role, 'Role', 20);
      const action = optionalText(query.action, 'Action', 80);
      const entityType = optionalText(query.entityType, 'Entity type', 60);
      const fromDate = optionalText(query.fromDate, 'From date', 20);
      const toDate = optionalText(query.toDate, 'To date', 20);
      const page = Math.max(1, Number(query.page) || 1);
      const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 25));
      const offset = (page - 1) * pageSize;

      const where = `
        where ($1 = '' or strpos(lower(e.action), $1) > 0
          or strpos(lower(coalesce(e.reason, '')), $1) > 0
          or strpos(lower(coalesce(a.full_name, '')), $1) > 0
          or strpos(lower(coalesce(e.metadata->>'entityType', '')), $1) > 0)
          and ($2::uuid is null or e.actor_id = $2::uuid)
          and ($3 = '' or a.role::text = $3)
          and ($4 = '' or e.action = $4)
          and ($5 = '' or coalesce(e.metadata->>'entityType', '') = $5)
          and ($6 = '' or (e.created_at at time zone 'Asia/Kolkata')::date >= $6::date)
          and ($7 = '' or (e.created_at at time zone 'Asia/Kolkata')::date <= $7::date)
      `;
      const params = [search, actorId, role, action, entityType, fromDate, toDate];

      const [rowsRes, countRes, actionsRes, entitiesRes] = await Promise.all([
        pool.query(
          `select
             e.id::text as id,
             e.action,
             e.metadata->>'entityType' as "entityType",
             e.metadata->>'entityId' as "entityId",
             e.reason,
             e.metadata as details,
             e.created_at::text as "createdAt",
             a.id as "actorId",
             a.full_name as "actorName",
             a.role::text as "actorRole",
             t.full_name as "targetName"
           from projexa.audit_events e
           left join projexa.profiles a on a.id = e.actor_id
           left join projexa.profiles t on t.id = e.target_id
           ${where}
           order by e.created_at desc, e.id desc
           limit $8 offset $9`,
          [...params, pageSize, offset],
        ),
        pool.query(
          `select count(*)::int as total
           from projexa.audit_events e
           left join projexa.profiles a on a.id = e.actor_id
           ${where}`,
          params,
        ),
        pool.query(`select distinct action from projexa.audit_events order by action asc`),
        pool.query(`select distinct metadata->>'entityType' as "entityType" from projexa.audit_events where metadata->>'entityType' is not null order by 1 asc`),
      ]);

      return {
        items: rowsRes.rows,
        total: countRes.rows[0]?.total ?? 0,
        page,
        pageSize,
        hasNext: offset + rowsRes.rows.length < (countRes.rows[0]?.total ?? 0),
        facets: {
          actions: actionsRes.rows.map((r) => r.action),
          entityTypes: entitiesRes.rows.map((r) => r.entityType),
        },
      };
    },

    async exportAuditLogs(actor, query = {}, formatRaw = 'pdf') {
      requireAdmin(actor);
      const format = String(formatRaw || 'pdf').trim().toLowerCase();
      if (format !== 'pdf' && format !== 'xlsx') {
        throw invalid('Format must be pdf or xlsx.');
      }
      const data = await this.queryAuditLogs(actor, { ...query, page: 1, pageSize: 500 });
      const generatedAt = new Date().toISOString();
      const payload = {
        title: 'PROJEXA Institutional Audit Log Export',
        subtitle: `Filtered Audit Events (${data.items.length} of ${data.total} matching records)`,
        generatedAt,
        summary: [
          ['Institution', 'PROJEXA'],
          ['Matching Events', data.total, 'number'],
          ['Exported Rows (Max 500)', data.items.length, 'number'],
          ['Generated At (UTC)', generatedAt],
        ],
        tables: [
          {
            title: 'Audit Events',
            columns: [
              { label: 'Timestamp (UTC)', type: 'text', width: 24 },
              { label: 'Actor', type: 'text', width: 22 },
              { label: 'Role', type: 'text', width: 12 },
              { label: 'Action', type: 'text', width: 28 },
              { label: 'Entity', type: 'text', width: 20 },
              { label: 'Reason', type: 'text', width: 32 },
            ],
            rows: data.items.map((r) => [
              r.createdAt,
              r.actorName || 'System',
              r.actorRole || 'N/A',
              r.action,
              r.entityType || 'N/A',
              r.reason || '',
            ]),
          },
        ],
      };
      const buffer = format === 'xlsx' ? await renderXlsx(payload) : await renderPdf(payload);
      await recordAuditEvent(pool, {
        actorId: actor.id,
        action: 'ADMIN_AUDIT_EXPORTED',
        entityType: 'audit',
        details: { format, exportedCount: data.items.length },
      });
      return {
        buffer,
        mimeType: REPORT_MEDIA[format],
        filename: safeFilename('projexa-audit-logs', format),
      };
    },
  };
}
