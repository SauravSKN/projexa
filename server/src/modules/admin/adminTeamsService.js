import { requireAdmin } from '../accounts/authorization.js';
import { optionalText, uuidParam } from '../accounts/validation.js';

export function createAdminTeamsService(pool) {
  return {
    async getMonitoring(actor, query = {}) {
      requireAdmin(actor, 'Admin access is required.');
      const mentorId = query.mentorId ? uuidParam(query.mentorId, 'Mentor ID') : null;
      const sessionId = query.sessionId ? uuidParam(query.sessionId, 'Session ID') : null;
      const department = optionalText(query.department, 'Department', 100);
      const division = optionalText(query.division, 'Division', 12).toUpperCase();
      const batch = optionalText(query.batch, 'Batch', 30);
      const state = optionalText(query.state, 'Team state', 20);
      const search = optionalText(query.search, 'Search', 100).toLowerCase();

      const [teamsRes, membersRes, studentsRes, mentorsRes, sessionsRes, pendingInvRes] = await Promise.all([
        pool.query(
          `select
             t.id,
             t.name,
             t.group_number as "groupNumber",
             t.state,
             coalesce(t.department, s.department) as department,
             t.division,
             s.id as "sessionId",
             s.label as "sessionLabel",
             t.mentor_id as "mentorId",
             m.full_name as "mentorName",
             l.full_name as "leaderName",
             t.created_at::text as "createdAt",
             t.finalized_at::text as "finalizedAt",
             t.disbanded_at::text as "disbandedAt",
             t.disband_reason as "disbandReason"
           from projexa.teams t
           join projexa.academic_sessions s on s.id = t.session_id
           join projexa.profiles m on m.id = t.mentor_id
           left join projexa.profiles l on l.id = t.leader_id
           where ($1::uuid is null or t.mentor_id = $1::uuid)
             and ($2::uuid is null or t.session_id = $2::uuid)
             and ($3 = '' or (
               case upper(btrim(coalesce(t.department, s.department, '')))
                 when 'CO' then 'CO'
                 when 'COMPUTER ENGINEERING' then 'CO'
                 when 'IT' then 'IT'
                 when 'INFORMATION TECHNOLOGY' then 'IT'
                 when 'EJ' then 'EJ'
                 when 'ELECTRONICS ENGINEERING' then 'EJ'
                 else upper(btrim(coalesce(t.department, s.department, '')))
               end
             ) = (
               case upper(btrim($3))
                 when 'CO' then 'CO'
                 when 'COMPUTER ENGINEERING' then 'CO'
                 when 'IT' then 'IT'
                 when 'INFORMATION TECHNOLOGY' then 'IT'
                 when 'EJ' then 'EJ'
                 when 'ELECTRONICS ENGINEERING' then 'EJ'
                 else upper(btrim($3))
               end
             ))
             and ($4 = '' or t.state = $4)
             and ($5 = '' or strpos(lower(t.name), $5) > 0 or strpos(lower(coalesce(t.group_number, '')), $5) > 0)
             and ($6 = '' or upper(btrim(coalesce(t.division, ''))) = $6)
           order by (t.state = 'approved') desc, t.created_at desc`,
          [mentorId, sessionId, department, state, search, division],
        ),
        pool.query(
          `select
             tm.team_id as "teamId",
             tm.student_id as "studentId",
             p.full_name as "fullName",
             sa.enrollment,
             sa.roll_number as "rollNumber",
             sa.batch,
             sa.division,
             (t.leader_id = tm.student_id) as "isLeader",
             tm.responsibilities as "assignedResponsibilities"
           from projexa.team_memberships tm
           join projexa.teams t on t.id = tm.team_id
           join projexa.profiles p on p.id = tm.student_id
           left join projexa.student_academics sa on sa.profile_id = p.id
           where tm.ended_at is null
           order by tm.slot asc`,
        ),
        pool.query(
          `select
             p.id,
             p.full_name as "fullName",
             p.email,
             sa.enrollment,
             sa.roll_number as "rollNumber",
             sa.department,
             coalesce(sa.semester, s.semester) as semester,
             sa.batch,
             sa.division,
             sa.academic_session_id as "sessionId",
             s.label as "sessionLabel",
             case
               when exists (
                 select 1 from projexa.team_memberships tm
                 where tm.student_id = p.id and tm.session_id = sa.academic_session_id and tm.ended_at is null
               ) then 'on_team'
               when exists (
                 select 1 from projexa.team_invitations ti
                 where ti.student_id = p.id and ti.session_id = sa.academic_session_id and ti.state = 'accepted' and ti.consumed_at is null
               ) then 'accepted_draft'
               when exists (
                 select 1 from projexa.team_invitations ti
                 where ti.student_id = p.id and ti.session_id = sa.academic_session_id and ti.state = 'pending' and ti.expires_at > now()
               ) then 'pending_invite'
               when exists (
                 select 1 from projexa.team_memberships tm
                 where tm.student_id = p.id and tm.ended_at is not null
               ) then 'removed_previously'
               else 'no_team'
             end as "allocationStatus"
           from projexa.profiles p
           left join projexa.student_academics sa on sa.profile_id = p.id
           left join projexa.academic_sessions s on s.id = sa.academic_session_id
           where p.role = 'student' and p.status = 'active'
             and ($1::uuid is null or sa.academic_session_id = $1::uuid)
             and ($2 = '' or (
               case upper(btrim(coalesce(sa.department, '')))
                 when 'CO' then 'CO'
                 when 'COMPUTER ENGINEERING' then 'CO'
                 when 'IT' then 'IT'
                 when 'INFORMATION TECHNOLOGY' then 'IT'
                 when 'EJ' then 'EJ'
                 when 'ELECTRONICS ENGINEERING' then 'EJ'
                 else upper(btrim(coalesce(sa.department, '')))
               end
             ) = (
               case upper(btrim($2))
                 when 'CO' then 'CO'
                 when 'COMPUTER ENGINEERING' then 'CO'
                 when 'IT' then 'IT'
                 when 'INFORMATION TECHNOLOGY' then 'IT'
                 when 'EJ' then 'EJ'
                 when 'ELECTRONICS ENGINEERING' then 'EJ'
                 else upper(btrim($2))
               end
             ))
             and ($3 = '' or lower(btrim(coalesce(sa.batch, ''))) = lower(btrim($3)))
             and ($4 = '' or upper(btrim(coalesce(sa.division, ''))) = $4)
           order by lower(p.full_name) asc`,
          [sessionId, department, batch, division],
        ),
        pool.query(`select id, full_name as "fullName" from projexa.profiles where role = 'mentor' and status = 'active' order by full_name`),
        pool.query(`select id, code, label, academic_year as "academicYear", semester, department, eligible_batches as "eligibleBatches", state from projexa.academic_sessions order by starts_on desc`),
        pool.query(
          `select count(*)::int as n
           from projexa.team_invitations ti
           join projexa.teams t on t.id = ti.team_id
           where ti.state = 'pending' and ti.expires_at > now()
             and ($1::uuid is null or ti.session_id = $1::uuid)
             and ($2::uuid is null or t.mentor_id = $2::uuid)`,
          [sessionId, mentorId],
        ),
      ]);

      const membersByTeam = new Map();
      for (const m of membersRes.rows) {
        const arr = membersByTeam.get(m.teamId) ?? [];
        arr.push({
          ...m,
          assignedResponsibilities: Array.isArray(m.assignedResponsibilities) ? m.assignedResponsibilities : [],
        });
        membersByTeam.set(m.teamId, arr);
      }

      let teams = teamsRes.rows.map((t) => {
        const members = membersByTeam.get(t.id) ?? [];
        const isIncomplete = t.state === 'approved' && members.length < 2;
        return {
          ...t,
          activeMemberCount: members.length,
          maxSize: 4,
          isIncomplete,
          members,
        };
      });

      if (batch) {
        const batchLower = batch.toLowerCase();
        teams = teams.filter((t) => t.members.some((m) => (m.batch ?? '').toLowerCase() === batchLower));
      }

      const incompleteTeams = teams.filter((t) => t.isIncomplete);
      const unassignedStudents = studentsRes.rows.filter((s) => s.allocationStatus !== 'on_team');
      const assignedStudents = studentsRes.rows.filter((s) => s.allocationStatus === 'on_team').length;

      const stats = {
        registeredStudents: studentsRes.rows.length,
        totalTeams: teams.length,
        draftTeams: teams.filter((t) => t.state === 'forming').length,
        validFinalizedTeams: teams.filter((t) => t.state === 'approved' && !t.isIncomplete).length,
        incompleteFinalizedTeams: incompleteTeams.length,
        assignedStudents,
        unassignedStudents: unassignedStudents.length,
        pendingInvitations: pendingInvRes.rows[0]?.n ?? 0,
      };

      const deptSet = new Set(sessionsRes.rows.map((s) => s.department).filter(Boolean));
      const batchSet = new Set(studentsRes.rows.map((s) => s.batch).filter(Boolean));
      const divSet = new Set([
        ...studentsRes.rows.map((s) => s.division).filter(Boolean),
        ...teamsRes.rows.map((t) => t.division).filter(Boolean),
      ]);

      return {
        stats,
        teams,
        unassignedStudents,
        incompleteTeams,
        facets: {
          mentors: mentorsRes.rows,
          departments: Array.from(deptSet).sort(),
          divisions: Array.from(divSet).sort(),
          sessions: sessionsRes.rows,
          batches: Array.from(batchSet).sort(),
        },
      };
    },

    async getAuditHistory(actor, query = {}) {
      requireAdmin(actor, 'Admin access is required.');
      const action = optionalText(query.action, 'Action', 80);
      const actorId = query.actorId ? uuidParam(query.actorId, 'Actor ID') : null;
      const teamId = query.teamId ? uuidParam(query.teamId, 'Team ID') : null;
      const fromDate = optionalText(query.fromDate, 'From date', 30);
      const toDate = optionalText(query.toDate, 'To date', 30);
      const page = Math.max(1, Number(query.page) || 1);
      const pageSize = 25;
      const offset = (page - 1) * pageSize;

      const where = `
        where ($1 = '' or ae.action = $1)
          and ($2::uuid is null or ae.actor_id = $2::uuid)
          and ($3::uuid is null or ae.team_id = $3::uuid)
          and ($4 = '' or ae.created_at >= $4::timestamptz)
          and ($5 = '' or ae.created_at <= ($5::date + interval '1 day'))
      `;
      const params = [action, actorId, teamId, fromDate, toDate];

      const [itemsRes, countRes] = await Promise.all([
        pool.query(
          `select
             ae.id::int as id,
             ae.action,
             ae.actor_id as "actorId",
             a.full_name as "actorName",
             coalesce(ae.actor_role, a.role::text) as "actorRole",
             ae.target_id as "targetId",
             tg.full_name as "targetName",
             ae.team_id as "teamId",
             tm.name as "teamName",
             tm.group_number as "groupNumber",
             ae.reason,
             ae.metadata,
             ae.created_at::text as "createdAt"
           from projexa.audit_events ae
           left join projexa.profiles a on a.id = ae.actor_id
           left join projexa.profiles tg on tg.id = ae.target_id
           left join projexa.teams tm on tm.id = ae.team_id
           ${where}
           order by ae.created_at desc, ae.id desc
           limit $6 offset $7`,
          [...params, pageSize + 1, offset],
        ),
        pool.query(`select count(*)::int as total from projexa.audit_events ae ${where}`, params),
      ]);

      return {
        items: itemsRes.rows.slice(0, pageSize),
        total: countRes.rows[0]?.total ?? 0,
        page,
        hasNext: itemsRes.rows.length > pageSize,
      };
    },
  };
}
