import { notify } from '../notifications/notificationService.js';

const PROFILE_SELECT = `
  select
    p.id,
    p.email,
    p.full_name as "fullName",
    p.role,
    p.status,
    p.must_change_password as "mustChangePassword",
    p.temporary_until as "temporaryUntil",
    p.last_login_at::text as "lastLoginAt",
    p.created_at as "createdAt",
    sa.enrollment,
    sa.roll_number as "rollNumber",
    coalesce(sa.department, p.department) as department,
    sa.academic_session_id as "academicSessionId",
    s.label as "academicSession",
    s.academic_year as "academicYear",
    coalesce(sa.semester, s.semester) as "semester",
    sa.batch,
    sa.division,
    coalesce(sp.mobile_number, '') as "mobileNumber",
    case
      when p.must_change_password = false then 'changed'
      when p.status <> 'active' then 'revoked'
      when p.temporary_until is not null and p.temporary_until <= now() then 'expired'
      when exists (
        select 1 from projexa.temporary_credentials tc
        where tc.profile_id = p.id and tc.expires_at > now()
      ) then 'pending_available'
      else 'pending_unavailable'
    end as "tempCredentialStatus"
  from projexa.profiles p
  left join projexa.student_academics sa on sa.profile_id = p.id
  left join projexa.academic_sessions s on s.id = sa.academic_session_id
  left join projexa.student_profiles sp on sp.student_id = p.id
`;

function mapStore(db) {
  return {
    client: db,
    async lockBy(column, value) {
      const col = column === 'email' ? 'p.email' : 'p.id';
      const normalized = column === 'email' ? String(value).toLowerCase() : value;
      const res = await db.query(`${PROFILE_SELECT} where ${col} = $1 for update of p`, [normalized]);
      return res.rows[0] ?? null;
    },
    async createSession(profileId, tokenDigest, expiresAt) {
      await db.query(
        `insert into projexa.web_sessions(token_digest, profile_id, expires_at) values($1, $2, $3)`,
        [tokenDigest, profileId, expiresAt],
      );
    },
    async removeSession(tokenDigest) {
      await db.query(`delete from projexa.web_sessions where token_digest = $1`, [tokenDigest]);
    },
    async revokeSessions(profileId) {
      await db.query(`delete from projexa.web_sessions where profile_id = $1`, [profileId]);
    },
    async passwordChanged(profileId) {
      await db.query(
        `update projexa.profiles set must_change_password = false, temporary_until = null, updated_at = now() where id = $1`,
        [profileId],
      );
    },
    async recordLogin(profileId) {
      await db.query(`update projexa.profiles set last_login_at = now() where id = $1`, [profileId]);
    },
    async resetTemporaryPassword(profileId, temporaryUntil) {
      await db.query(
        `update projexa.profiles set must_change_password = true, temporary_until = $2, updated_at = now() where id = $1`,
        [profileId, temporaryUntil],
      );
      const res = await db.query(`${PROFILE_SELECT} where p.id = $1`, [profileId]);
      return res.rows[0];
    },
    async saveTempCredential(profileId, { ciphertext, iv, authTag, keyVersion, expiresAt, createdBy }) {
      await db.query(
        `insert into projexa.temporary_credentials(
           profile_id, ciphertext, iv, auth_tag, key_version, expires_at, created_by
         )
         values($1, $2, $3, $4, $5, $6, $7)
         on conflict (profile_id) do update set
           ciphertext = excluded.ciphertext,
           iv = excluded.iv,
           auth_tag = excluded.auth_tag,
           key_version = excluded.key_version,
           expires_at = excluded.expires_at,
           created_by = excluded.created_by,
           updated_at = now()`,
        [profileId, ciphertext, iv, authTag, keyVersion ?? 1, expiresAt, createdBy ?? null],
      );
    },
    async getTempCredential(profileId) {
      const res = await db.query(
        `select profile_id as "profileId", ciphertext, iv, auth_tag as "authTag",
                key_version as "keyVersion", expires_at::text as "expiresAt"
         from projexa.temporary_credentials
         where profile_id = $1`,
        [profileId],
      );
      return res.rows[0] ?? null;
    },
    async deleteTempCredential(profileId) {
      await db.query(`delete from projexa.temporary_credentials where profile_id = $1`, [profileId]);
    },
    async updateOfficialInfo(profileId, { fullName, department }) {
      await db.query(
        `update projexa.profiles
         set full_name = coalesce($2, full_name),
             department = coalesce($3, department),
             updated_at = now()
         where id = $1`,
        [profileId, fullName ?? null, department ?? null],
      );
      const res = await db.query(`${PROFILE_SELECT} where p.id = $1`, [profileId]);
      return res.rows[0];
    },
    async countActiveAdmins() {
      const res = await db.query(
        `select count(*)::int as cnt from projexa.profiles where role = 'admin' and status = 'active'`,
      );
      return res.rows[0]?.cnt ?? 0;
    },
    async countMentorAssignedTeams(mentorId) {
      const res = await db.query(
        `select count(*)::int as cnt from projexa.teams where mentor_id = $1 and state in ('forming', 'approved')`,
        [mentorId],
      );
      return res.rows[0]?.cnt ?? 0;
    },
    async createProfile(input) {
      const res = await db.query(
        `insert into projexa.profiles(id, email, full_name, role, status, must_change_password, temporary_until, department)
         values($1, $2, $3, $4, 'active', true, $5, $6)
         returning id`,
        [input.id, input.email, input.fullName, input.role, input.temporaryUntil, input.department ?? null],
      );
      if (input.role === 'student') {
        await db.query(
          `insert into projexa.student_academics(
             profile_id, enrollment, roll_number, department, academic_session_id, semester, batch, division
           ) values($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            input.id,
            input.enrollment,
            input.rollNumber ?? null,
            input.department,
            input.academicSessionId ?? null,
            input.semester ?? null,
            input.batch ?? null,
            input.division ?? null,
          ],
        );
      }
      const created = await db.query(`${PROFILE_SELECT} where p.id = $1`, [res.rows[0].id]);
      return created.rows[0];
    },
    async updateStudentAcademics(profileId, input) {
      await db.query(
        `insert into projexa.student_academics(
           profile_id, enrollment, roll_number, department, academic_session_id, semester, batch, division
         ) values($1, $2, $3, $4, $5, $6, $7, $8)
         on conflict (profile_id) do update set
           enrollment = excluded.enrollment,
           roll_number = excluded.roll_number,
           department = excluded.department,
           academic_session_id = excluded.academic_session_id,
           semester = excluded.semester,
           batch = excluded.batch,
           division = excluded.division,
           updated_at = now()`,
        [
          profileId,
          input.enrollment,
          input.rollNumber ?? null,
          input.department,
          input.academicSessionId ?? null,
          input.semester ?? null,
          input.batch ?? null,
          input.division ?? null,
        ],
      );
      const updated = await db.query(`${PROFILE_SELECT} where p.id = $1`, [profileId]);
      return updated.rows[0];
    },
    async updateStatus(profileId, status) {
      await db.query(`update projexa.profiles set status = $2, updated_at = now() where id = $1`, [profileId, status]);
    },
    async audit(actorId, targetId, action, reason = null, metadata = {}) {
      await db.query(
        `insert into projexa.audit_events(actor_id, target_id, action, reason, metadata)
         values($1, $2, $3, $4, $5::jsonb)`,
        [actorId, targetId, action, reason, JSON.stringify(metadata)],
      );
    },
    async notify(payload) {
      return notify(db, payload);
    },
  };
}

export function createAccountRepository(pool) {
  return {
    async transaction(fn) {
      const client = await pool.connect();
      try {
        await client.query('begin');
        const result = await fn(mapStore(client));
        await client.query('commit');
        return result;
      } catch (err) {
        await client.query('rollback');
        throw err;
      } finally {
        client.release();
      }
    },
    async session(tokenDigest) {
      const res = await pool.query(
        `select
          p.id,
          p.email,
          p.full_name as "fullName",
          p.role,
          p.status,
          p.must_change_password as "mustChangePassword",
          p.temporary_until as "temporaryUntil",
          p.created_at as "createdAt",
          sa.enrollment,
          sa.roll_number as "rollNumber",
          sa.department,
          sa.academic_session_id as "academicSessionId",
          s.label as "academicSession",
          s.academic_year as "academicYear",
          coalesce(sa.semester, s.semester) as "semester",
          sa.batch
         from projexa.web_sessions ws
         join projexa.profiles p on p.id = ws.profile_id
         left join projexa.student_academics sa on sa.profile_id = p.id
         left join projexa.academic_sessions s on s.id = sa.academic_session_id
         where ws.token_digest = $1 and ws.expires_at > now()`,
        [tokenDigest],
      );
      return res.rows[0] ?? null;
    },
    async removeSession(tokenDigest) {
      await pool.query(`delete from projexa.web_sessions where token_digest = $1`, [tokenDigest]);
    },
    async listUsers({ search = '', role = '', status = '', sessionId = '', department = '', page = 1, pageSize = 20 } = {}) {
      const offset = (Math.max(1, page) - 1) * pageSize;
      const like = search ? `%${search.trim().toLowerCase()}%` : '';
      const dept = department ? department.trim().toLowerCase() : '';
      const where = `
        where ($1 = '' or lower(p.full_name) like $1 or lower(p.email) like $1 or lower(coalesce(sa.enrollment, '')) like $1 or lower(coalesce(sa.roll_number, '')) like $1)
          and ($2 = '' or p.role::text = $2)
          and ($3 = '' or p.status::text = $3)
          and ($4 = '' or sa.academic_session_id::text = $4)
          and ($5 = '' or lower(coalesce(sa.department, p.department, '')) = $5)
      `;
      const [rowsRes, countRes] = await Promise.all([
        pool.query(
          `${PROFILE_SELECT} ${where} order by p.created_at desc, p.id desc limit $6 offset $7`,
          [like, role, status, sessionId, dept, pageSize, offset],
        ),
        pool.query(
          `select count(*)::int as total from projexa.profiles p left join projexa.student_academics sa on sa.profile_id = p.id ${where}`,
          [like, role, status, sessionId, dept],
        ),
      ]);
      const total = countRes.rows[0]?.total ?? 0;
      return {
        users: rowsRes.rows.map(({ temporaryUntil: _tu, ...u }) => u),
        total,
        page: Math.max(1, page),
        pageSize,
        hasNext: offset + rowsRes.rows.length < total,
      };
    },
    async listSessions() {
      const res = await pool.query(
        `select
          id,
          code,
          label,
          academic_year as "academicYear",
          semester,
          department,
          eligible_batches as "eligibleBatches",
          state,
          (state = 'active' and projexa.institution_date() between starts_on and ends_on) as open
         from projexa.academic_sessions
         order by starts_on desc, code`,
      );
      return res.rows;
    },
    async listAudit(limit = 100) {
      const res = await pool.query(
        `select
          e.id,
          e.action,
          e.reason,
          e.created_at as "createdAt",
          a.full_name as "actorName",
          t.full_name as "targetName"
         from projexa.audit_events e
         left join projexa.profiles a on a.id = e.actor_id
         left join projexa.profiles t on t.id = e.target_id
         order by e.created_at desc, e.id desc
         limit $1`,
        [limit],
      );
      return res.rows;
    },
  };
}
