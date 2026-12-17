import { requireMentor } from '../accounts/authorization.js';
import { ApiError, optionalText, uuidParam } from '../accounts/validation.js';

const BASE_DIRECTORY_SQL = `
  select
    p.id,
    p.full_name as "fullName",
    p.email,
    p.created_at as "registeredAt",
    sa.enrollment,
    sa.roll_number as "rollNumber",
    sa.department,
    sa.batch,
    coalesce(sa.semester, s.semester) as semester,
    s.id as "sessionId",
    s.code as "sessionCode",
    s.label as "sessionLabel",
    s.academic_year as "academicYear",
    coalesce(sp.technical_skills, '{}'::text[]) as "technicalSkills",
    coalesce(sp.programming_languages, '{}'::text[]) as "programmingLanguages",
    coalesce(sp.soft_skills, '{}'::text[]) as "softSkills",
    coalesce(sp.experience, '') as experience,
    coalesce(sp.interests, '') as interests,
    sp.leadership_preference as "leadershipPreference",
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
        where ti.student_id = p.id and ti.session_id = s.id and ti.state = 'accepted'
      ) then 'accepted_invite'
      when exists (
        select 1 from projexa.team_invitations ti
        where ti.student_id = p.id and ti.session_id = s.id and ti.state = 'pending' and ti.expires_at > now()
      ) then 'pending_invite'
      when s.id is not null
        and projexa.student_matches_session(s, sa.department, sa.batch)
      then 'available'
      else 'ineligible'
    end as availability
  from projexa.profiles p
  left join projexa.student_academics sa on sa.profile_id = p.id
  left join projexa.academic_sessions s on s.id = sa.academic_session_id
  left join projexa.student_profiles sp on sp.student_id = p.id
  where p.role = 'student' and p.status = 'active'
`;

const PAGE_SIZE = 24;

export function createStudentDirectory(pool, storage = null) {
  function withAvatarUrl(row) {
    return {
      ...row,
      avatarUrl: row.hasAvatar ? `/api/v1/mentor/directory/${row.id}/avatar` : null,
    };
  }

  return {
    async list(actor, query = {}) {
      requireMentor(actor, 'Mentor access is required.');
      const search = optionalText(query.search, 'Search', 100).toLowerCase();
      const department = optionalText(query.department, 'Department', 100);
      const skill = optionalText(query.skill, 'Skill', 50).toLowerCase();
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
          and ($2 = '' or lower(btrim(coalesce(department, ''))) = lower(btrim($2)))
          and ($3 = '' or exists (
            select 1 from unnest("technicalSkills" || "programmingLanguages") sk
            where strpos(lower(sk), $3) > 0
          ))
          and ($4 = '' or availability = $4)
          and ($5::uuid is null or "sessionId" = $5::uuid)
      `;
      const params = [search, department, skill, availability, sessionId];

      const [rowsRes, countRes, sessionsRes, deptRes, skillsRes] = await Promise.all([
        pool.query(
          `select * from (${BASE_DIRECTORY_SQL}) d ${where}
           order by
             case availability when 'available' then 0 when 'pending_invite' then 1 when 'accepted_invite' then 2 when 'on_team' then 3 else 4 end asc,
             lower("fullName") asc, id asc
           limit $6 offset $7`,
          [...params, PAGE_SIZE + 1, offset],
        ),
        pool.query(`select count(*)::int as total from (${BASE_DIRECTORY_SQL}) d ${where}`, params),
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
      ]);

      return {
        items: rowsRes.rows.slice(0, PAGE_SIZE).map(withAvatarUrl),
        total: countRes.rows[0]?.total ?? 0,
        page,
        hasNext: rowsRes.rows.length > PAGE_SIZE,
        sessions: sessionsRes.rows,
        facets: {
          departments: deptRes.rows.map((r) => r.value),
          skills: skillsRes.rows.map((r) => r.value),
        },
      };
    },

    async detail(actor, studentId) {
      requireMentor(actor, 'Mentor access is required.');
      const id = uuidParam(studentId, 'Student ID');
      const res = await pool.query(`select * from (${BASE_DIRECTORY_SQL}) d where id = $1`, [id]);
      if (!res.rows[0]) throw new ApiError(404, 'NOT_FOUND', 'Student not found.');
      return withAvatarUrl(res.rows[0]);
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
