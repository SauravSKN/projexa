import { requireMentor, requireStudent } from '../accounts/authorization.js';
import { ApiError, field, uuidParam } from '../accounts/validation.js';
import { notify, notifyMany } from '../notifications/notificationService.js';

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

async function verifyStudentEligible(db, session, studentId) {
  const res = await db.query(
    `select p.id, p.full_name as "fullName"
     from projexa.profiles p
     join projexa.student_academics sa on sa.profile_id = p.id
     where p.id = $1
       and p.role = 'student'
       and p.status = 'active'
       and sa.academic_session_id = $2
       and lower(btrim(sa.department)) = lower(btrim($3))
       and (sa.batch is null or upper(btrim(sa.batch)) = any($4::text[]))
     for share of p, sa`,
    [studentId, session.id, session.department, session.eligible_batches],
  );
  if (!res.rows[0]) {
    throw conflict('This student is not active or does not match the session department/batch.');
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
     where session_id = $1 and student_id = $2 and state = 'accepted'`,
    [sessionId, studentId],
  );
  if (acceptedRes.rows.some((r) => r.team_id !== excludeTeamId)) {
    throw conflict('Student has already accepted an invitation to another team in this session.');
  }
}

async function nextGroupNumber(db, sessionId) {
  const res = await db.query(
    `select count(*)::int as n from projexa.teams where session_id = $1 and group_number is not null`,
    [sessionId],
  );
  let seq = (res.rows[0]?.n ?? 0) + 1;
  while (seq < 1000) {
    const candidate = `G-${String(seq).padStart(2, '0')}`;
    const clash = await db.query(
      `select 1 from projexa.teams where session_id = $1 and group_number = $2`,
      [sessionId, candidate],
    );
    if (clash.rows.length === 0) return candidate;
    seq += 1;
  }
  throw conflict('Unable to allocate a unique group number.');
}

async function buildMentorTeamView(db, teamRow) {
  const [invRes, memRes] = await Promise.all([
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
         i.expires_at::text as "expiresAt"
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
  ]);

  const invitations = invRes.rows;
  const acceptedInvites = invitations.filter((i) => i.state === 'accepted');

  // If finalized ('approved'), members come from team_memberships; if forming, preview accepted invitations
  const members =
    teamRow.state === 'approved'
      ? memRes.rows.map((m) => {
          const inv = acceptedInvites.find((i) => i.studentId === m.studentId);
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
      : acceptedInvites.map((inv) => ({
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

  // For draft teams, check pre-finalization assigned responsibilities stored in workflow or draft?
  // Note: we can store draft responsibilities on team_memberships only after finalization OR on a jsonb column/invitations!
  // Let's keep pre-finalization assigned responsibilities in team_invitations.assigned_responsibilities or allow assigning before AND after finalization!
  const acceptedCount = acceptedInvites.length;
  const hasLeader = Boolean(teamRow.leaderId && acceptedInvites.some((i) => i.studentId === teamRow.leaderId));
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
    state: teamRow.state,
    groupNumber: teamRow.groupNumber,
    leaderId: teamRow.leaderId,
    createdAt: teamRow.createdAt,
    finalizedAt: teamRow.finalizedAt,
    invitations,
    members,
    readiness: {
      acceptedCount,
      minSize: 2,
      maxSize: 4,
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
           s.department,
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
      return Promise.all(res.rows.map((row) => buildMentorTeamView(pool, row)));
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

        const teamRes = await db.query(
          `insert into projexa.teams(session_id, name, state, mentor_id)
           values($1, $2, 'forming', $3)
           returning id, name, session_id as "sessionId", state, group_number as "groupNumber", leader_id as "leaderId", created_at::text as "createdAt", finalized_at::text as "finalizedAt"`,
          [session.id, name, actor.id],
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
        if (!team) throw notFound('Team not found.');
        if (team.mentor_id !== actor.id) throw forbidden('You do not supervise this team.');
        if (team.state !== 'forming') throw conflict('Invitations can only be sent for draft teams.');

        const session = await lockSession(db, team.session_id);
        const student = await verifyStudentEligible(db, session, sId);
        await verifyStudentAvailable(db, session.id, sId, team.id);

        const activeCountRes = await db.query(
          `select count(*)::int as n from projexa.team_invitations where team_id = $1 and state = 'accepted'`,
          [team.id],
        );
        if ((activeCountRes.rows[0]?.n ?? 0) >= 4) {
          throw conflict('Team already has 4 accepted students.');
        }

        const existingInvite = await db.query(
          `select id, state from projexa.team_invitations
           where team_id = $1 and student_id = $2 and state in ('pending', 'accepted')`,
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
      if (!['cancel', 'resend'].includes(operation)) {
        throw invalid('Choose cancel or resend.');
      }

      return withTx(async (db) => {
        const tRes = await db.query(`select * from projexa.teams where id = $1 for update`, [tId]);
        const team = tRes.rows[0];
        if (!team) throw notFound('Team not found.');
        if (team.mentor_id !== actor.id) throw forbidden('You do not supervise this team.');
        if (team.state !== 'forming') throw conflict('Invitations can only be managed while team is forming.');

        const session = await lockSession(db, team.session_id);
        const invRes = await db.query(
          `select * from projexa.team_invitations
           where team_id = $1 and student_id = $2
           order by created_at desc limit 1`,
          [team.id, sId],
        );
        const current = invRes.rows[0];
        if (!current) throw notFound('Invitation not found.');

        if (operation === 'cancel') {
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
          await notify(db, {
            recipientId: sId,
            eventType: 'TEAM_INVITATION_CANCELLED',
            title: 'Team invitation cancelled',
            message: `Your invitation to join ${team.name} was cancelled by ${actor.fullName}.`,
            entityType: 'invitation',
            entityId: current.id,
            href: '/student/project',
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
        await notify(db, {
          recipientId: student.id,
          eventType: 'TEAM_INVITATION_SENT',
          title: 'New team invitation',
          message: `${actor.fullName} invited you to join ${team.name}.`,
          entityType: 'invitation',
          entityId: resendInsert.rows[0].id,
          href: '/student/project',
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

      return withTx(async (db) => {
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
        if (!team || team.state !== 'forming') {
          throw conflict('This team is no longer accepting invitation responses.');
        }

        if (decision === 'accepted') {
          await verifyStudentEligible(db, session, actor.id);
          await verifyStudentAvailable(db, session.id, actor.id, team.id);

          const acceptedCountRes = await db.query(
            `select count(*)::int as n from projexa.team_invitations where team_id = $1 and state = 'accepted'`,
            [team.id],
          );
          if ((acceptedCountRes.rows[0]?.n ?? 0) >= 4) {
            throw conflict('This team has already reached its maximum capacity of 4 accepted students.');
          }
        }

        await db.query(
          `update projexa.team_invitations
           set state = $2,
               leadership_willingness = $3,
               preferred_responsibilities = $4,
               decided_at = now()
           where id = $1`,
          [inv.id, decision, willingness, preferredResponsibilities],
        );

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
    },

    async appointLeader(actor, teamId, body = {}) {
      requireMentor(actor, 'Only mentors can appoint a team leader.');
      const tId = uuidParam(teamId, 'Team ID');
      const studentId = uuidParam(body?.studentId, 'Student ID');

      return withTx(async (db) => {
        const tRes = await db.query(`select * from projexa.teams where id = $1 for update`, [tId]);
        const team = tRes.rows[0];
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

        await db.query(`update projexa.teams set leader_id = $2, updated_at = now() where id = $1`, [
          team.id,
          studentId,
        ]);
        await db.query(
          `insert into projexa.workflow_events(team_id, actor_id, kind, summary)
           values($1, $2, 'LEADER_APPOINTED', $3)`,
          [team.id, actor.id, `Mentor updated team leader for ${team.name}.`],
        );
        await notify(db, {
          recipientId: studentId,
          eventType: 'TEAM_LEADER_APPOINTED',
          title: 'Appointed Team Leader',
          message: `${actor.fullName} appointed you as Team Leader for ${team.name}.`,
          entityType: 'team',
          entityId: team.id,
          href: '/student/project',
        });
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
        if (!team) throw notFound('Team not found.');
        if (team.mentor_id !== actor.id) throw forbidden('You do not supervise this team.');

        if (team.state === 'approved') {
          const memRes = await db.query(
            `update projexa.team_memberships
             set responsibilities = $3::jsonb
             where team_id = $1 and student_id = $2 and ended_at is null
             returning id`,
            [team.id, sId, JSON.stringify(responsibilities)],
          );
          if (memRes.rows.length === 0) {
            throw conflict('Student is not an active member of this finalized team.');
          }
        } else if (team.state === 'forming') {
          const invRes = await db.query(
            `update projexa.team_invitations
             set assigned_responsibilities = $3::jsonb
             where team_id = $1 and student_id = $2 and state = 'accepted'
             returning id`,
            [team.id, sId, JSON.stringify(responsibilities)],
          );
          if (invRes.rows.length === 0) {
            throw conflict('Only an accepted student can be assigned responsibilities.');
          }
        } else {
          throw conflict('Cannot assign responsibilities on a rejected team.');
        }

        await db.query(
          `insert into projexa.workflow_events(team_id, actor_id, kind, summary)
           values($1, $2, 'RESPONSIBILITIES_ASSIGNED', $3)`,
          [team.id, actor.id, `Mentor assigned responsibilities in ${team.name}.`],
        );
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

      return withTx(async (db) => {
        const tRes = await db.query(`select * from projexa.teams where id = $1 for update`, [tId]);
        const team = tRes.rows[0];
        if (!team) throw notFound('Team not found.');
        if (team.mentor_id !== actor.id) throw forbidden('You do not supervise this team.');
        if (team.state !== 'forming') throw conflict('This team has already been finalized.');

        const session = await lockSession(db, team.session_id);
        const invRes = await db.query(
          `select id, student_id as "studentId", state, coalesce(assigned_responsibilities, '[]'::jsonb) as "assignedResponsibilities"
           from projexa.team_invitations
           where team_id = $1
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

        for (const item of accepted) {
          await verifyStudentEligible(db, session, item.studentId);
          await verifyStudentAvailable(db, session.id, item.studentId, team.id);
        }

        const groupNumber = await nextGroupNumber(db, session.id);
        const finalName = team.name === 'Draft Project Team' ? `Group ${groupNumber}` : team.name;

        await db.query(
          `update projexa.teams
           set state = 'approved',
               group_number = $2,
               name = $3,
               finalized_at = now(),
               updated_at = now()
           where id = $1`,
          [team.id, groupNumber, finalName],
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
           where i.student_id = $1 and i.state = 'accepted' and t.state = 'forming'
           order by i.decided_at desc
           limit 1`,
          [actor.id],
        );
        teamRow = formingRes.rows[0] ?? null;
      }

      if (!teamRow) {
        return { invitations: invRes.rows, activeTeam: null };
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

      return {
        invitations: invRes.rows,
        activeTeam: {
          ...teamRow,
          myPreferences: {
            leadershipWillingness: myAcceptedInv?.leadershipWillingness ?? null,
            preferredResponsibilities: myAcceptedInv?.preferredResponsibilities ?? [],
          },
          myResponsibilities: meMember?.assignedResponsibilities ?? [],
          members,
        },
      };
    },
  };
}
