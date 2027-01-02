import { requireMentor, requireStudent } from '../accounts/authorization.js';
import { ApiError, field, uuidParam } from '../accounts/validation.js';
import { recordAuditEvent } from '../audit/auditHelper.js';
import { notify, notifyMany } from '../notifications/notificationService.js';
import { assertTeamSessionMutable } from '../admin/adminSessionGuard.js';
import { safeRecordTeamSnapshot } from '../progress/progressService.js';
import { createMentorMonitoringService } from './mentorMonitoringService.js';

export const RESPONSIBILITY_TAGS = [
  'Frontend Development',
  'Backend Development',
  'Full-stack Development',
  'UI/UX Design',
  'Database Management',
  'Testing and QA',
  'Documentation',
  'Research and Planning',
  'Deployment and DevOps',
];

const invalid = (msg) => new ApiError(400, 'VALIDATION_ERROR', msg);
const conflict = (msg) => new ApiError(409, 'CONFLICT', msg);
const notFound = (msg) => new ApiError(404, 'NOT_FOUND', msg);
const forbidden = (msg) => new ApiError(403, 'FORBIDDEN', msg);

const WILLINGNESS_OPTIONS = ['yes', 'no', 'maybe'];

function normalizeResponsibilities(input, label = 'Responsibilities') {
  if (input === undefined) return [];
  if (!Array.isArray(input)) throw invalid(`${label} must be provided as a list.`);
  if (input.length > 12) throw invalid(`Select at most 12 ${label.toLowerCase()}.`);
  const seen = new Set();
  const out = [];
  for (const raw of input) {
    if (typeof raw !== 'string') throw invalid('Each responsibility must be text.');
    const clean = raw.trim();
    if (!clean) continue;
    const match = RESPONSIBILITY_TAGS.find((tag) => tag.toLowerCase() === clean.toLowerCase());
    if (!match) {
      throw invalid(`Unsupported responsibility "${clean}". Choose from approved project responsibilities.`);
    }
    if (!seen.has(match)) {
      seen.add(match);
      out.push(match);
    }
  }
  return out;
}

async function lockSession(db, sessionId) {
  const res = await db.query(
    `select id, code, label, department, eligible_batches, state::text as state, starts_on, ends_on
     from projexa.academic_sessions
     where id = $1
     for update`,
    [sessionId],
  );
  const session = res.rows[0];
  if (!session) throw notFound('Academic session not found.');
  if (session.state !== 'active') {
    throw conflict('This academic session is not active.');
  }
  return session;
}

export function normalizeDeptCode(raw) {
  const clean = String(raw ?? '').trim().toUpperCase();
  if (clean === 'CO' || clean === 'COMPUTER ENGINEERING') return 'CO';
  if (clean === 'IT' || clean === 'INFORMATION TECHNOLOGY') return 'IT';
  if (clean === 'EJ' || clean === 'ELECTRONICS ENGINEERING') return 'EJ';
  if (clean === 'COMPUTER SCIENCE') return 'CS';
  const alpha = clean.replace(/[^A-Z0-9]/g, '').slice(0, 6);
  return alpha || 'TM';
}

export function normalizeDivisionCode(raw) {
  const clean = String(raw ?? '').trim().toUpperCase();
  return clean || null;
}

async function verifyStudentEligible(db, session, studentId) {
  const res = await db.query(
    `select p.id, p.full_name as "fullName", sa.department, sa.division
     from projexa.profiles p
     join projexa.student_academics sa on sa.profile_id = p.id
     join projexa.academic_sessions s on s.id = sa.academic_session_id
     where p.id = $1
       and p.role = 'student'
       and p.status = 'active'
       and s.id = $2
       and projexa.student_matches_session(s, sa.department, sa.batch, sa.semester)
     for share of p, sa`,
    [studentId, session.id],
  );
  if (!res.rows[0]) {
    throw conflict('This student is not active or does not match the session department/batch/semester.');
  }
  return res.rows[0];
}

async function verifyStudentAvailable(db, sessionId, studentId, excludeTeamId = null) {
  const memberRes = await db.query(
    `select 1 from projexa.team_memberships
     where session_id = $1 and student_id = $2 and ended_at is null`,
    [sessionId, studentId],
  );
  if (memberRes.rows.length > 0) {
    throw conflict('Student already belongs to an active team in this academic session.');
  }
  const acceptedRes = await db.query(
    `select team_id from projexa.team_invitations
     where session_id = $1 and student_id = $2 and state = 'accepted' and consumed_at is null`,
    [sessionId, studentId],
  );
  if (acceptedRes.rows.some((r) => r.team_id !== excludeTeamId)) {
    throw conflict('Student has already accepted an invitation to another team in this session.');
  }
}

async function nextAvailableSlot(db, teamId) {
  const res = await db.query(
    `select slot from projexa.team_memberships where team_id = $1 and ended_at is null for update`,
    [teamId],
  );
  const used = new Set(res.rows.map((r) => Number(r.slot)));
  for (const candidate of [1, 2, 3, 4]) {
    if (!used.has(candidate)) return candidate;
  }
  throw conflict('This team has already reached its maximum capacity of 4 active members.');
}

async function nextGroupNumber(db, sessionId, deptCode, divisionCode) {
  const normDept = normalizeDeptCode(deptCode);
  const normDiv = normalizeDivisionCode(divisionCode);
  const prefix = normDiv ? `${normDept}${normDiv}` : normDept;
  const res = await db.query(
    `select group_number
     from projexa.teams
     where session_id = $1
       and state <> 'disbanded'
       and group_number is not null`,
    [sessionId],
  );
  const usedNumbers = new Set();
  const usedCodes = new Set();
  const rx = new RegExp(`^${prefix}(\\d+)$`);
  for (const row of res.rows) {
    usedCodes.add(row.group_number);
    const m = rx.exec(row.group_number);
    if (m) usedNumbers.add(Number(m[1]));
  }
  let seq = 1;
  while (seq < 10000) {
    const candidate = `${prefix}${seq}`;
    if (!usedNumbers.has(seq) && !usedCodes.has(candidate)) {
      return candidate;
    }
    seq += 1;
  }
  throw conflict('Unable to allocate a unique team code.');
}

function assertConsistentCohort(students) {
  if (!students.length) return { department: null, division: null };
  const firstDept = normalizeDeptCode(students[0].department);
  const firstDiv = normalizeDivisionCode(students[0].division);
  for (const st of students) {
    if (normalizeDeptCode(st.department) !== firstDept) {
      throw conflict('All selected students must belong to the same department.');
    }
    if (normalizeDivisionCode(st.division) !== firstDiv) {
      throw conflict('All selected students must belong to the same division.');
    }
  }
  return { department: firstDept, division: firstDiv };
}

async function buildMentorTeamView(db, teamRow) {
  const [invRes, memRes, histRes, reqRes] = await Promise.all([
    db.query(
      `select
         i.id,
         i.team_id as "teamId",
         $2::text as "teamName",
         i.session_id as "sessionId",
         $3::text as "sessionLabel",
         i.inviter_id as "mentorId",
         $4::text as "mentorName",
         i.student_id as "studentId",
         p.full_name as "studentName",
         p.email as "studentEmail",
         sa.enrollment,
         sa.roll_number as "rollNumber",
         coalesce(sp.technical_skills, '{}'::text[]) as "technicalSkills",
         coalesce(sp.programming_languages, '{}'::text[]) as "programmingLanguages",
         case when i.state = 'pending' and i.expires_at <= now() then 'expired' else i.state end as state,
         i.leadership_willingness as "leadershipWillingness",
         coalesce(i.preferred_responsibilities, '{}'::text[]) as "preferredResponsibilities",
         coalesce(i.assigned_responsibilities, '[]'::jsonb) as "assignedResponsibilities",
         i.created_at::text as "createdAt",
         i.decided_at::text as "decidedAt",
         i.consumed_at::text as "consumedAt",
         i.expires_at::text as "expiresAt",
         i.last_reminded_at::text as "lastRemindedAt"
       from projexa.team_invitations i
       join projexa.profiles p on p.id = i.student_id
       left join projexa.student_academics sa on sa.profile_id = p.id
       left join projexa.student_profiles sp on sp.student_id = p.id
       where i.team_id = $1
       order by i.created_at desc, p.full_name asc`,
      [teamRow.id, teamRow.name, teamRow.sessionLabel, teamRow.mentorName],
    ),
    db.query(
      `select
         tm.id as "membershipId",
         tm.student_id as "studentId",
         p.full_name as "fullName",
         p.email,
         sa.enrollment,
         sa.roll_number as "rollNumber",
         coalesce(sp.technical_skills, '{}'::text[]) as "technicalSkills",
         coalesce(sp.programming_languages, '{}'::text[]) as "programmingLanguages",
         tm.responsibilities as "assignedResponsibilities"
       from projexa.team_memberships tm
       join projexa.profiles p on p.id = tm.student_id
       left join projexa.student_academics sa on sa.profile_id = p.id
       left join projexa.student_profiles sp on sp.student_id = p.id
       where tm.team_id = $1 and tm.ended_at is null
       order by tm.slot asc`,
      [teamRow.id],
    ),
    db.query(
      `select
         tm.id,
         tm.student_id as "studentId",
         p.full_name as "fullName",
         sa.enrollment,
         sa.roll_number as "rollNumber",
         tm.joined_at::text as "joinedAt",
         tm.ended_at::text as "endedAt",
         tm.ended_reason as "endedReason",
         rb.full_name as "removedByName",
         tm.responsibilities
       from projexa.team_memberships tm
       join projexa.profiles p on p.id = tm.student_id
       left join projexa.student_academics sa on sa.profile_id = p.id
       left join projexa.profiles rb on rb.id = tm.removed_by
       where tm.team_id = $1 and tm.ended_at is not null
       order by tm.ended_at desc`,
      [teamRow.id],
    ),
    db.query(
      `select
         tr.id,
         tr.team_id as "teamId",
         tr.student_id as "studentId",
         p.full_name as "studentName",
         p.email as "studentEmail",
         tr.request_type as "requestType",
         tr.status,
         tr.current_responsibilities as "currentResponsibilities",
         tr.requested_responsibilities as "requestedResponsibilities",
         tr.reason,
         tr.decision_reason as "decisionReason",
         d.full_name as "decidedByName",
         tr.created_at::text as "createdAt",
         tr.decided_at::text as "decidedAt"
       from projexa.team_requests tr
       join projexa.profiles p on p.id = tr.student_id
       left join projexa.profiles d on d.id = tr.decided_by
       where tr.team_id = $1
       order by case when tr.status = 'pending' then 0 else 1 end, tr.created_at desc`,
      [teamRow.id],
    ),
  ]);

  const invitations = invRes.rows;
  const activeAcceptedInvites = invitations.filter((i) => i.state === 'accepted' && !i.consumedAt);
  const allAcceptedInvites = invitations.filter((i) => i.state === 'accepted');

  // If finalized ('approved'), members come from active team_memberships; if forming, preview unconsumed accepted invitations
  const members =
    teamRow.state === 'approved'
      ? memRes.rows.map((m) => {
          const inv = allAcceptedInvites.find((i) => i.studentId === m.studentId);
          return {
            membershipId: m.membershipId,
            studentId: m.studentId,
            fullName: m.fullName,
            email: m.email,
            enrollment: m.enrollment,
            rollNumber: m.rollNumber,
            technicalSkills: m.technicalSkills,
            programmingLanguages: m.programmingLanguages,
            isLeader: teamRow.leaderId === m.studentId,
            leadershipWillingness: inv?.leadershipWillingness ?? null,
            preferredResponsibilities: inv?.preferredResponsibilities ?? [],
            assignedResponsibilities: Array.isArray(m.assignedResponsibilities) ? m.assignedResponsibilities : [],
          };
        })
      : activeAcceptedInvites.map((inv) => ({
          membershipId: null,
          studentId: inv.studentId,
          fullName: inv.studentName,
          email: inv.studentEmail,
          enrollment: inv.enrollment,
          rollNumber: inv.rollNumber,
          technicalSkills: inv.technicalSkills,
          programmingLanguages: inv.programmingLanguages,
          isLeader: teamRow.leaderId === inv.studentId,
          leadershipWillingness: inv.leadershipWillingness,
          preferredResponsibilities: inv.preferredResponsibilities,
          assignedResponsibilities: Array.isArray(inv.assignedResponsibilities) ? inv.assignedResponsibilities : [],
        }));

  const acceptedCount = members.length;
  const availableSlots = Math.max(0, 4 - acceptedCount);
  const isIncomplete = teamRow.state === 'approved' && acceptedCount < 2;
  const hasLeader = Boolean(teamRow.leaderId && members.some((m) => m.studentId === teamRow.leaderId));
  const blockers = [];
  if (teamRow.state !== 'forming') blockers.push('Team is already finalized.');
  if (acceptedCount < 2) blockers.push(`Need at least 2 accepted students (currently ${acceptedCount}).`);
  if (acceptedCount > 4) blockers.push('Maximum 4 accepted students allowed.');
  if (!hasLeader) blockers.push('Appoint exactly one accepted student as Team Leader.');

  return {
    id: teamRow.id,
    name: teamRow.name,
    sessionId: teamRow.sessionId,
    sessionLabel: teamRow.sessionLabel,
    department: teamRow.department,
    mentorName: teamRow.mentorName,
    state: teamRow.state,
    groupNumber: teamRow.groupNumber,
    leaderId: teamRow.leaderId,
    createdAt: teamRow.createdAt,
    finalizedAt: teamRow.finalizedAt,
    invitations,
    members,
    membershipHistory: histRes.rows.map((h) => ({
      ...h,
      wasLeader: false,
      responsibilities: Array.isArray(h.responsibilities) ? h.responsibilities : [],
    })),
    requests: reqRes.rows.map((r) => ({
      ...r,
      currentResponsibilities: Array.isArray(r.currentResponsibilities) ? r.currentResponsibilities : [],
      requestedResponsibilities: Array.isArray(r.requestedResponsibilities) ? r.requestedResponsibilities : [],
    })),
    readiness: {
      acceptedCount,
      minSize: 2,
      maxSize: 4,
      availableSlots,
      isIncomplete,
      hasLeader,
      canFinalize: blockers.length === 0,
      blockers,
    },
  };
}

export function createTeamService(pool) {
  async function withTx(fn) {
    const client = await pool.connect();
    try {
      await client.query('begin');
      const result = await fn(client);
      await client.query('commit');
      return result;
    } catch (err) {
      await client.query('rollback');
      throw err;
    } finally {
      client.release();
    }
  }

  return {
    async listMentorTeams(actor) {
      requireMentor(actor, 'Mentor access is required.');
      const res = await pool.query(
        `select
           t.id,
           t.name,
           t.session_id as "sessionId",
           s.label as "sessionLabel",
           coalesce(t.department, s.department) as department,
           t.division,
           t.state,
           t.group_number as "groupNumber",
           t.leader_id as "leaderId",
           m.full_name as "mentorName",
           t.created_at::text as "createdAt",
           t.finalized_at::text as "finalizedAt"
         from projexa.teams t
         join projexa.academic_sessions s on s.id = t.session_id
         join projexa.profiles m on m.id = t.mentor_id
         where t.mentor_id = $1
         order by (t.state = 'forming') desc, t.updated_at desc`,
        [actor.id],
      );
      const monitoring = createMentorMonitoringService(pool);
      const [views, summariesMap] = await Promise.all([
        Promise.all(res.rows.map((row) => buildMentorTeamView(pool, row))),
        monitoring.loadTeamSummariesMap(actor.id, res.rows.map((r) => r.id)),
      ]);
      return views.map((v) => ({
        ...v,
        monitoring: summariesMap.get(v.id) ?? null,
      }));
    },

    async createDraftTeam(actor, body = {}) {
      requireMentor(actor, 'Only mentors can create draft teams.');
      const sessionId = uuidParam(body?.sessionId, 'Academic session');
      const name = field(body?.name || 'Draft Project Team', 'Team name', 2, 80);
      const rawIds = Array.isArray(body?.studentIds) ? body.studentIds : [];
      if (rawIds.length > 4) throw invalid('Select at most 4 students for initial invitations.');
      const studentIds = [...new Set(rawIds.map((id) => uuidParam(id, 'Student ID')))];

      return withTx(async (db) => {
        const session = await lockSession(db, sessionId);
        const students = [];
        for (const sid of studentIds) {
          students.push(await verifyStudentEligible(db, session, sid));
          await verifyStudentAvailable(db, session.id, sid);
        }
        const cohort = assertConsistentCohort(students);
        const teamDept = cohort.department ?? normalizeDeptCode(session.department);
        const teamDiv = cohort.division;

        const teamRes = await db.query(
          `insert into projexa.teams(session_id, name, state, mentor_id, department, division)
           values($1, $2, 'forming', $3, $4, $5)
           returning id, name, session_id as "sessionId", state, group_number as "groupNumber", department, division, leader_id as "leaderId", created_at::text as "createdAt", finalized_at::text as "finalizedAt"`,
          [session.id, name, actor.id, teamDept, teamDiv],
        );
        const team = teamRes.rows[0];

        for (const st of students) {
          const invRes = await db.query(
            `insert into projexa.team_invitations(team_id, session_id, inviter_id, student_id, state)
             values($1, $2, $3, $4, 'pending')
             returning id`,
            [team.id, session.id, actor.id, st.id],
          );
          await notify(db, {
            recipientId: st.id,
            eventType: 'TEAM_INVITATION_SENT',
            title: 'New team invitation',
            message: `${actor.fullName} invited you to join ${team.name}.`,
            entityType: 'invitation',
            entityId: invRes.rows[0].id,
            href: '/student/project',
            dedupKey: `invite:${invRes.rows[0].id}`,
          });
        }

        await db.query(
          `insert into projexa.workflow_events(team_id, actor_id, kind, summary)
           values($1, $2, 'TEAM_DRAFT_CREATED', $3)`,
          [team.id, actor.id, `${actor.fullName} created draft team ${team.name}.`],
        );

        return buildMentorTeamView(db, {
          ...team,
          sessionLabel: session.label,
          department: session.department,
          mentorName: actor.fullName,
        });
      });
    },

    async inviteStudent(actor, teamId, studentId) {
      requireMentor(actor, 'Only mentors can send team invitations.');
      const tId = uuidParam(teamId, 'Team ID');
      const sId = uuidParam(studentId, 'Student ID');

      return withTx(async (db) => {
        const tRes = await db.query(`select * from projexa.teams where id = $1 for update`, [tId]);
        const team = tRes.rows[0];
        if (team) await assertTeamSessionMutable(db, team.id);
        if (!team) throw notFound('Team not found.');
        if (team.mentor_id !== actor.id) throw forbidden('You do not supervise this team.');
        if (!['forming', 'approved'].includes(team.state)) {
          throw conflict('Invitations cannot be sent for a rejected team.');
        }

        const session = await lockSession(db, team.session_id);
        const student = await verifyStudentEligible(db, session, sId);
        await verifyStudentAvailable(db, session.id, sId, team.id);

        const existingRosterRes = await db.query(
          `select sa.department, sa.division
           from projexa.student_academics sa
           where sa.profile_id in (
             select student_id from projexa.team_memberships where team_id = $1 and ended_at is null
             union
             select student_id from projexa.team_invitations where team_id = $1 and state in ('pending', 'accepted') and consumed_at is null
           )`,
          [team.id],
        );
        if (existingRosterRes.rows.length > 0) {
          assertConsistentCohort([...existingRosterRes.rows, student]);
        } else if (team.division) {
          assertConsistentCohort([{ department: team.department, division: team.division }, student]);
        }

        if (team.state === 'approved') {
          const memCountRes = await db.query(
            `select count(*)::int as n from projexa.team_memberships where team_id = $1 and ended_at is null`,
            [team.id],
          );
          if ((memCountRes.rows[0]?.n ?? 0) >= 4) {
            throw conflict('Team is already at maximum capacity of 4 active members.');
          }
          const alreadyMember = await db.query(
            `select 1 from projexa.team_memberships where team_id = $1 and student_id = $2 and ended_at is null`,
            [team.id, sId],
          );
          if (alreadyMember.rows.length > 0) {
            throw conflict('Student is already an active member of this team.');
          }
        } else {
          const activeCountRes = await db.query(
            `select count(*)::int as n from projexa.team_invitations where team_id = $1 and state = 'accepted' and consumed_at is null`,
            [team.id],
          );
          if ((activeCountRes.rows[0]?.n ?? 0) >= 4) {
            throw conflict('Team already has 4 accepted students.');
          }
        }

        const existingInvite = await db.query(
          `select id, state from projexa.team_invitations
           where team_id = $1 and student_id = $2 and (state = 'pending' or (state = 'accepted' and consumed_at is null))`,
          [team.id, sId],
        );
        if (existingInvite.rows.length > 0) {
          throw conflict('This student already has an active invitation for this team.');
        }

        const invInsert = await db.query(
          `insert into projexa.team_invitations(team_id, session_id, inviter_id, student_id, state)
           values($1, $2, $3, $4, 'pending')
           returning id`,
          [team.id, session.id, actor.id, student.id],
        );

        await db.query(
          `insert into projexa.workflow_events(team_id, actor_id, kind, summary)
           values($1, $2, 'INVITATION_SENT', $3)`,
          [team.id, actor.id, `${actor.fullName} invited ${student.fullName} to ${team.name}.`],
        );

        await notify(db, {
          recipientId: student.id,
          eventType: 'TEAM_INVITATION_SENT',
          title: 'New team invitation',
          message: `${actor.fullName} invited you to join ${team.name}.`,
          entityType: 'invitation',
          entityId: invInsert.rows[0].id,
          href: '/student/project',
          dedupKey: `invite:${invInsert.rows[0].id}`,
        });

        return { invited: true, studentId: student.id };
      });
    },

    async manageInvitation(actor, teamId, studentId, body = {}) {
      requireMentor(actor, 'Mentor access is required.');
      const tId = uuidParam(teamId, 'Team ID');
      const sId = uuidParam(studentId, 'Student ID');
      const operation = body?.operation;
      if (!['cancel', 'resend', 'remind'].includes(operation)) {
        throw invalid('Choose cancel, resend, or remind.');
      }

      return withTx(async (db) => {
        const tRes = await db.query(`select * from projexa.teams where id = $1 for update`, [tId]);
        const team = tRes.rows[0];
        if (team) await assertTeamSessionMutable(db, team.id);
        if (!team) throw notFound('Team not found.');
        if (team.mentor_id !== actor.id) throw forbidden('You do not supervise this team.');
        if (!['forming', 'approved'].includes(team.state)) {
          throw conflict('Invitations cannot be managed on a rejected team.');
        }

        const session = await lockSession(db, team.session_id);
        const invRes = await db.query(
          `select * from projexa.team_invitations
           where team_id = $1 and student_id = $2
           order by created_at desc limit 1`,
          [team.id, sId],
        );
        const current = invRes.rows[0];
        if (!current) throw notFound('Invitation not found.');

        if (operation === 'remind') {
          if (current.state !== 'pending' || new Date(current.expires_at).getTime() <= Date.now()) {
            throw conflict('Only active pending invitations can be reminded.');
          }
          if (current.last_reminded_at) {
            const elapsedMs = Date.now() - new Date(current.last_reminded_at).getTime();
            if (elapsedMs < 5 * 60 * 1000) {
              throw conflict('A reminder was sent recently. Please wait 5 minutes before reminding again.');
            }
          }
          await db.query(`update projexa.team_invitations set last_reminded_at = now() where id = $1`, [current.id]);
          await recordAuditEvent(db, {
            actorId: actor.id,
            actorRole: actor.role,
            targetId: sId,
            teamId: team.id,
            action: 'INVITATION_REMINDED',
            metadata: { invitationId: current.id },
          });
          await notify(db, {
            recipientId: sId,
            eventType: 'TEAM_INVITATION_REMINDER',
            title: 'Team invitation reminder',
            message: `${actor.fullName} sent a reminder for your pending invitation to ${team.name}.`,
            entityType: 'invitation',
            entityId: current.id,
            href: '/student/team',
          });
          return { state: 'pending', reminded: true };
        }

        if (operation === 'cancel') {
          if (current.consumed_at) {
            throw conflict('Active members must be removed using Remove Member rather than cancelling an invitation.');
          }
          if (!['pending', 'accepted'].includes(current.state)) {
            throw conflict('This invitation is already closed.');
          }
          await db.query(
            `update projexa.team_invitations set state = 'cancelled', decided_at = now() where id = $1`,
            [current.id],
          );
          if (team.leader_id === sId) {
            await db.query(`update projexa.teams set leader_id = null, updated_at = now() where id = $1`, [team.id]);
          }
          await recordAuditEvent(db, {
            actorId: actor.id,
            actorRole: actor.role,
            targetId: sId,
            teamId: team.id,
            action: 'INVITATION_CANCELLED',
            metadata: { invitationId: current.id },
          });
          await notify(db, {
            recipientId: sId,
            eventType: 'TEAM_INVITATION_CANCELLED',
            title: 'Team invitation cancelled',
            message: `Your invitation to join ${team.name} was cancelled by ${actor.fullName}.`,
            entityType: 'invitation',
            entityId: current.id,
            href: '/student/team',
            dedupKey: `invite-cancel:${current.id}`,
          });
          return { state: 'cancelled' };
        }

        // resend
        if (!['declined', 'cancelled', 'expired'].includes(current.state)) {
          throw conflict('Only declined, cancelled, or expired invitations can be resent.');
        }
        const student = await verifyStudentEligible(db, session, sId);
        await verifyStudentAvailable(db, session.id, sId, team.id);
        const resendInsert = await db.query(
          `insert into projexa.team_invitations(team_id, session_id, inviter_id, student_id, state)
           values($1, $2, $3, $4, 'pending')
           returning id`,
          [team.id, session.id, actor.id, student.id],
        );
        await recordAuditEvent(db, {
          actorId: actor.id,
          actorRole: actor.role,
          targetId: student.id,
          teamId: team.id,
          action: 'INVITATION_RESENT',
          metadata: { invitationId: resendInsert.rows[0].id },
        });
        await notify(db, {
          recipientId: student.id,
          eventType: 'TEAM_INVITATION_SENT',
          title: 'New team invitation',
          message: `${actor.fullName} invited you to join ${team.name}.`,
          entityType: 'invitation',
          entityId: resendInsert.rows[0].id,
          href: '/student/team',
          dedupKey: `invite:${resendInsert.rows[0].id}`,
        });
        return { state: 'pending' };
      });
    },

    async respondToInvitation(actor, invitationId, body = {}) {
      requireStudent(actor, 'Only the invited student can respond to an invitation.');
      const invId = uuidParam(invitationId, 'Invitation ID');
      const decision = body?.decision;
      if (!['accepted', 'declined'].includes(decision)) {
        throw invalid('Choose accepted or declined.');
      }

      let willingness = null;
      let preferredResponsibilities = [];
      if (decision === 'accepted') {
        if (!WILLINGNESS_OPTIONS.includes(body?.leadershipWillingness)) {
          throw invalid('Select leadership willingness: yes, no, or maybe.');
        }
        willingness = body.leadershipWillingness;
        preferredResponsibilities = normalizeResponsibilities(body?.preferredResponsibilities, 'Preferred responsibilities');
      }

      const result = await withTx(async (db) => {
        const invRes = await db.query(
          `select * from projexa.team_invitations where id = $1 for update`,
          [invId],
        );
        const inv = invRes.rows[0];
        if (!inv) throw notFound('Invitation not found.');
        if (inv.student_id !== actor.id) {
          throw forbidden('You cannot respond to an invitation addressed to another student.');
        }
        if (inv.state !== 'pending' || new Date(inv.expires_at).getTime() <= Date.now()) {
          throw conflict('This invitation is no longer open.');
        }

        const session = await lockSession(db, inv.session_id);
        const teamRes = await db.query(`select * from projexa.teams where id = $1 for update`, [inv.team_id]);
        const team = teamRes.rows[0];
        if (!team || !['forming', 'approved'].includes(team.state)) {
          throw conflict('This team is no longer accepting invitation responses.');
        }

        if (decision === 'accepted') {
          await verifyStudentEligible(db, session, actor.id);
          await verifyStudentAvailable(db, session.id, actor.id, team.id);

          if (team.state === 'forming') {
            const acceptedCountRes = await db.query(
              `select count(*)::int as n from projexa.team_invitations
               where team_id = $1 and state = 'accepted' and consumed_at is null`,
              [team.id],
            );
            if ((acceptedCountRes.rows[0]?.n ?? 0) >= 4) {
              throw conflict('This team has already reached its maximum capacity of 4 accepted students.');
            }
            await db.query(
              `update projexa.team_invitations
               set state = 'accepted',
                   leadership_willingness = $2,
                   preferred_responsibilities = $3,
                   decided_at = now()
               where id = $1`,
              [inv.id, willingness, preferredResponsibilities],
            );
          } else {
            // Joining an already finalized ('approved') team transactionally
            const prevMembersRes = await db.query(
              `select student_id from projexa.team_memberships where team_id = $1 and ended_at is null for update`,
              [team.id],
            );
            const prevMembers = prevMembersRes.rows.map((r) => r.student_id);
            const slot = await nextAvailableSlot(db, team.id);

            await db.query(
              `insert into projexa.team_memberships(team_id, session_id, student_id, slot, responsibilities)
               values($1, $2, $3, $4, '[]'::jsonb)`,
              [team.id, session.id, actor.id, slot],
            );
            await db.query(
              `update projexa.team_invitations
               set state = 'accepted',
                   leadership_willingness = $2,
                   preferred_responsibilities = $3,
                   decided_at = now(),
                   consumed_at = now()
               where id = $1`,
              [inv.id, willingness, preferredResponsibilities],
            );

            await notifyMany(
              db,
              prevMembers.map((mid) => ({
                recipientId: mid,
                eventType: 'TEAM_MEMBER_ADDED',
                title: 'New team member joined',
                message: `${actor.fullName} joined ${team.name}.`,
                entityType: 'team',
                entityId: team.id,
                href: '/student/project',
                dedupKey: `member-joined:${inv.id}:${mid}`,
              })),
            );

            if (prevMembers.length === 1) {
              await notifyMany(
                db,
                [...prevMembers, actor.id].map((mid) => ({
                  recipientId: mid,
                  eventType: 'TEAM_RESTORED',
                  title: 'Team membership restored',
                  message: `${team.name} now meets the minimum 2-member requirement.`,
                  entityType: 'team',
                  entityId: team.id,
                  href: '/student/project',
                  dedupKey: `team-restored:${inv.id}:${mid}`,
                })),
              );
            }
          }
        } else {
          await db.query(
            `update projexa.team_invitations
             set state = 'declined',
                 decided_at = now()
             where id = $1`,
            [inv.id],
          );
        }

        await db.query(
          `insert into projexa.workflow_events(team_id, actor_id, kind, summary)
           values($1, $2, $3, $4)`,
          [
            team.id,
            actor.id,
            decision === 'accepted' ? 'INVITATION_ACCEPTED' : 'INVITATION_DECLINED',
            `${actor.fullName} ${decision} the invitation to ${team.name}.`,
          ],
        );

        await notify(db, {
          recipientId: team.mentor_id,
          eventType: decision === 'accepted' ? 'TEAM_INVITATION_ACCEPTED' : 'TEAM_INVITATION_DECLINED',
          title: decision === 'accepted' ? 'Team invitation accepted' : 'Team invitation declined',
          message:
            decision === 'accepted'
              ? `${actor.fullName} accepted ${team.name} (Leadership willingness: ${willingness}).`
              : `${actor.fullName} declined the invitation to ${team.name}.`,
          entityType: 'team',
          entityId: team.id,
          href: '/mentor/teams',
          dedupKey: `invite-response:${inv.id}`,
        });

        return {
          id: inv.id,
          state: decision,
          leadershipWillingness: willingness,
          preferredResponsibilities,
        };
      });
      if (decision === 'accepted' && result?.id) {
        const tRow = await pool.query(`select team_id from projexa.team_invitations where id = $1`, [invId]);
        await safeRecordTeamSnapshot(pool, tRow.rows[0]?.team_id, 'team_invitation_accepted');
      }
      return result;
    },

    async appointLeader(actor, teamId, body = {}) {
      requireMentor(actor, 'Only mentors can appoint a team leader.');
      const tId = uuidParam(teamId, 'Team ID');
      const studentId = uuidParam(body?.studentId, 'Student ID');

      return withTx(async (db) => {
        const tRes = await db.query(`select * from projexa.teams where id = $1 for update`, [tId]);
        const team = tRes.rows[0];
        if (team) await assertTeamSessionMutable(db, team.id);
        if (!team) throw notFound('Team not found.');
        if (team.mentor_id !== actor.id) throw forbidden('You do not supervise this team.');

        if (team.state === 'forming') {
          const acceptedRes = await db.query(
            `select 1 from projexa.team_invitations where team_id = $1 and student_id = $2 and state = 'accepted'`,
            [team.id, studentId],
          );
          if (acceptedRes.rows.length === 0) {
            throw conflict('Only an accepted student in this team can be appointed Team Leader.');
          }
        } else if (team.state === 'approved') {
          const memRes = await db.query(
            `select 1 from projexa.team_memberships where team_id = $1 and student_id = $2 and ended_at is null`,
            [team.id, studentId],
          );
          if (memRes.rows.length === 0) {
            throw conflict('Only an active member of this team can be appointed Team Leader.');
          }
        } else {
          throw conflict('Cannot appoint leader on a rejected team.');
        }

        const previousLeaderId = team.leader_id ?? null;
        await db.query(`update projexa.teams set leader_id = $2, updated_at = now() where id = $1`, [
          team.id,
          studentId,
        ]);
        await db.query(
          `insert into projexa.workflow_events(team_id, actor_id, kind, summary)
           values($1, $2, 'LEADER_APPOINTED', $3)`,
          [team.id, actor.id, `Mentor updated team leader for ${team.name}.`],
        );
        await recordAuditEvent(db, {
          actorId: actor.id,
          actorRole: actor.role,
          targetId: studentId,
          teamId: team.id,
          action: 'TEAM_LEADER_APPOINTED',
          metadata: { previousLeaderId, newLeaderId: studentId },
        });
        await notify(db, {
          recipientId: studentId,
          eventType: 'TEAM_LEADER_APPOINTED',
          title: 'Appointed Team Leader',
          message: `${actor.fullName} appointed you as Team Leader for ${team.name}.`,
          entityType: 'team',
          entityId: team.id,
          href: '/student/project',
        });
        if (previousLeaderId && previousLeaderId !== studentId) {
          await notify(db, {
            recipientId: previousLeaderId,
            eventType: 'TEAM_LEADER_REASSIGNED',
            title: 'Team leadership updated',
            message: `${actor.fullName} reassigned Team Leader duties in ${team.name}. You remain an active team member.`,
            entityType: 'team',
            entityId: team.id,
            href: '/student/project',
          });
        }
        return { teamId: team.id, leaderId: studentId };
      });
    },

    async assignResponsibilities(actor, teamId, studentId, body = {}) {
      requireMentor(actor, 'Only mentors can assign team responsibilities.');
      const tId = uuidParam(teamId, 'Team ID');
      const sId = uuidParam(studentId, 'Student ID');
      const responsibilities = normalizeResponsibilities(body?.responsibilities, 'Responsibilities');

      return withTx(async (db) => {
        const tRes = await db.query(`select * from projexa.teams where id = $1 for update`, [tId]);
        const team = tRes.rows[0];
        if (team) await assertTeamSessionMutable(db, team.id);
        if (!team) throw notFound('Team not found.');
        if (team.mentor_id !== actor.id) throw forbidden('You do not supervise this team.');

        let changed = true;
        if (team.state === 'approved') {
          const prevRes = await db.query(
            `select id, responsibilities from projexa.team_memberships where team_id = $1 and student_id = $2 and ended_at is null for update`,
            [team.id, sId],
          );
          if (prevRes.rows.length === 0) {
            throw conflict('Student is not an active member of this finalized team.');
          }
          const prevList = Array.isArray(prevRes.rows[0].responsibilities) ? prevRes.rows[0].responsibilities : [];
          changed = JSON.stringify([...prevList].sort()) !== JSON.stringify([...responsibilities].sort());
          if (changed) {
            await db.query(
              `update projexa.team_memberships set responsibilities = $2::jsonb where id = $1`,
              [prevRes.rows[0].id, JSON.stringify(responsibilities)],
            );
          }
        } else if (team.state === 'forming') {
          const prevInv = await db.query(
            `select id, assigned_responsibilities from projexa.team_invitations
             where team_id = $1 and student_id = $2 and state = 'accepted' and consumed_at is null for update`,
            [team.id, sId],
          );
          if (prevInv.rows.length === 0) {
            throw conflict('Only an accepted student can be assigned responsibilities.');
          }
          const prevList = Array.isArray(prevInv.rows[0].assigned_responsibilities)
            ? prevInv.rows[0].assigned_responsibilities
            : [];
          changed = JSON.stringify([...prevList].sort()) !== JSON.stringify([...responsibilities].sort());
          if (changed) {
            await db.query(
              `update projexa.team_invitations set assigned_responsibilities = $2::jsonb where id = $1`,
              [prevInv.rows[0].id, JSON.stringify(responsibilities)],
            );
          }
        } else {
          throw conflict('Cannot assign responsibilities on a rejected team.');
        }

        if (changed) {
          await db.query(
            `insert into projexa.workflow_events(team_id, actor_id, kind, summary)
             values($1, $2, 'RESPONSIBILITIES_ASSIGNED', $3)`,
            [team.id, actor.id, `Mentor assigned responsibilities in ${team.name}.`],
          );
          await recordAuditEvent(db, {
            actorId: actor.id,
            actorRole: actor.role,
            targetId: sId,
            teamId: team.id,
            action: 'TEAM_RESPONSIBILITIES_ASSIGNED',
            metadata: { responsibilities },
          });
          await notify(db, {
            recipientId: sId,
            eventType: 'TEAM_RESPONSIBILITIES_ASSIGNED',
            title: 'Team responsibilities updated',
            message:
              responsibilities.length > 0
                ? `${actor.fullName} assigned you: ${responsibilities.join(', ')} in ${team.name}.`
                : `${actor.fullName} updated your assigned responsibilities in ${team.name}.`,
            entityType: 'team',
            entityId: team.id,
            href: '/student/project',
          });
        }
        return { teamId: team.id, studentId: sId, responsibilities };
      });
    },

    async finalizeTeam(actor, teamId, body = {}) {
      requireMentor(actor, 'Only mentors can finalize teams.');
      const tId = uuidParam(teamId, 'Team ID');
      const requestedResponsibilities =
        body?.responsibilitiesByStudent && typeof body.responsibilitiesByStudent === 'object'
          ? body.responsibilitiesByStudent
          : {};

      const result = await withTx(async (db) => {
        const tRes = await db.query(`select * from projexa.teams where id = $1 for update`, [tId]);
        const team = tRes.rows[0];
        if (team) await assertTeamSessionMutable(db, team.id);
        if (!team) throw notFound('Team not found.');
        if (team.mentor_id !== actor.id) throw forbidden('You do not supervise this team.');
        if (team.state !== 'forming') throw conflict('This team has already been finalized.');

        const session = await lockSession(db, team.session_id);
        const invRes = await db.query(
          `select id, student_id as "studentId", state, coalesce(assigned_responsibilities, '[]'::jsonb) as "assignedResponsibilities"
           from projexa.team_invitations
           where team_id = $1 and consumed_at is null
           for update`,
          [team.id],
        );
        const accepted = invRes.rows.filter((i) => i.state === 'accepted');
        if (accepted.length < 2 || accepted.length > 4) {
          throw conflict(`Finalization requires 2–4 accepted students (currently ${accepted.length}).`);
        }
        if (!team.leader_id || !accepted.some((a) => a.studentId === team.leader_id)) {
          throw conflict('Appoint one accepted student as Team Leader before finalization.');
        }

        const acceptedStudents = [];
        for (const item of accepted) {
          acceptedStudents.push(await verifyStudentEligible(db, session, item.studentId));
          await verifyStudentAvailable(db, session.id, item.studentId, team.id);
        }
        const cohort = assertConsistentCohort(acceptedStudents);
        const teamDept = cohort.department ?? normalizeDeptCode(team.department || session.department);
        const teamDiv = cohort.division ?? normalizeDivisionCode(team.division);

        const groupNumber = await nextGroupNumber(db, session.id, teamDept, teamDiv);
        const finalName = team.name === 'Draft Project Team' ? `Team ${groupNumber}` : team.name;

        await db.query(
          `update projexa.teams
           set state = 'approved',
               group_number = $2,
               name = $3,
               department = $4,
               division = $5,
               finalized_at = now(),
               updated_at = now()
           where id = $1`,
          [team.id, groupNumber, finalName, teamDept, teamDiv],
        );

        let slot = 1;
        for (const item of accepted) {
          const respList =
            requestedResponsibilities[item.studentId] !== undefined
              ? normalizeResponsibilities(requestedResponsibilities[item.studentId], 'Responsibilities')
              : Array.isArray(item.assignedResponsibilities)
                ? item.assignedResponsibilities
                : [];
          await db.query(
            `insert into projexa.team_memberships(team_id, session_id, student_id, slot, responsibilities)
             values($1, $2, $3, $4, $5::jsonb)`,
            [team.id, session.id, item.studentId, slot, JSON.stringify(respList)],
          );
          await db.query(
            `update projexa.team_invitations set consumed_at = now() where id = $1`,
            [item.id],
          );
          slot += 1;
        }

        // Cancel any remaining unresolved pending invitations on this team
        await db.query(
          `update projexa.team_invitations
           set state = 'cancelled', decided_at = now()
           where team_id = $1 and state = 'pending'`,
          [team.id],
        );

        await db.query(
          `insert into projexa.workflow_events(team_id, actor_id, kind, summary)
           values($1, $2, 'GROUP_FORMED', $3)`,
          [team.id, actor.id, `${finalName} (${groupNumber}) finalized with ${accepted.length} members.`],
        );

        await notifyMany(
          db,
          accepted.map((item) => ({
            recipientId: item.studentId,
            eventType: 'TEAM_FINALIZED',
            title: 'Team finalized',
            message: `${finalName} (${groupNumber}) has been finalized by ${actor.fullName}.`,
            entityType: 'team',
            entityId: team.id,
            href: '/student/project',
            dedupKey: `team-finalized:${team.id}`,
          })),
        );

        return { id: team.id, name: finalName, groupNumber, state: 'approved', memberCount: accepted.length };
      });
      await safeRecordTeamSnapshot(pool, result.id, 'team_finalized');
      return result;
    },

    async removeMember(actor, teamId, studentId, body = {}) {
      requireMentor(actor, 'Only mentors can remove team members.');
      const tId = uuidParam(teamId, 'Team ID');
      const sId = uuidParam(studentId, 'Student ID');
      const reason = field(body?.reason, 'Removal reason', 3, 240);

      const result = await withTx(async (db) => {
        const tRes = await db.query(`select * from projexa.teams where id = $1 for update`, [tId]);
        const team = tRes.rows[0];
        if (team) await assertTeamSessionMutable(db, team.id);
        if (!team) throw notFound('Team not found.');
        if (team.mentor_id !== actor.id) throw forbidden('You do not supervise this team.');

        const stRes = await db.query(`select full_name from projexa.profiles where id = $1`, [sId]);
        const studentName = stRes.rows[0]?.full_name ?? 'Student';

        if (team.state === 'forming') {
          const invRes = await db.query(
            `select id from projexa.team_invitations
             where team_id = $1 and student_id = $2 and state = 'accepted' and consumed_at is null
             for update`,
            [team.id, sId],
          );
          if (invRes.rows.length === 0) {
            throw conflict('Student is not an accepted member of this draft team.');
          }
          await db.query(
            `update projexa.team_invitations set state = 'cancelled', decided_at = now() where id = $1`,
            [invRes.rows[0].id],
          );
          if (team.leader_id === sId) {
            await db.query(`update projexa.teams set leader_id = null, updated_at = now() where id = $1`, [team.id]);
          }
          await db.query(
            `insert into projexa.workflow_events(team_id, actor_id, kind, summary)
             values($1, $2, 'MEMBER_REMOVED', $3)`,
            [team.id, actor.id, `${actor.fullName} removed ${studentName} from draft team ${team.name}.`],
          );
          await notify(db, {
            recipientId: sId,
            eventType: 'TEAM_MEMBER_REMOVED',
            title: 'Removed from draft team',
            message: `You were removed from ${team.name} by ${actor.fullName}. Reason: ${reason}`,
            entityType: 'account',
            entityId: team.id,
            href: '/student/home',
          });
          return { removed: true, isIncomplete: false, remainingCount: null };
        }

        if (team.state !== 'approved') {
          throw conflict('Cannot remove members from a rejected team.');
        }

        const memRes = await db.query(
          `select id, student_id from projexa.team_memberships
           where team_id = $1 and ended_at is null
           for update`,
          [team.id],
        );
        const target = memRes.rows.find((m) => m.student_id === sId);
        if (!target) {
          throw conflict('Student is not an active member of this team.');
        }
        if (team.leader_id === sId) {
          throw conflict(
            memRes.rows.length > 1
              ? 'Appoint another active member as Team Leader before removing the current leader.'
              : 'Cannot remove the only remaining member and leader without another eligible member.',
          );
        }

        await db.query(
          `update projexa.team_memberships
           set ended_at = now(), ended_reason = $2, removed_by = $3
           where id = $1`,
          [target.id, reason, actor.id],
        );

        const mpCheck = await db.query(
          `select 1 from information_schema.tables where table_schema = 'projexa' and table_name = 'meeting_participants'`,
        );
        if (mpCheck.rows.length > 0) {
          await db.query(
            `update projexa.meeting_participants mp
             set removed_at = now(), removed_reason = $3
             from projexa.meetings m
             where mp.meeting_id = m.id
               and m.team_id = $1
               and mp.student_id = $2
               and mp.removed_at is null
               and m.state = 'scheduled'
               and m.starts_at > now()`,
            [team.id, sId, reason],
          );
        }

        const remainingIds = memRes.rows.filter((m) => m.student_id !== sId).map((m) => m.student_id);
        const isIncomplete = remainingIds.length < 2;

        // Flag unfinished official tasks owned by the removed student for reassignment
        const otCheck = await db.query(
          `select 1 from information_schema.columns
           where table_schema = 'projexa' and table_name = 'official_tasks' and column_name = 'needs_reassignment'`,
        );
        if (otCheck.rows.length > 0) {
          const flagged = await db.query(
            `update projexa.official_tasks ot
             set needs_reassignment = true, updated_at = now()
             from projexa.projects p
             where p.id = ot.project_id
               and p.team_id = $1
               and ot.state in ('todo', 'in_progress', 'in_review')
               and ot.task_owners @> jsonb_build_array(jsonb_build_object('id', $2::uuid::text))
             returning ot.id, ot.project_id, ot.title`,
            [team.id, sId],
          );
          if (flagged.rows.length > 0) {
            await notify(db, {
              recipientId: team.mentor_id,
              eventType: 'TASK_REASSIGNMENT_REQUIRED',
              category: 'task',
              priority: 'important',
              title: 'Tasks require reassignment',
              message: `${flagged.rows.length} unfinished task(s) on ${team.name} were assigned to ${studentName} and need reassignment.`,
              entityType: 'task',
              entityId: flagged.rows[0].id,
              href: `/mentor/tasks/${flagged.rows[0].project_id}`,
            });
          }
        }

        await db.query(
          `insert into projexa.workflow_events(team_id, actor_id, kind, summary)
           values($1, $2, 'MEMBER_REMOVED', $3)`,
          [team.id, actor.id, `${actor.fullName} removed ${studentName} from ${team.name}.`],
        );
        await recordAuditEvent(db, {
          actorId: actor.id,
          actorRole: actor.role,
          targetId: sId,
          teamId: team.id,
          action: 'TEAM_MEMBER_REMOVED',
          reason,
          metadata: { remainingCount: remainingIds.length, isIncomplete },
        });

        // Safe link (/student/home) for removed student so they never hit revoked team workspace
        await notify(db, {
          recipientId: sId,
          eventType: 'TEAM_MEMBER_REMOVED',
          title: 'Removed from team',
          message: `You were removed from ${team.name} by ${actor.fullName}. Reason: ${reason}`,
          entityType: 'account',
          entityId: team.id,
          href: '/student/home',
        });

        await notifyMany(
          db,
          remainingIds.map((mid) => ({
            recipientId: mid,
            eventType: 'TEAM_MEMBER_REMOVED',
            title: 'Team roster updated',
            message: `${studentName} was removed from ${team.name} by ${actor.fullName}.`,
            entityType: 'team',
            entityId: team.id,
            href: '/student/project',
          })),
        );

        if (isIncomplete) {
          await notifyMany(
            db,
            remainingIds.map((mid) => ({
              recipientId: mid,
              eventType: 'TEAM_INCOMPLETE',
              title: 'Team needs replacement members',
              message: `${team.name} now has ${remainingIds.length} active member (minimum 2 required).`,
              entityType: 'team',
              entityId: team.id,
              href: '/student/project',
            })),
          );
        }

        return { removed: true, isIncomplete, remainingCount: remainingIds.length };
      });
      await safeRecordTeamSnapshot(pool, tId, 'team_member_removed');
      return result;
    },

    async getStudentTeamWorkspace(actor) {
      requireStudent(actor, 'Student access is required.');

      const invRes = await pool.query(
        `select
           i.id,
           i.team_id as "teamId",
           t.name as "teamName",
           i.session_id as "sessionId",
           s.label as "sessionLabel",
           i.inviter_id as "mentorId",
           m.full_name as "mentorName",
           i.student_id as "studentId",
           case when i.state = 'pending' and i.expires_at <= now() then 'expired' else i.state end as state,
           i.leadership_willingness as "leadershipWillingness",
           coalesce(i.preferred_responsibilities, '{}'::text[]) as "preferredResponsibilities",
           i.created_at::text as "createdAt",
           i.decided_at::text as "decidedAt",
           i.expires_at::text as "expiresAt"
         from projexa.team_invitations i
         join projexa.teams t on t.id = i.team_id
         join projexa.academic_sessions s on s.id = i.session_id
         join projexa.profiles m on m.id = i.inviter_id
         where i.student_id = $1
         order by (i.state = 'pending') desc, i.created_at desc`,
        [actor.id],
      );

      // Find finalized team membership first, else accepted forming team
      const memTeamRes = await pool.query(
        `select
           t.id,
           t.name,
           t.session_id as "sessionId",
           s.label as "sessionLabel",
           t.state,
           t.group_number as "groupNumber",
           t.leader_id as "leaderId",
           m.full_name as "mentorName"
         from projexa.team_memberships tm
         join projexa.teams t on t.id = tm.team_id
         join projexa.academic_sessions s on s.id = t.session_id
         join projexa.profiles m on m.id = t.mentor_id
         where tm.student_id = $1 and tm.ended_at is null and t.state = 'approved'
         order by tm.joined_at desc
         limit 1`,
        [actor.id],
      );

      let teamRow = memTeamRes.rows[0] ?? null;
      if (!teamRow) {
        const formingRes = await pool.query(
          `select
             t.id,
             t.name,
             t.session_id as "sessionId",
             s.label as "sessionLabel",
             t.state,
             t.group_number as "groupNumber",
             t.leader_id as "leaderId",
             m.full_name as "mentorName"
           from projexa.team_invitations i
           join projexa.teams t on t.id = i.team_id
           join projexa.academic_sessions s on s.id = t.session_id
           join projexa.profiles m on m.id = t.mentor_id
           where i.student_id = $1 and i.state = 'accepted' and i.consumed_at is null and t.state = 'forming'
           order by i.decided_at desc
           limit 1`,
          [actor.id],
        );
        teamRow = formingRes.rows[0] ?? null;
      }

      if (!teamRow) {
        const genPref = await pool.query(
          `select coalesce(preferred_responsibilities, '{}'::text[]) as prefs
           from projexa.student_profiles where student_id = $1`,
          [actor.id],
        );
        return {
          invitations: invRes.rows,
          generalPreferredResponsibilities: genPref.rows[0]?.prefs ?? [],
          activeTeam: null,
        };
      }

      const myAcceptedInv = invRes.rows.find((i) => i.teamId === teamRow.id && i.state === 'accepted');

      let members = [];
      if (teamRow.state === 'approved') {
        const mRes = await pool.query(
          `select
             tm.id as "membershipId",
             tm.student_id as "studentId",
             p.full_name as "fullName",
             p.email,
             sa.enrollment,
             sa.roll_number as "rollNumber",
             coalesce(sp.technical_skills, '{}'::text[]) as "technicalSkills",
             coalesce(sp.programming_languages, '{}'::text[]) as "programmingLanguages",
             tm.responsibilities as "assignedResponsibilities"
           from projexa.team_memberships tm
           join projexa.profiles p on p.id = tm.student_id
           left join projexa.student_academics sa on sa.profile_id = p.id
           left join projexa.student_profiles sp on sp.student_id = p.id
           where tm.team_id = $1 and tm.ended_at is null
           order by tm.slot asc`,
          [teamRow.id],
        );
        members = mRes.rows.map((m) => ({
          ...m,
          isLeader: teamRow.leaderId === m.studentId,
          leadershipWillingness: m.studentId === actor.id ? (myAcceptedInv?.leadershipWillingness ?? null) : null,
          preferredResponsibilities: m.studentId === actor.id ? (myAcceptedInv?.preferredResponsibilities ?? []) : [],
          assignedResponsibilities: Array.isArray(m.assignedResponsibilities) ? m.assignedResponsibilities : [],
        }));
      } else {
        const fRes = await pool.query(
          `select
             i.student_id as "studentId",
             p.full_name as "fullName",
             p.email,
             sa.enrollment,
             sa.roll_number as "rollNumber",
             coalesce(sp.technical_skills, '{}'::text[]) as "technicalSkills",
             coalesce(sp.programming_languages, '{}'::text[]) as "programmingLanguages"
           from projexa.team_invitations i
           join projexa.profiles p on p.id = i.student_id
           left join projexa.student_academics sa on sa.profile_id = p.id
           left join projexa.student_profiles sp on sp.student_id = p.id
           where i.team_id = $1 and i.state = 'accepted'
           order by i.decided_at asc`,
          [teamRow.id],
        );
        members = fRes.rows.map((m) => ({
          membershipId: null,
          ...m,
          isLeader: teamRow.leaderId === m.studentId,
          leadershipWillingness: m.studentId === actor.id ? (myAcceptedInv?.leadershipWillingness ?? null) : null,
          preferredResponsibilities: m.studentId === actor.id ? (myAcceptedInv?.preferredResponsibilities ?? []) : [],
          assignedResponsibilities: [],
        }));
      }

      const meMember = members.find((m) => m.studentId === actor.id);

      const [genPrefRes, mentorInfoRes, teamReqsRes, actRes] = await Promise.all([
        pool.query(
          `select coalesce(preferred_responsibilities, '{}'::text[]) as prefs
           from projexa.student_profiles where student_id = $1`,
          [actor.id],
        ),
        pool.query(
          `select m.email as "mentorEmail"
           from projexa.teams t
           join projexa.profiles m on m.id = t.mentor_id
           where t.id = $1`,
          [teamRow.id],
        ),
        pool.query(
          `select
             tr.id,
             tr.team_id as "teamId",
             tr.student_id as "studentId",
             p.full_name as "studentName",
             p.email as "studentEmail",
             tr.request_type as "requestType",
             tr.status,
             tr.current_responsibilities as "currentResponsibilities",
             tr.requested_responsibilities as "requestedResponsibilities",
             tr.reason,
             tr.decision_reason as "decisionReason",
             d.full_name as "decidedByName",
             tr.created_at::text as "createdAt",
             tr.decided_at::text as "decidedAt"
           from projexa.team_requests tr
           join projexa.profiles p on p.id = tr.student_id
           left join projexa.profiles d on d.id = tr.decided_by
           where tr.team_id = $1 and tr.student_id = $2
           order by tr.created_at desc`,
          [teamRow.id, actor.id],
        ),
        pool.query(
          `select
             we.id::text as id,
             we.kind,
             we.summary,
             a.full_name as "actorName",
             we.created_at::text as "createdAt"
           from projexa.workflow_events we
           left join projexa.profiles a on a.id = we.actor_id
           where we.team_id = $1
           order by we.created_at desc, we.id desc
           limit 30`,
          [teamRow.id],
        ),
      ]);

      return {
        invitations: invRes.rows,
        generalPreferredResponsibilities: genPrefRes.rows[0]?.prefs ?? [],
        activeTeam: {
          ...teamRow,
          mentorEmail: mentorInfoRes.rows[0]?.mentorEmail ?? null,
          isIncomplete: teamRow.state === 'approved' && members.length < 2,
          myPreferences: {
            leadershipWillingness: myAcceptedInv?.leadershipWillingness ?? null,
            preferredResponsibilities: myAcceptedInv?.preferredResponsibilities ?? [],
          },
          myResponsibilities: meMember?.assignedResponsibilities ?? [],
          members,
          requests: teamReqsRes.rows.map((r) => ({
            ...r,
            currentResponsibilities: Array.isArray(r.currentResponsibilities) ? r.currentResponsibilities : [],
            requestedResponsibilities: Array.isArray(r.requestedResponsibilities) ? r.requestedResponsibilities : [],
          })),
          activity: actRes.rows,
        },
      };
    },

    async renameTeam(actor, teamId, body = {}) {
      requireMentor(actor, 'Only mentors can rename teams.');
      const tId = uuidParam(teamId, 'Team ID');
      const nextName = field(body?.name, 'Team name', { min: 2, max: 80 });
      if (/[<>]/.test(nextName)) {
        throw invalid('Team name contains unsupported characters.');
      }
      return withTx(async (db) => {
        const tRes = await db.query(`select * from projexa.teams where id = $1 for update`, [tId]);
        const team = tRes.rows[0];
        if (team) await assertTeamSessionMutable(db, team.id);
        if (!team) throw notFound('Team not found.');
        if (team.mentor_id !== actor.id) throw forbidden('You do not supervise this team.');
        if (team.state === 'rejected') throw conflict('Rejected teams cannot be renamed.');

        const previousName = team.name;
        if (previousName === nextName) {
          return { id: team.id, name: nextName };
        }
        await db.query(`update projexa.teams set name = $2, updated_at = now() where id = $1`, [team.id, nextName]);
        await db.query(
          `insert into projexa.workflow_events(team_id, actor_id, kind, summary)
           values($1, $2, 'TEAM_RENAMED', $3)`,
          [team.id, actor.id, `${actor.fullName} renamed team "${previousName}" to "${nextName}".`],
        );
        await recordAuditEvent(db, {
          actorId: actor.id,
          actorRole: actor.role,
          teamId: team.id,
          action: 'TEAM_RENAMED',
          metadata: { previousName, newName: nextName },
        });
        const recipientIds =
          team.state === 'approved'
            ? (
                await db.query(
                  `select student_id from projexa.team_memberships where team_id = $1 and ended_at is null`,
                  [team.id],
                )
              ).rows.map((r) => r.student_id)
            : (
                await db.query(
                  `select student_id from projexa.team_invitations where team_id = $1 and state = 'accepted' and consumed_at is null`,
                  [team.id],
                )
              ).rows.map((r) => r.student_id);
        await notifyMany(db, recipientIds, {
          eventType: 'TEAM_RENAMED',
          title: 'Team name updated',
          message: `${actor.fullName} renamed your team to ${nextName}.`,
          entityType: 'team',
          entityId: team.id,
          href: '/student/team',
        });
        return { id: team.id, name: nextName };
      });
    },

    async submitStudentRequest(actor, body = {}) {
      requireStudent(actor, 'Student access is required.');
      const requestType = body?.requestType;
      if (!['responsibility_change', 'leave_team'].includes(requestType)) {
        throw invalid('Request type must be responsibility_change or leave_team.');
      }
      const reason = field(body?.reason, 'Reason', { min: 5, max: 500 });
      if (/[<>]/.test(reason)) {
        throw invalid('Reason contains unsupported characters.');
      }
      const requestedResponsibilities =
        requestType === 'responsibility_change'
          ? normalizeResponsibilities(body?.requestedResponsibilities, 'Requested responsibilities')
          : [];

      return withTx(async (db) => {
        const memRes = await db.query(
          `select tm.id, tm.team_id, tm.session_id, tm.responsibilities, t.name as team_name, t.mentor_id, t.leader_id
           from projexa.team_memberships tm
           join projexa.teams t on t.id = tm.team_id
           where tm.student_id = $1 and tm.ended_at is null and t.state = 'approved'
           for update of tm`,
          [actor.id],
        );
        const active = memRes.rows[0];
        if (!active) {
          throw conflict('Only active members of a finalized team can submit team requests.');
        }

        const dupRes = await db.query(
          `select 1 from projexa.team_requests
           where team_id = $1 and student_id = $2 and request_type = $3 and status = 'pending'`,
          [active.team_id, actor.id, requestType],
        );
        if (dupRes.rows.length > 0) {
          throw conflict('You already have a pending request of this type.');
        }

        const currentResponsibilities = Array.isArray(active.responsibilities) ? active.responsibilities : [];
        if (
          requestType === 'responsibility_change' &&
          JSON.stringify([...currentResponsibilities].sort()) === JSON.stringify([...requestedResponsibilities].sort())
        ) {
          throw invalid('Requested responsibilities must differ from your current assigned responsibilities.');
        }

        const insRes = await db.query(
          `insert into projexa.team_requests(
             team_id, session_id, student_id, request_type, current_responsibilities, requested_responsibilities, reason
           )
           values($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7)
           returning id, created_at::text as "createdAt"`,
          [
            active.team_id,
            active.session_id,
            actor.id,
            requestType,
            JSON.stringify(currentResponsibilities),
            JSON.stringify(requestedResponsibilities),
            reason,
          ],
        );

        await recordAuditEvent(db, {
          actorId: actor.id,
          actorRole: actor.role,
          targetId: actor.id,
          teamId: active.team_id,
          action: 'TEAM_REQUEST_SUBMITTED',
          reason,
          metadata: { requestId: insRes.rows[0].id, requestType, requestedResponsibilities },
        });

        await notify(db, {
          recipientId: active.mentor_id,
          eventType: 'TEAM_REQUEST_SUBMITTED',
          title: requestType === 'leave_team' ? 'Student leave request' : 'Responsibility change request',
          message:
            requestType === 'leave_team'
              ? `${actor.fullName} requested to leave ${active.team_name}.`
              : `${actor.fullName} requested a responsibility change in ${active.team_name}.`,
          entityType: 'team_request',
          entityId: insRes.rows[0].id,
          href: '/mentor/teams',
          dedupKey: `team-req:${insRes.rows[0].id}`,
        });

        return { id: insRes.rows[0].id, status: 'pending', createdAt: insRes.rows[0].createdAt };
      });
    },

    async decideTeamRequest(actor, teamId, requestId, body = {}) {
      requireMentor(actor, 'Only mentors can review team requests.');
      const tId = uuidParam(teamId, 'Team ID');
      const rId = uuidParam(requestId, 'Request ID');
      const decision = body?.decision;
      if (!['approved', 'rejected'].includes(decision)) {
        throw invalid('Decision must be approved or rejected.');
      }
      const decisionReason = body?.reason ? field(body.reason, 'Decision reason', { min: 2, max: 500 }) : null;

      return withTx(async (db) => {
        const tRes = await db.query(`select * from projexa.teams where id = $1 for update`, [tId]);
        const team = tRes.rows[0];
        if (team) await assertTeamSessionMutable(db, team.id);
        if (!team) throw notFound('Team not found.');
        if (team.mentor_id !== actor.id) throw forbidden('You do not supervise this team.');

        const reqRes = await db.query(
          `select tr.*, p.full_name as student_name
           from projexa.team_requests tr
           join projexa.profiles p on p.id = tr.student_id
           where tr.id = $1 and tr.team_id = $2
           for update of tr`,
          [rId, team.id],
        );
        const reqRow = reqRes.rows[0];
        if (!reqRow) throw notFound('Team request not found.');
        if (reqRow.status !== 'pending') {
          throw conflict('This request has already been decided.');
        }

        const memRes = await db.query(
          `select id, student_id from projexa.team_memberships where team_id = $1 and ended_at is null for update`,
          [team.id],
        );
        const activeTarget = memRes.rows.find((m) => m.student_id === reqRow.student_id);
        if (decision === 'approved' && !activeTarget) {
          throw conflict('Student is no longer an active member of this team.');
        }

        if (decision === 'approved' && reqRow.request_type === 'responsibility_change') {
          const requested = normalizeResponsibilities(
            Array.isArray(reqRow.requested_responsibilities) ? reqRow.requested_responsibilities : [],
            'Requested responsibilities',
          );
          await db.query(`update projexa.team_memberships set responsibilities = $2::jsonb where id = $1`, [
            activeTarget.id,
            JSON.stringify(requested),
          ]);
          await db.query(
            `insert into projexa.workflow_events(team_id, actor_id, kind, summary)
             values($1, $2, 'RESPONSIBILITIES_ASSIGNED', $3)`,
            [team.id, actor.id, `Mentor approved responsibility change for ${reqRow.student_name} in ${team.name}.`],
          );
        } else if (decision === 'approved' && reqRow.request_type === 'leave_team') {
          if (team.leader_id === reqRow.student_id) {
            throw conflict('Appoint another active member as Team Leader before approving this leave request.');
          }
          await db.query(
            `update projexa.team_memberships
             set ended_at = now(), ended_reason = $2, removed_by = $3
             where id = $1`,
            [activeTarget.id, reqRow.reason, actor.id],
          );
          const mpCheck = await db.query(
            `select 1 from information_schema.tables where table_schema = 'projexa' and table_name = 'meeting_participants'`,
          );
          if (mpCheck.rows.length > 0) {
            await db.query(
              `update projexa.meeting_participants mp
               set removed_at = now(), removed_reason = $3
               from projexa.meetings m
               where mp.meeting_id = m.id
                 and m.team_id = $1
                 and mp.student_id = $2
                 and mp.removed_at is null
                 and m.state = 'scheduled'
                 and m.starts_at > now()`,
              [team.id, reqRow.student_id, reqRow.reason],
            );
          }
          const remainingIds = memRes.rows.filter((m) => m.student_id !== reqRow.student_id).map((m) => m.student_id);
          await db.query(
            `insert into projexa.workflow_events(team_id, actor_id, kind, summary)
             values($1, $2, 'MEMBER_REMOVED', $3)`,
            [team.id, actor.id, `${reqRow.student_name} left ${team.name} (approved by ${actor.fullName}).`],
          );
          if (remainingIds.length < 2) {
            await notifyMany(db, remainingIds, {
              eventType: 'TEAM_INCOMPLETE',
              title: 'Team needs replacement member',
              message: `${team.name} now has ${remainingIds.length} active member and requires a replacement.`,
              entityType: 'team',
              entityId: team.id,
              href: '/student/team',
            });
          } else {
            await notifyMany(db, remainingIds, {
              eventType: 'TEAM_MEMBER_REMOVED',
              title: 'Team roster updated',
              message: `${reqRow.student_name} left ${team.name}.`,
              entityType: 'team',
              entityId: team.id,
              href: '/student/team',
            });
          }
        }

        await db.query(
          `update projexa.team_requests
           set status = $2, decision_reason = $3, decided_by = $4, decided_at = now()
           where id = $1`,
          [reqRow.id, decision, decisionReason, actor.id],
        );

        await recordAuditEvent(db, {
          actorId: actor.id,
          actorRole: actor.role,
          targetId: reqRow.student_id,
          teamId: team.id,
          action: decision === 'approved' ? 'TEAM_REQUEST_APPROVED' : 'TEAM_REQUEST_REJECTED',
          reason: decisionReason ?? reqRow.reason,
          metadata: { requestId: reqRow.id, requestType: reqRow.request_type },
        });

        await notify(db, {
          recipientId: reqRow.student_id,
          eventType: decision === 'approved' ? 'TEAM_REQUEST_APPROVED' : 'TEAM_REQUEST_REJECTED',
          title:
            reqRow.request_type === 'leave_team'
              ? `Leave request ${decision}`
              : `Responsibility request ${decision}`,
          message:
            decision === 'approved'
              ? `Your ${reqRow.request_type === 'leave_team' ? 'leave request' : 'responsibility change request'} for ${team.name} was approved.`
              : `Your ${reqRow.request_type === 'leave_team' ? 'leave request' : 'responsibility change request'} for ${team.name} was rejected${decisionReason ? `: ${decisionReason}` : '.'}`,
          entityType: 'team_request',
          entityId: reqRow.id,
          href: reqRow.request_type === 'leave_team' && decision === 'approved' ? '/student/home' : '/student/team',
          dedupKey: `team-req-decision:${reqRow.id}`,
        });

        return { id: reqRow.id, status: decision };
      });
    },

    async disbandTeam(actor, teamId, body = {}) {
      if (actor.role !== 'mentor' && actor.role !== 'admin') {
        throw forbidden('Only the assigned mentor or an administrator can disband a team.');
      }
      const tId = uuidParam(teamId, 'Team ID');
      const reason = field(body?.reason, 'Disband reason', 3, 500);

      return withTx(async (db) => {
        const tRes = await db.query(`select * from projexa.teams where id = $1 for update`, [tId]);
        const team = tRes.rows[0];
        if (!team) throw notFound('Team not found.');
        await assertTeamSessionMutable(db, team.id);
        if (actor.role === 'mentor' && team.mentor_id !== actor.id) {
          throw forbidden('You do not supervise this team.');
        }
        if (team.state === 'disbanded') {
          throw conflict('This team has already been disbanded.');
        }

        const activeMemRes = await db.query(
          `select student_id from projexa.team_memberships where team_id = $1 and ended_at is null`,
          [team.id],
        );
        const affectedIds = activeMemRes.rows.map((r) => r.student_id);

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
            `${actor.fullName} disbanded team ${team.name}${team.group_number ? ` (${team.group_number})` : ''}: ${reason}`,
          ],
        );

        await recordAuditEvent(db, {
          actorId: actor.id,
          actorRole: actor.role,
          teamId: team.id,
          action: 'TEAM_DISBANDED',
          reason,
          metadata: { teamId: team.id, historicalGroupNumber: team.group_number ?? null },
        });

        await notifyMany(db, affectedIds, {
          eventType: 'TEAM_DISBANDED',
          title: 'Team disbanded',
          message: `${team.name}${team.group_number ? ` (${team.group_number})` : ''} was disbanded. Reason: ${reason}`,
          entityType: 'team',
          entityId: team.id,
          href: '/student/team',
          dedupKey: `team-disband:${team.id}`,
        });

        return {
          id: team.id,
          state: 'disbanded',
          groupNumber: team.group_number ?? null,
        };
      });
    },

    async getTeammateProfile(actor, teammateId) {
      requireStudent(actor, 'Student access is required.');
      const targetId = uuidParam(teammateId, 'Teammate ID');
      const sharedRes = await pool.query(
        `select
           t.id as "teamId",
           t.leader_id as "leaderId",
           tm2.responsibilities as "assignedResponsibilities"
         from projexa.team_memberships tm1
         join projexa.team_memberships tm2 on tm2.team_id = tm1.team_id
         join projexa.teams t on t.id = tm1.team_id
         where tm1.student_id = $1 and tm1.ended_at is null
           and tm2.student_id = $2 and tm2.ended_at is null
           and t.state = 'approved'
         limit 1`,
        [actor.id, targetId],
      );
      const shared = sharedRes.rows[0];
      if (!shared) {
        throw forbidden('Teammate profile is only accessible to active members of the same finalized team.');
      }
      const pRes = await pool.query(
        `select
           p.id,
           p.full_name as "fullName",
           coalesce(sp.technical_skills, '{}'::text[]) as "technicalSkills",
           coalesce(sp.programming_languages, '{}'::text[]) as "programmingLanguages",
           coalesce(sp.soft_skills, '{}'::text[]) as "softSkills",
           coalesce(sp.experience, '') as experience,
           coalesce(sp.interests, '') as interests,
           coalesce(sp.github_url, '') as "githubUrl",
           coalesce(sp.portfolio_url, '') as "portfolioUrl",
           (sp.avatar_object_key is not null) as "hasAvatar"
         from projexa.profiles p
         left join projexa.student_profiles sp on sp.student_id = p.id
         where p.id = $1 and p.role = 'student'`,
        [targetId],
      );
      const row = pRes.rows[0];
      if (!row) throw notFound('Student not found.');
      return {
        ...row,
        avatarUrl: row.hasAvatar ? `/api/v1/student/team/members/${row.id}/avatar` : null,
        isLeader: shared.leaderId === row.id,
        assignedResponsibilities: Array.isArray(shared.assignedResponsibilities) ? shared.assignedResponsibilities : [],
      };
    },
  };
}
