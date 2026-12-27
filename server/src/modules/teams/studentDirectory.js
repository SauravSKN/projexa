import { requireMentor } from '../accounts/authorization.js';
import { ApiError, optionalText, uuidParam } from '../accounts/validation.js';

const BASE_DIRECTORY_SQL = `
  select
    p.id,
    p.full_name as "fullName",
    p.email,
    p.status::text as "accountStatus",
    p.created_at as "registeredAt",
    sa.enrollment,
    sa.roll_number as "rollNumber",
    sa.department,
    sa.batch,
    sa.division,
    coalesce(sa.semester, s.semester) as semester,
    s.id as "sessionId",
    s.code as "sessionCode",
    s.label as "sessionLabel",
    s.academic_year as "academicYear",
    s.department as "sessionDepartment",
    s.eligible_departments as "sessionEligibleDepartments",
    s.eligible_batches as "sessionEligibleBatches",
    s.eligible_semesters as "sessionEligibleSemesters",
    s.semester as "sessionSemester",
    s.state::text as "sessionState",
    coalesce(sp.mobile_number, '') as "mobileNumber",
    coalesce(sp.technical_skills, '{}'::text[]) as "technicalSkills",
    coalesce(sp.programming_languages, '{}'::text[]) as "programmingLanguages",
    coalesce(sp.soft_skills, '{}'::text[]) as "softSkills",
    coalesce(sp.experience, '') as experience,
    coalesce(sp.interests, '') as interests,
    sp.leadership_preference as "leadershipPreference",
    coalesce(sp.professional_links, '{}'::text[]) as "professionalLinks",
    coalesce(sp.github_url, '') as "githubUrl",
    coalesce(sp.portfolio_url, '') as "portfolioUrl",
    (sp.avatar_object_key is not null) as "hasAvatar",
    (
      sp.student_id is not null and (
        coalesce(array_length(sp.technical_skills, 1), 0) > 0
        or coalesce(array_length(sp.programming_languages, 1), 0) > 0
        or length(btrim(coalesce(sp.experience, ''))) > 0
      )
    ) as "profileCompleted",
    case
      when exists (
        select 1 from projexa.team_memberships tm
        where tm.student_id = p.id and tm.session_id = s.id and tm.ended_at is null
      ) then 'on_team'
      when exists (
        select 1 from projexa.team_invitations ti
        where ti.student_id = p.id and ti.session_id = s.id and ti.state = 'accepted' and ti.consumed_at is null
      ) then 'accepted_invite'
      when exists (
        select 1 from projexa.team_invitations ti
        where ti.student_id = p.id and ti.session_id = s.id and ti.state = 'pending' and ti.expires_at > now()
      ) then 'pending_invite'
      when s.id is not null
        and projexa.student_matches_session(s, sa.department, sa.batch, sa.semester)
      then 'available'
      else 'ineligible'
    end as availability,
    coalesce(
      (
        select jsonb_build_object(
          'id', t.id,
          'name', t.name,
          'groupNumber', t.group_number,
          'state', t.state,
          'mentorName', m.full_name,
          'isLeader', (t.leader_id = p.id)
        )
        from projexa.team_memberships tm
        join projexa.teams t on t.id = tm.team_id
        join projexa.profiles m on m.id = t.mentor_id
        where tm.student_id = p.id and tm.session_id = s.id and tm.ended_at is null
        limit 1
      ),
      (
        select jsonb_build_object(
          'id', t.id,
          'name', t.name,
          'groupNumber', t.group_number,
          'state', t.state,
          'mentorName', m.full_name,
          'isLeader', (t.leader_id = p.id)
        )
        from projexa.team_invitations ti
        join projexa.teams t on t.id = ti.team_id
        join projexa.profiles m on m.id = t.mentor_id
        where ti.student_id = p.id and ti.session_id = s.id and ti.state = 'accepted' and ti.consumed_at is null
        order by ti.decided_at desc
        limit 1
      )
    ) as "currentTeam",
    (
      select t.mentor_id
      from projexa.team_memberships tm
      join projexa.teams t on t.id = tm.team_id
      where tm.student_id = p.id and tm.session_id = s.id and tm.ended_at is null
      limit 1
    ) as "activeTeamMentorId"
  from projexa.profiles p
  left join projexa.student_academics sa on sa.profile_id = p.id
  left join projexa.academic_sessions s on s.id = sa.academic_session_id
  left join projexa.student_profiles sp on sp.student_id = p.id
  where p.role = 'student' and p.status = 'active'
`;

const PAGE_SIZE = 24;

export function createStudentDirectory(pool, storage = null) {
  function withAvatarUrl(row, actorId = null) {
    const reasons = [];
    let eligibilityLabel = 'Eligible';
    if (row.availability === 'on_team') {
      eligibilityLabel = 'Already in a team';
      reasons.push(row.currentTeam?.name ? `Already in a team (${row.currentTeam.name})` : 'Already in a team');
    } else if (row.availability === 'accepted_invite') {
      eligibilityLabel = 'Accepted draft invitation';
      reasons.push('Accepted a draft team invitation');
    } else if (row.availability === 'pending_invite') {
      eligibilityLabel = 'Invitation pending';
      reasons.push('Invitation pending');
    } else if (row.availability === 'ineligible') {
      if (row.accountStatus !== 'active') {
        reasons.push('Inactive account');
      } else if (!row.sessionId) {
        reasons.push('No academic session assigned');
      } else {
        if (row.sessionState !== 'active') {
          reasons.push('Academic session is not active');
        }
        const stuDept = (row.department ?? '').trim().toLowerCase();
        const eligibleDepts = Array.isArray(row.sessionEligibleDepartments) && row.sessionEligibleDepartments.length > 0
          ? row.sessionEligibleDepartments
          : [row.sessionDepartment ?? ''];
        if (!eligibleDepts.some((d) => (d ?? '').trim().toLowerCase() === stuDept)) {
          reasons.push('Department not eligible for this session');
        }
        const stuBatch = (row.batch ?? '').trim().toUpperCase();
        const eligibleBatches = Array.isArray(row.sessionEligibleBatches) ? row.sessionEligibleBatches : [];
        if (stuBatch && !eligibleBatches.includes(stuBatch)) {
          reasons.push('Batch not eligible for this session');
        }
        const stuSem = (row.semester ?? '').trim().toLowerCase();
        const eligibleSems = Array.isArray(row.sessionEligibleSemesters) && row.sessionEligibleSemesters.length > 0
          ? row.sessionEligibleSemesters
          : (row.sessionSemester ? [row.sessionSemester] : []);
        if (stuSem && eligibleSems.length > 0 && !eligibleSems.some((sVal) => (sVal ?? '').trim().toLowerCase() === stuSem)) {
          reasons.push('Semester not eligible for this session');
        }
      }
      if (reasons.length === 0) reasons.push('Not eligible for this session');
      eligibilityLabel = reasons[0];
    }

    const isAssignedMentor = Boolean(actorId && row.activeTeamMentorId && row.activeTeamMentorId === actorId);
    const clean = { ...row };
    delete clean.accountStatus;
    delete clean.sessionDepartment;
    delete clean.sessionEligibleDepartments;
    delete clean.sessionEligibleBatches;
    delete clean.sessionEligibleSemesters;
    delete clean.sessionSemester;
    delete clean.sessionState;
    delete clean.activeTeamMentorId;

    return {
      ...clean,
      mobileNumber: isAssignedMentor ? (row.mobileNumber || '') : null,
      avatarUrl: row.hasAvatar ? `/api/v1/mentor/directory/${row.id}/avatar` : null,
      eligibilityLabel,
      ineligibilityReason: reasons[0] ?? null,
      ineligibilityReasons: reasons,
    };
  }

  return {
    async list(actor, query = {}) {
      requireMentor(actor, 'Mentor access is required.');
      const search = optionalText(query.search, 'Search', 100).toLowerCase();
      const department = optionalText(query.department, 'Department', 100);
      const skill = optionalText(query.skill, 'Skill', 50).toLowerCase();
      const language = optionalText(query.language, 'Programming language', 50).toLowerCase();
      const semester = optionalText(query.semester, 'Semester', 30);
      const batch = optionalText(query.batch, 'Batch', 30);
      const division = optionalText(query.division, 'Division', 12).toUpperCase();
      const rawLeadership = optionalText(query.leadership, 'Leadership preference', 30).toLowerCase();
      const leadershipMap = {
        yes: 'prefer_leader',
        prefer_leader: 'prefer_leader',
        no: 'prefer_member',
        prefer_member: 'prefer_member',
        maybe: 'either',
        either: 'either',
      };
      const leadership = leadershipMap[rawLeadership] ?? '';
      const availability = optionalText(query.availability, 'Availability', 30);
      const sessionId = query.sessionId ? uuidParam(query.sessionId, 'Academic session') : null;
      const page = Math.max(1, Number(query.page) || 1);
      const offset = (page - 1) * PAGE_SIZE;

      const where = `
        where ($1 = '' or strpos(lower("fullName"), $1) > 0
          or strpos(lower(email), $1) > 0
          or strpos(lower(coalesce(enrollment, '')), $1) > 0
          or strpos(lower(coalesce("rollNumber", '')), $1) > 0
          or exists (
            select 1 from unnest("technicalSkills" || "programmingLanguages" || "softSkills") t
            where strpos(lower(t), $1) > 0
          ))
          and ($2 = '' or (
            case upper(btrim(coalesce(department, '')))
              when 'CO' then 'CO'
              when 'COMPUTER ENGINEERING' then 'CO'
              when 'IT' then 'IT'
              when 'INFORMATION TECHNOLOGY' then 'IT'
              when 'EJ' then 'EJ'
              when 'ELECTRONICS ENGINEERING' then 'EJ'
              else upper(btrim(coalesce(department, '')))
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
          and ($3 = '' or exists (
            select 1 from unnest("technicalSkills" || "programmingLanguages") sk
            where strpos(lower(sk), $3) > 0
          ))
          and ($4 = '' or availability = $4)
          and ($5::uuid is null or "sessionId" = $5::uuid)
          and ($6 = '' or lower(btrim(coalesce(semester, ''))) = lower(btrim($6)))
          and ($7 = '' or lower(btrim(coalesce(batch, ''))) = lower(btrim($7)))
          and ($8 = '' or exists (
            select 1 from unnest("programmingLanguages") lg
            where strpos(lower(lg), $8) > 0
          ))
          and ($9 = '' or "leadershipPreference" = $9)
          and ($10 = '' or upper(btrim(coalesce(division, ''))) = $10)
      `;
      const params = [search, department, skill, availability, sessionId, semester, batch, language, leadership, division];

      const [rowsRes, countRes, statsRes, sessionsRes, deptRes, skillsRes, langsRes, semRes, batchRes, divRes] =
        await Promise.all([
          pool.query(
            `select * from (${BASE_DIRECTORY_SQL}) d ${where}
             order by
               case availability when 'available' then 0 when 'pending_invite' then 1 when 'accepted_invite' then 2 when 'on_team' then 3 else 4 end asc,
               lower("fullName") asc, id asc
             limit $11 offset $12`,
            [...params, PAGE_SIZE + 1, offset],
          ),
          pool.query(`select count(*)::int as total from (${BASE_DIRECTORY_SQL}) d ${where}`, params),
          pool.query(
            `select
               count(*)::int as total,
               count(*) filter (where availability = 'available')::int as available,
               count(*) filter (where availability = 'pending_invite')::int as "pendingInvite",
               count(*) filter (where availability = 'accepted_invite')::int as "acceptedDraft",
               count(*) filter (where availability = 'on_team')::int as "onTeam"
             from (${BASE_DIRECTORY_SQL}) d
             where ($1::uuid is null or "sessionId" = $1::uuid)`,
            [sessionId],
          ),
          pool.query(
            `select id, code, label, academic_year as "academicYear", semester, department,
                    eligible_batches as "eligibleBatches", state,
                    (state = 'active' and projexa.institution_date() between starts_on and ends_on) as open
             from projexa.academic_sessions
             where state = 'active'
             order by starts_on desc, code`,
          ),
          pool.query(
            `select distinct btrim(department) as value from (${BASE_DIRECTORY_SQL}) d
             where department is not null and btrim(department) <> '' order by value`,
          ),
          pool.query(
            `select min(btrim(sk)) as value
             from (select unnest("technicalSkills" || "programmingLanguages") as sk from (${BASE_DIRECTORY_SQL}) d) x
             where btrim(sk) <> ''
             group by lower(btrim(sk))
             order by lower(min(btrim(sk)))`,
          ),
          pool.query(
            `select min(btrim(lg)) as value
             from (select unnest("programmingLanguages") as lg from (${BASE_DIRECTORY_SQL}) d) x
             where btrim(lg) <> ''
             group by lower(btrim(lg))
             order by lower(min(btrim(lg)))`,
          ),
          pool.query(
            `select distinct btrim(semester) as value from (${BASE_DIRECTORY_SQL}) d
             where semester is not null and btrim(semester) <> '' order by value`,
          ),
          pool.query(
            `select distinct btrim(batch) as value from (${BASE_DIRECTORY_SQL}) d
             where batch is not null and btrim(batch) <> '' order by value`,
          ),
          pool.query(
            `select distinct upper(btrim(division)) as value from (${BASE_DIRECTORY_SQL}) d
             where division is not null and btrim(division) <> '' order by value`,
          ),
        ]);

      return {
        items: rowsRes.rows.slice(0, PAGE_SIZE).map((r) => withAvatarUrl(r, actor.id)),
        total: countRes.rows[0]?.total ?? 0,
        page,
        hasNext: rowsRes.rows.length > PAGE_SIZE,
        sessions: sessionsRes.rows,
        stats: statsRes.rows[0] ?? {
          total: 0,
          available: 0,
          pendingInvite: 0,
          acceptedDraft: 0,
          onTeam: 0,
        },
        facets: {
          departments: deptRes.rows.map((r) => r.value),
          skills: skillsRes.rows.map((r) => r.value),
          languages: langsRes.rows.map((r) => r.value),
          semesters: semRes.rows.map((r) => r.value),
          batches: batchRes.rows.map((r) => r.value),
          divisions: divRes.rows.map((r) => r.value),
        },
      };
    },

    async detail(actor, studentId) {
      requireMentor(actor, 'Mentor access is required.');
      const id = uuidParam(studentId, 'Student ID');
      const res = await pool.query(`select * from (${BASE_DIRECTORY_SQL}) d where id = $1`, [id]);
      if (!res.rows[0]) throw new ApiError(404, 'NOT_FOUND', 'Student not found.');
      return withAvatarUrl(res.rows[0], actor.id);
    },

    async getStudentAvatar(actor, studentId) {
      requireMentor(actor, 'Mentor access is required.');
      if (!storage) throw new ApiError(503, 'STORAGE_UNAVAILABLE', 'Storage is unavailable.');
      const id = uuidParam(studentId, 'Student ID');
      const res = await pool.query(
        `select sp.avatar_object_key as key, sp.avatar_mime_type as "mimeType"
         from projexa.student_profiles sp
         join projexa.profiles p on p.id = sp.student_id
         where sp.student_id = $1 and p.role = 'student' and p.status = 'active'`,
        [id],
      );
      const row = res.rows[0];
      if (!row?.key) throw new ApiError(404, 'NOT_FOUND', 'Student avatar not found.');
      const buffer = await storage.get(row.key);
      return { buffer, mimeType: row.mimeType || 'image/png' };
    },
  };
}
