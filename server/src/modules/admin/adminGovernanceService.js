import { requireAdmin } from '../accounts/authorization.js';
import { ApiError, field, optionalText, uuidParam } from '../accounts/validation.js';
import { recordAuditEvent } from '../audit/auditHelper.js';

const invalid = (msg) => new ApiError(400, 'VALIDATION_ERROR', msg);
const conflict = (msg) => new ApiError(409, 'CONFLICT', msg);
const notFound = (msg) => new ApiError(404, 'NOT_FOUND', msg);

function normalizeStringList(raw, label, { uppercase = false, max = 30 } = {}) {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw invalid(`Select at least one ${label.toLowerCase()}.`);
  }
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    if (typeof item !== 'string') throw invalid(`${label} entries must be text.`);
    let clean = item.trim();
    if (!clean) continue;
    if (/[<>]/.test(clean)) throw invalid(`${label} cannot contain angle brackets.`);
    if (uppercase) clean = clean.toUpperCase();
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(clean);
    }
  }
  if (out.length === 0 || out.length > max) {
    throw invalid(`Provide between 1 and ${max} ${label.toLowerCase()}.`);
  }
  return out;
}

function normalizeDate(raw, label) {
  const clean = typeof raw === 'string' ? raw.trim() : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    throw invalid(`${label} must use YYYY-MM-DD format.`);
  }
  return clean;
}

function groupsOverlap(aDepts, aBatches, aSems, bDepts, bBatches, bSems) {
  const dA = new Set(aDepts.map((x) => x.trim().toLowerCase()));
  const bA = new Set(aBatches.map((x) => x.trim().toUpperCase()));
  const sA = new Set(aSems.map((x) => x.trim().toLowerCase()));
  const deptHit = bDepts.some((x) => dA.has(x.trim().toLowerCase()));
  const batchHit = bBatches.some((x) => bA.has(x.trim().toUpperCase()));
  const semHit = sA.size === 0 || bSems.length === 0 || bSems.some((x) => sA.has(x.trim().toLowerCase()));
  return deptHit && batchHit && semHit;
}

export function createAdminGovernanceService(pool) {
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

  async function findActiveSessionConflicts(db, excludeSessionId, depts, batches, sems) {
    const activeRes = await db.query(
      `select id, code, label, department, semester, eligible_batches as "eligibleBatches",
              eligible_departments as "eligibleDepartments", eligible_semesters as "eligibleSemesters"
       from projexa.academic_sessions
       where state = 'active' and ($1::uuid is null or id <> $1::uuid)`,
      [excludeSessionId ?? null],
    );
    const conflicts = [];
    for (const s of activeRes.rows) {
      const sDepts = s.eligibleDepartments?.length ? s.eligibleDepartments : [s.department];
      const sSems = s.eligibleSemesters?.length ? s.eligibleSemesters : [s.semester];
      if (groupsOverlap(depts, batches, sems, sDepts, s.eligibleBatches ?? [], sSems)) {
        conflicts.push({ id: s.id, code: s.code, label: s.label });
      }
    }
    return conflicts;
  }

  async function computeSessionClosure(db, sessionId) {
    const sRes = await db.query(
      `select
         id, code, label, academic_year as "academicYear", semester, department,
         eligible_batches as "eligibleBatches",
         eligible_departments as "eligibleDepartments",
         eligible_semesters as "eligibleSemesters",
         state::text as state,
         starts_on::text as "startsOn",
         ends_on::text as "endsOn",
         archived_at::text as "archivedAt",
         archive_reason as "archiveReason"
       from projexa.academic_sessions
       where id = $1`,
      [sessionId],
    );
    const session = sRes.rows[0];
    if (!session) throw notFound('Academic session not found.');

    const countsRes = await db.query(
      `select
         (select count(*)::int from projexa.teams where session_id = $1 and state <> 'rejected') as "teamCount",
         (select count(*)::int from projexa.teams where session_id = $1 and state = 'forming') as "formingTeams",
         (select count(*)::int from projexa.projects p join projexa.teams t on t.id = p.team_id where t.session_id = $1 and p.state = 'approved') as "approvedProjects",
         (select count(*)::int from projexa.projects p join projexa.teams t on t.id = p.team_id where t.session_id = $1 and p.state = 'awaiting_review') as "pendingProjectReviews",
         (select count(*)::int from projexa.project_modifications pm join projexa.projects p on p.id = pm.project_id join projexa.teams t on t.id = p.team_id where t.session_id = $1 and pm.state = 'awaiting_review') as "pendingProjectModifications",
         (select count(*)::int from projexa.task_proposals tp join projexa.projects p on p.id = tp.project_id join projexa.teams t on t.id = p.team_id where t.session_id = $1 and tp.state = 'submitted') as "pendingTaskProposals",
         (select count(*)::int from projexa.official_tasks ot join projexa.projects p on p.id = ot.project_id join projexa.teams t on t.id = p.team_id where t.session_id = $1 and ot.state = 'in_review') as "pendingTaskCompletions",
         (select count(*)::int from projexa.evidence_items ei join projexa.projects p on p.id = ei.project_id join projexa.teams t on t.id = p.team_id where t.session_id = $1 and ei.state = 'submitted') as "pendingEvidenceReviews",
         (select count(*)::int from projexa.meeting_requests mr join projexa.teams t on t.id = mr.team_id where t.session_id = $1 and mr.state = 'pending') as "unresolvedMeetingRequests",
         (select count(*)::int from projexa.attendance_correction_requests acr join projexa.meetings mt on mt.id = acr.meeting_id join projexa.teams t on t.id = mt.team_id where t.session_id = $1 and acr.state = 'pending') as "pendingAttendanceCorrections",
         (select count(*)::int from projexa.final_submissions fs where fs.session_id = $1 and fs.state = 'submitted') as "pendingFinalSubmissions",
         (select count(*)::int from projexa.final_submissions fs where fs.session_id = $1 and fs.state = 'approved') as "approvedFinalSubmissions",
         (select count(*)::int from projexa.team_invitations ti where ti.session_id = $1 and ti.state = 'pending' and ti.expires_at > now()) as "activeInvitations"`,
      [sessionId],
    );
    const c = countsRes.rows[0];
    const blockers = [];
    if (session.state === 'closed') blockers.push('Session is already archived.');
    if (session.state !== 'active') blockers.push('Only active sessions can be archived.');
    if (c.pendingProjectReviews > 0) blockers.push(`${c.pendingProjectReviews} project proposal review(s) pending.`);
    if (c.pendingProjectModifications > 0) blockers.push(`${c.pendingProjectModifications} project modification review(s) pending.`);
    if (c.pendingTaskProposals > 0) blockers.push(`${c.pendingTaskProposals} task proposal review(s) pending.`);
    if (c.pendingTaskCompletions > 0) blockers.push(`${c.pendingTaskCompletions} task completion review(s) pending.`);
    if (c.pendingEvidenceReviews > 0) blockers.push(`${c.pendingEvidenceReviews} evidence review(s) pending.`);
    if (c.unresolvedMeetingRequests > 0) blockers.push(`${c.unresolvedMeetingRequests} unresolved meeting request(s).`);
    if (c.pendingAttendanceCorrections > 0) blockers.push(`${c.pendingAttendanceCorrections} attendance correction(s) pending.`);
    if (c.pendingFinalSubmissions > 0) blockers.push(`${c.pendingFinalSubmissions} final submission review(s) pending.`);
    if (c.activeInvitations > 0) blockers.push(`${c.activeInvitations} active team invitation(s) pending response.`);

    return {
      session,
      ...c,
      blockers,
      canArchive: blockers.length === 0,
    };
  }

  return {
    async listClassifications(actor) {
      if (!actor) throw new ApiError(401, 'UNAUTHORIZED', 'Sign in first.');
      const [depts, batches, sems] = await Promise.all([
        pool.query(
          `select id, code, name, is_active as "isActive", created_at::text as "createdAt"
           from projexa.academic_departments
           order by is_active desc, name asc`,
        ),
        pool.query(
          `select id, code, label, is_active as "isActive", created_at::text as "createdAt"
           from projexa.academic_batches
           order by is_active desc, code asc`,
        ),
        pool.query(
          `select id, code, label, department_code as "departmentCode", is_active as "isActive", created_at::text as "createdAt"
           from projexa.academic_semesters
           order by is_active desc, label asc`,
        ),
      ]);
      return {
        departments: depts.rows,
        batches: batches.rows,
        semesters: sems.rows,
      };
    },

    async createDepartment(actor, body = {}) {
      requireAdmin(actor);
      const name = field(body.name, 'Department name', 2, 100);
      const code = field(body.code || name.toUpperCase().replace(/[^A-Z0-9]+/g, '_'), 'Department code', 2, 40).toUpperCase();
      return withTx(async (db) => {
        const dup = await db.query(
          `select id from projexa.academic_departments where lower(code) = lower($1) or lower(name) = lower($2)`,
          [code, name],
        );
        if (dup.rows[0]) throw conflict('A department with this code or name already exists.');
        const res = await db.query(
          `insert into projexa.academic_departments (code, name, created_by)
           values ($1, $2, $3)
           returning id, code, name, is_active as "isActive", created_at::text as "createdAt"`,
          [code, name, actor.id],
        );
        await recordAuditEvent(db, {
          actorId: actor.id,
          action: 'ADMIN_DEPARTMENT_CREATED',
          entityType: 'department',
          entityId: res.rows[0].id,
          details: { code, name },
        });
        return res.rows[0];
      });
    },

    async updateDepartment(actor, idRaw, body = {}) {
      requireAdmin(actor);
      const id = uuidParam(idRaw, 'Department ID');
      return withTx(async (db) => {
        const curRes = await db.query(`select * from projexa.academic_departments where id = $1 for update`, [id]);
        const cur = curRes.rows[0];
        if (!cur) throw notFound('Department not found.');
        const nextName = body.name !== undefined ? field(body.name, 'Department name', 2, 100) : cur.name;
        const nextActive = body.isActive !== undefined ? Boolean(body.isActive) : cur.is_active;

        if (!nextActive && cur.is_active) {
          const activeUse = await db.query(
            `select count(*)::int as cnt
             from projexa.academic_sessions
             where state = 'active' and (
               lower(btrim(department)) = lower(btrim($1))
               or exists (select 1 from unnest(eligible_departments) d where lower(btrim(d)) = lower(btrim($1)))
             )`,
            [cur.name],
          );
          if (activeUse.rows[0].cnt > 0) {
            throw conflict('Cannot deactivate a department while it is configured in an active academic session.');
          }
        }

        const res = await db.query(
          `update projexa.academic_departments
           set name = $2, is_active = $3, updated_at = now()
           where id = $1
           returning id, code, name, is_active as "isActive", created_at::text as "createdAt"`,
          [id, nextName, nextActive],
        );
        await recordAuditEvent(db, {
          actorId: actor.id,
          action: 'ADMIN_DEPARTMENT_UPDATED',
          entityType: 'department',
          entityId: id,
          details: { code: cur.code, name: nextName, isActive: nextActive },
        });
        return res.rows[0];
      });
    },

    async createBatch(actor, body = {}) {
      requireAdmin(actor);
      const code = field(body.code, 'Batch code', 2, 30).toUpperCase();
      const label = field(body.label || code, 'Batch label', 2, 60);
      return withTx(async (db) => {
        const dup = await db.query(
          `select id from projexa.academic_batches where upper(code) = upper($1) or lower(btrim(label)) = lower(btrim($2))`,
          [code, label],
        );
        if (dup.rows[0]) throw conflict('A batch with this code or label already exists.');
        const res = await db.query(
          `insert into projexa.academic_batches (code, label, created_by)
           values ($1, $2, $3)
           returning id, code, label, is_active as "isActive", created_at::text as "createdAt"`,
          [code, label, actor.id],
        );
        await recordAuditEvent(db, {
          actorId: actor.id,
          action: 'ADMIN_BATCH_CREATED',
          entityType: 'batch',
          entityId: res.rows[0].id,
          details: { code, label },
        });
        return res.rows[0];
      });
    },

    async updateBatch(actor, idRaw, body = {}) {
      requireAdmin(actor);
      const id = uuidParam(idRaw, 'Batch ID');
      return withTx(async (db) => {
        const curRes = await db.query(`select * from projexa.academic_batches where id = $1 for update`, [id]);
        const cur = curRes.rows[0];
        if (!cur) throw notFound('Batch not found.');
        const nextLabel = body.label !== undefined ? field(body.label, 'Batch label', 2, 60) : cur.label;
        const nextActive = body.isActive !== undefined ? Boolean(body.isActive) : cur.is_active;

        if (!nextActive && cur.is_active) {
          const activeUse = await db.query(
            `select count(*)::int as cnt from projexa.academic_sessions where state = 'active' and $1 = any(eligible_batches)`,
            [cur.code],
          );
          if (activeUse.rows[0].cnt > 0) {
            throw conflict('Cannot deactivate a batch while it is configured in an active academic session.');
          }
        }

        const res = await db.query(
          `update projexa.academic_batches
           set label = $2, is_active = $3, updated_at = now()
           where id = $1
           returning id, code, label, is_active as "isActive", created_at::text as "createdAt"`,
          [id, nextLabel, nextActive],
        );
        await recordAuditEvent(db, {
          actorId: actor.id,
          action: 'ADMIN_BATCH_UPDATED',
          entityType: 'batch',
          entityId: id,
          details: { code: cur.code, label: nextLabel, isActive: nextActive },
        });
        return res.rows[0];
      });
    },

    async createSemester(actor, body = {}) {
      requireAdmin(actor);
      const label = field(body.label, 'Semester label', 1, 40);
      const code = field(body.code || label.toUpperCase().replace(/[^A-Z0-9]+/g, '_'), 'Semester code', 1, 40).toUpperCase();
      const departmentCode = optionalText(body.departmentCode, 'Department code', 40).toUpperCase() || null;
      return withTx(async (db) => {
        const dup = await db.query(
          `select id from projexa.academic_semesters where upper(code) = upper($1) or lower(btrim(label)) = lower(btrim($2))`,
          [code, label],
        );
        if (dup.rows[0]) throw conflict('A semester with this code or label already exists.');
        const res = await db.query(
          `insert into projexa.academic_semesters (code, label, department_code, created_by)
           values ($1, $2, $3, $4)
           returning id, code, label, department_code as "departmentCode", is_active as "isActive", created_at::text as "createdAt"`,
          [code, label, departmentCode, actor.id],
        );
        await recordAuditEvent(db, {
          actorId: actor.id,
          action: 'ADMIN_SEMESTER_CREATED',
          entityType: 'semester',
          entityId: res.rows[0].id,
          details: { code, label, departmentCode },
        });
        return res.rows[0];
      });
    },

    async updateSemester(actor, idRaw, body = {}) {
      requireAdmin(actor);
      const id = uuidParam(idRaw, 'Semester ID');
      return withTx(async (db) => {
        const curRes = await db.query(`select * from projexa.academic_semesters where id = $1 for update`, [id]);
        const cur = curRes.rows[0];
        if (!cur) throw notFound('Semester not found.');
        const nextLabel = body.label !== undefined ? field(body.label, 'Semester label', 1, 40) : cur.label;
        const nextActive = body.isActive !== undefined ? Boolean(body.isActive) : cur.is_active;

        const res = await db.query(
          `update projexa.academic_semesters
           set label = $2, is_active = $3, updated_at = now()
           where id = $1
           returning id, code, label, department_code as "departmentCode", is_active as "isActive", created_at::text as "createdAt"`,
          [id, nextLabel, nextActive],
        );
        await recordAuditEvent(db, {
          actorId: actor.id,
          action: 'ADMIN_SEMESTER_UPDATED',
          entityType: 'semester',
          entityId: id,
          details: { code: cur.code, label: nextLabel, isActive: nextActive },
        });
        return res.rows[0];
      });
    },

    async listSessions(actor, query = {}) {
      requireAdmin(actor);
      const search = optionalText(query.search, 'Search', 100).toLowerCase();
      const rawState = optionalText(query.state, 'State', 20).toLowerCase();
      const state = rawState === 'archived' ? 'closed' : rawState;

      const res = await pool.query(
        `select
           s.id,
           s.code,
           s.label,
           s.academic_year as "academicYear",
           s.semester,
           s.department,
           s.eligible_batches as "eligibleBatches",
           case when cardinality(s.eligible_departments) > 0 then s.eligible_departments else array[s.department] end as "eligibleDepartments",
           case when cardinality(s.eligible_semesters) > 0 then s.eligible_semesters else array[s.semester] end as "eligibleSemesters",
           s.state::text as state,
           s.starts_on::text as "startsOn",
           s.ends_on::text as "endsOn",
           s.archived_at::text as "archivedAt",
           s.archive_reason as "archiveReason",
           (select count(*)::int from projexa.student_academics sa join projexa.profiles p on p.id = sa.profile_id where sa.academic_session_id = s.id and p.status = 'active' and projexa.student_matches_session(s, sa.department, sa.batch, sa.semester)) as "eligibleStudents",
           (select count(distinct tm.student_id)::int from projexa.team_memberships tm where tm.session_id = s.id and tm.ended_at is null) as "assignedStudents",
           (select count(distinct t.mentor_id)::int from projexa.teams t where t.session_id = s.id and t.state <> 'rejected') as "mentorCount",
           (select count(*)::int from projexa.teams t where t.session_id = s.id and t.state <> 'rejected') as "teamCount",
           (select count(*)::int from projexa.projects pr join projexa.teams t on t.id = pr.team_id where t.session_id = s.id) as "projectCount",
           (select count(*)::int from projexa.final_submissions fs where fs.session_id = s.id) as "finalSubmissionCount"
         from projexa.academic_sessions s
         where ($1 = '' or strpos(lower(s.code), $1) > 0 or strpos(lower(s.label), $1) > 0 or strpos(lower(s.academic_year), $1) > 0)
           and ($2 = '' or s.state::text = $2)
         order by (s.state = 'active') desc, s.starts_on desc, s.code asc`,
        [search, state],
      );

      return res.rows.map((r) => ({
        ...r,
        statusLabel: r.state === 'closed' ? 'Archived' : r.state === 'active' ? 'Active' : 'Draft',
        unassignedStudents: Math.max(0, r.eligibleStudents - r.assignedStudents),
      }));
    },

    async createSession(actor, body = {}) {
      requireAdmin(actor);
      const code = field(body.code, 'Session code', 2, 40);
      const label = field(body.label, 'Session name', 2, 120);
      const academicYear = field(body.academicYear, 'Academic year', 4, 30);
      const eligibleDepartments = normalizeStringList(
        body.eligibleDepartments ?? (body.department ? [body.department] : []),
        'Eligible department',
      );
      const eligibleBatches = normalizeStringList(body.eligibleBatches, 'Eligible batch', { uppercase: true });
      const eligibleSemesters = normalizeStringList(
        body.eligibleSemesters ?? (body.semester ? [body.semester] : []),
        'Eligible semester',
      );
      const startsOn = normalizeDate(body.startsOn, 'Start date');
      const endsOn = normalizeDate(body.endsOn, 'End date');
      if (startsOn > endsOn) throw invalid('Start date must be on or before end date.');

      const desiredState = body.state === 'active' ? 'active' : 'draft';

      return withTx(async (db) => {
        const dup = await db.query(`select id from projexa.academic_sessions where lower(code) = lower($1)`, [code]);
        if (dup.rows[0]) throw conflict('An academic session with this code already exists.');

        if (desiredState === 'active') {
          const conflicts = await findActiveSessionConflicts(
            db,
            null,
            eligibleDepartments,
            eligibleBatches,
            eligibleSemesters,
          );
          if (conflicts.length > 0) {
            throw conflict(
              `Conflicting active session (${conflicts.map((c) => c.label).join(', ')}) already covers overlapping department, batch, and semester.`,
            );
          }
        }

        const res = await db.query(
          `insert into projexa.academic_sessions (
             code, label, academic_year, semester, department,
             eligible_batches, eligible_departments, eligible_semesters,
             state, starts_on, ends_on
           ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
           returning id, code, label, state::text as state`,
          [
            code,
            label,
            academicYear,
            eligibleSemesters[0],
            eligibleDepartments[0],
            eligibleBatches,
            eligibleDepartments,
            eligibleSemesters,
            desiredState,
            startsOn,
            endsOn,
          ],
        );

        await recordAuditEvent(db, {
          actorId: actor.id,
          action: 'ADMIN_SESSION_CREATED',
          entityType: 'academic_session',
          entityId: res.rows[0].id,
          details: { code, label, academicYear, state: desiredState, eligibleDepartments, eligibleBatches, eligibleSemesters },
        });
        return res.rows[0];
      });
    },

    async updateSession(actor, sessionIdRaw, body = {}) {
      requireAdmin(actor);
      const sessionId = uuidParam(sessionIdRaw, 'Session ID');

      return withTx(async (db) => {
        const curRes = await db.query(`select * from projexa.academic_sessions where id = $1 for update`, [sessionId]);
        const cur = curRes.rows[0];
        if (!cur) throw notFound('Academic session not found.');
        if (cur.state === 'closed') throw conflict('Archived academic sessions cannot be edited.');

        const label = body.label !== undefined ? field(body.label, 'Session name', 2, 120) : cur.label;
        const academicYear = body.academicYear !== undefined ? field(body.academicYear, 'Academic year', 4, 30) : cur.academic_year;
        const eligibleDepartments = body.eligibleDepartments
          ? normalizeStringList(body.eligibleDepartments, 'Eligible department')
          : cur.eligible_departments?.length
            ? cur.eligible_departments
            : [cur.department];
        const eligibleBatches = body.eligibleBatches
          ? normalizeStringList(body.eligibleBatches, 'Eligible batch', { uppercase: true })
          : cur.eligible_batches;
        const eligibleSemesters = body.eligibleSemesters
          ? normalizeStringList(body.eligibleSemesters, 'Eligible semester')
          : cur.eligible_semesters?.length
            ? cur.eligible_semesters
            : [cur.semester];
        const startsOn = body.startsOn ? normalizeDate(body.startsOn, 'Start date') : cur.starts_on.toISOString().slice(0, 10);
        const endsOn = body.endsOn ? normalizeDate(body.endsOn, 'End date') : cur.ends_on.toISOString().slice(0, 10);
        if (startsOn > endsOn) throw invalid('Start date must be on or before end date.');

        if (cur.state === 'active') {
          const conflicts = await findActiveSessionConflicts(
            db,
            sessionId,
            eligibleDepartments,
            eligibleBatches,
            eligibleSemesters,
          );
          if (conflicts.length > 0) {
            throw conflict(
              `Conflicting active session (${conflicts.map((c) => c.label).join(', ')}) covers overlapping academic groups.`,
            );
          }

          // Prevent removing eligibility for students with active team memberships or pending invitations
          const activeStudentsRes = await db.query(
            `select distinct p.full_name as "fullName", sa.department, sa.batch, coalesce(sa.semester, $2) as semester
             from projexa.profiles p
             join projexa.student_academics sa on sa.profile_id = p.id
             where (
               exists (select 1 from projexa.team_memberships tm where tm.student_id = p.id and tm.session_id = $1 and tm.ended_at is null)
               or exists (select 1 from projexa.team_invitations ti where ti.student_id = p.id and ti.session_id = $1 and ti.state in ('pending', 'accepted') and ti.consumed_at is null)
             )`,
            [sessionId, eligibleSemesters[0]],
          );
          const deptSet = new Set(eligibleDepartments.map((d) => d.toLowerCase()));
          const batchSet = new Set(eligibleBatches.map((b) => b.toUpperCase()));
          const semSet = new Set(eligibleSemesters.map((s) => s.toLowerCase()));
          for (const st of activeStudentsRes.rows) {
            if (
              !deptSet.has((st.department ?? '').trim().toLowerCase()) ||
              (st.batch && !batchSet.has(st.batch.trim().toUpperCase())) ||
              (st.semester && semSet.size > 0 && !semSet.has(st.semester.trim().toLowerCase()))
            ) {
              throw conflict(
                `Cannot remove eligibility covering ${st.fullName}, who has an active team membership or invitation in this session.`,
              );
            }
          }
        }

        await db.query(
          `update projexa.academic_sessions
           set label = $2, academic_year = $3, department = $4, semester = $5,
               eligible_batches = $6, eligible_departments = $7, eligible_semesters = $8,
               starts_on = $9, ends_on = $10, updated_at = now()
           where id = $1`,
          [
            sessionId,
            label,
            academicYear,
            eligibleDepartments[0],
            eligibleSemesters[0],
            eligibleBatches,
            eligibleDepartments,
            eligibleSemesters,
            startsOn,
            endsOn,
          ],
        );

        await recordAuditEvent(db, {
          actorId: actor.id,
          action: 'ADMIN_SESSION_UPDATED',
          entityType: 'academic_session',
          entityId: sessionId,
          details: { label, academicYear, eligibleDepartments, eligibleBatches, eligibleSemesters, startsOn, endsOn },
        });
        return { id: sessionId, updated: true };
      });
    },

    async activateSession(actor, sessionIdRaw) {
      requireAdmin(actor);
      const sessionId = uuidParam(sessionIdRaw, 'Session ID');
      return withTx(async (db) => {
        const curRes = await db.query(`select * from projexa.academic_sessions where id = $1 for update`, [sessionId]);
        const cur = curRes.rows[0];
        if (!cur) throw notFound('Academic session not found.');
        if (cur.state === 'closed') throw conflict('Archived academic sessions cannot be reactivated.');
        if (cur.state === 'active') return { id: sessionId, state: 'active' };

        const depts = cur.eligible_departments?.length ? cur.eligible_departments : [cur.department];
        const sems = cur.eligible_semesters?.length ? cur.eligible_semesters : [cur.semester];
        const conflicts = await findActiveSessionConflicts(db, sessionId, depts, cur.eligible_batches, sems);
        if (conflicts.length > 0) {
          throw conflict(
            `Cannot activate: conflicts with active session(s) ${conflicts.map((c) => c.label).join(', ')}.`,
          );
        }

        await db.query(`update projexa.academic_sessions set state = 'active', updated_at = now() where id = $1`, [sessionId]);
        await recordAuditEvent(db, {
          actorId: actor.id,
          action: 'ADMIN_SESSION_ACTIVATED',
          entityType: 'academic_session',
          entityId: sessionId,
          details: { code: cur.code, label: cur.label },
        });
        return { id: sessionId, state: 'active' };
      });
    },

    async previewEligibility(actor, sessionIdRaw, body = {}) {
      requireAdmin(actor);
      const sessionId = uuidParam(sessionIdRaw, 'Session ID');
      const sRes = await pool.query(`select * from projexa.academic_sessions where id = $1`, [sessionId]);
      const cur = sRes.rows[0];
      if (!cur) throw notFound('Academic session not found.');

      const depts = body.eligibleDepartments
        ? normalizeStringList(body.eligibleDepartments, 'Eligible department')
        : cur.eligible_departments?.length
          ? cur.eligible_departments
          : [cur.department];
      const batches = body.eligibleBatches
        ? normalizeStringList(body.eligibleBatches, 'Eligible batch', { uppercase: true })
        : cur.eligible_batches;
      const sems = body.eligibleSemesters
        ? normalizeStringList(body.eligibleSemesters, 'Eligible semester')
        : cur.eligible_semesters?.length
          ? cur.eligible_semesters
          : [cur.semester];

      const conflicts = await findActiveSessionConflicts(pool, sessionId, depts, batches, sems);

      const studentsRes = await pool.query(
        `select
           p.id,
           p.full_name as "fullName",
           p.status::text as status,
           sa.enrollment,
           sa.department,
           sa.batch,
           coalesce(sa.semester, $2) as semester,
           sa.academic_session_id as "sessionId",
           exists (
             select 1 from projexa.team_memberships tm
             where tm.student_id = p.id and tm.session_id = $1 and tm.ended_at is null
           ) as "onTeam",
           exists (
             select 1 from projexa.team_invitations ti
             where ti.student_id = p.id and ti.session_id = $1 and ti.state in ('pending', 'accepted') and ti.consumed_at is null
           ) as "hasInvitation"
         from projexa.profiles p
         join projexa.student_academics sa on sa.profile_id = p.id
         where p.role = 'student'`,
        [sessionId, sems[0]],
      );

      const deptSet = new Set(depts.map((d) => d.trim().toLowerCase()));
      const batchSet = new Set(batches.map((b) => b.trim().toUpperCase()));
      const semSet = new Set(sems.map((s) => s.trim().toLowerCase()));

      let totalMatching = 0;
      let eligible = 0;
      let alreadyAssigned = 0;
      let unassigned = 0;
      let restricted = 0;

      for (const st of studentsRes.rows) {
        const matchesGroup =
          st.status === 'active' &&
          deptSet.has((st.department ?? '').trim().toLowerCase()) &&
          (!st.batch || batchSet.has(st.batch.trim().toUpperCase())) &&
          (semSet.size === 0 || !st.semester || semSet.has(st.semester.trim().toLowerCase()));
        if (matchesGroup && st.sessionId === sessionId) {
          totalMatching += 1;
          if (st.onTeam) {
            alreadyAssigned += 1;
          } else if (st.hasInvitation) {
            restricted += 1;
          } else {
            eligible += 1;
            unassigned += 1;
          }
        } else if (st.onTeam || st.hasInvitation) {
          restricted += 1;
        }
      }

      return {
        sessionId,
        totalMatching,
        eligible,
        alreadyAssigned,
        unassigned,
        restricted,
        conflictingSessions: conflicts,
      };
    },

    async getClosurePreview(actor, sessionIdRaw) {
      requireAdmin(actor);
      const sessionId = uuidParam(sessionIdRaw, 'Session ID');
      return computeSessionClosure(pool, sessionId);
    },

    async archiveSession(actor, sessionIdRaw, body = {}) {
      requireAdmin(actor);
      const sessionId = uuidParam(sessionIdRaw, 'Session ID');
      const reason = field(body.reason, 'Archival reason', 3, 500);

      return withTx(async (db) => {
        await db.query(`select id from projexa.academic_sessions where id = $1 for update`, [sessionId]);
        const preview = await computeSessionClosure(db, sessionId);
        if (!preview.canArchive) {
          throw conflict(`Cannot archive session: ${preview.blockers.join(' ')}`);
        }

        await db.query(
          `update projexa.academic_sessions
           set state = 'closed', archived_at = now(), archived_by = $2, archive_reason = $3, updated_at = now()
           where id = $1`,
          [sessionId, actor.id, reason],
        );

        await recordAuditEvent(db, {
          actorId: actor.id,
          action: 'ADMIN_SESSION_ARCHIVED',
          entityType: 'academic_session',
          entityId: sessionId,
          details: { code: preview.session.code, label: preview.session.label, reason },
        });
        return { id: sessionId, state: 'closed', archived: true };
      });
    },
  };
}
