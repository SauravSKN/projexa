import { randomUUID } from 'node:crypto';
import { requireAdmin, requireMentor, requireStudent } from '../accounts/authorization.js';
import { ApiError, field, optionalText, uuidParam } from '../accounts/validation.js';
import { recordAuditEvent } from '../audit/auditHelper.js';
import { notify, notifyMany } from '../notifications/notificationService.js';
import {
  DOCUMENT_MAX_ATTACHMENTS,
  PROPOSAL_FIELDS,
  computeSimilarTitles,
  normalizeProposal,
  reviewDecisionInput,
  revisionOf,
  validateDocumentUpload,
} from './projectValidation.js';

const invalid = (msg) => new ApiError(400, 'VALIDATION_ERROR', msg);
const conflict = (msg) => new ApiError(409, 'CONFLICT', msg);
const notFound = (msg) => new ApiError(404, 'NOT_FOUND', msg);
const forbidden = (msg) => new ApiError(403, 'FORBIDDEN', msg);

async function nextProjectCode(db) {
  const res = await db.query(`select count(*)::int as n from projexa.projects where project_code is not null`);
  let seq = (res.rows[0]?.n ?? 0) + 1;
  while (seq < 10000) {
    const candidate = `PRJ-${String(seq).padStart(2, '0')}`;
    const clash = await db.query(`select 1 from projexa.projects where project_code = $1`, [candidate]);
    if (clash.rows.length === 0) return candidate;
    seq += 1;
  }
  throw conflict('Unable to allocate project identifier.');
}

async function getTeamReadiness(db, teamId) {
  const tRes = await db.query(
    `select t.*, s.state::text as session_state, s.label as session_label, s.department,
            m.full_name as mentor_name, m.email as mentor_email
     from projexa.teams t
     join projexa.academic_sessions s on s.id = t.session_id
     join projexa.profiles m on m.id = t.mentor_id
     where t.id = $1`,
    [teamId],
  );
  const team = tRes.rows[0];
  if (!team) return null;
  const memRes = await db.query(
    `select tm.student_id, p.full_name, sa.enrollment
     from projexa.team_memberships tm
     join projexa.profiles p on p.id = tm.student_id
     left join projexa.student_academics sa on sa.profile_id = p.id
     where tm.team_id = $1 and tm.ended_at is null
     order by tm.slot asc`,
    [teamId],
  );
  const members = memRes.rows;
  const blockers = [];
  if (team.state !== 'approved') blockers.push('Team must be finalized by the mentor.');
  if (members.length < 2) blockers.push('Team must have at least 2 active members.');
  if (members.length > 4) blockers.push('Team cannot exceed 4 active members.');
  if (!team.leader_id || !members.some((m) => m.student_id === team.leader_id)) {
    blockers.push('Team must have an appointed active Team Leader.');
  }
  if (team.session_state !== 'active') blockers.push('Academic session is not active.');
  return {
    team,
    members,
    memberCount: members.length,
    isReady: blockers.length === 0,
    blockers,
  };
}

async function computeSessionSimilarity(db, sessionId, excludeProjectId, title) {
  if (!title || typeof title !== 'string' || !title.trim()) return [];
  const res = await db.query(
    `select
       p.id as "projectId",
       p.project_code as "projectCode",
       coalesce(av.proposal->>'title', pv.proposal->>'title', p.title, '') as title
     from projexa.projects p
     join projexa.teams t on t.id = p.team_id
     left join projexa.project_versions av on av.id = p.approved_version_id
     left join projexa.project_versions pv on pv.id = p.pending_version_id
     where t.session_id = $1
       and ($2::uuid is null or p.id <> $2::uuid)`,
    [sessionId, excludeProjectId],
  );
  return computeSimilarTitles(title, res.rows);
}

async function buildProjectDetail(db, projectRow, { role, includeSimilarity = true } = {}) {
  const [draftRes, draftFilesRes, versionsRes, modRes, actRes] = await Promise.all([
    db.query(
      `select d.revision, d.proposal, d.updated_at::text as "updatedAt", u.full_name as "updatedByName"
       from projexa.project_drafts d
       join projexa.profiles u on u.id = d.updated_by
       where d.project_id = $1`,
      [projectRow.id],
    ),
    db.query(
      `select doc.id, doc.filename, doc.content_type as "contentType", doc.bytes, doc.created_at::text as "createdAt"
       from projexa.project_draft_files df
       join projexa.project_documents doc on doc.id = df.document_id
       where df.project_id = $1 and doc.state = 'ready'
       order by doc.created_at asc`,
      [projectRow.id],
    ),
    db.query(
      `select
         v.id,
         v.number,
         v.modification_id as "modificationId",
         v.proposal,
         v.similar_topics as "similarTopics",
         v.group_number as "groupNumber",
         v.team_context as "teamContext",
         s.full_name as "submittedByName",
         v.submitted_at::text as "submittedAt",
         r.decision,
         r.feedback,
         r.reviewed_at::text as "reviewedAt",
         rev.full_name as "reviewerName"
       from projexa.project_versions v
       join projexa.profiles s on s.id = v.submitted_by
       left join projexa.project_reviews r on r.version_id = v.id
       left join projexa.profiles rev on rev.id = r.reviewer_id
       where v.project_id = $1
       order by v.number desc`,
      [projectRow.id],
    ),
    db.query(
      `select
         pm.id,
         pm.base_version_id as "baseVersionId",
         pm.reason,
         pm.state,
         pm.revision,
         pm.proposed_proposal as "proposedProposal",
         pm.changed_fields as "changedFields",
         o.full_name as "openedByName",
         sub.full_name as "submittedByName",
         pm.submitted_at::text as "submittedAt",
         rev.full_name as "reviewedByName",
         pm.review_feedback as "reviewFeedback",
         pm.reviewed_at::text as "reviewedAt",
         pm.opened_at::text as "openedAt",
         pm.resolved_at::text as "resolvedAt"
       from projexa.project_modifications pm
       join projexa.profiles o on o.id = pm.opened_by
       left join projexa.profiles sub on sub.id = pm.submitted_by
       left join projexa.profiles rev on rev.id = pm.reviewed_by
       where pm.project_id = $1
       order by pm.opened_at desc`,
      [projectRow.id],
    ),
    db.query(
      `select we.id::text as id, we.kind, we.summary, a.full_name as "actorName", we.created_at::text as "createdAt"
       from projexa.workflow_events we
       left join projexa.profiles a on a.id = we.actor_id
       where we.project_id = $1
       order by we.created_at desc, we.id desc
       limit 30`,
      [projectRow.id],
    ),
  ]);

  const versionFilesRes = await db.query(
    `select vf.version_id as "versionId", doc.id, doc.filename, doc.content_type as "contentType", doc.bytes
     from projexa.project_version_files vf
     join projexa.project_documents doc on doc.id = vf.document_id
     where vf.project_id = $1
     order by doc.created_at asc`,
    [projectRow.id],
  );

  const filesByVersion = new Map();
  for (const f of versionFilesRes.rows) {
    const arr = filesByVersion.get(f.versionId) ?? [];
    arr.push({
      id: f.id,
      filename: f.filename,
      contentType: f.contentType,
      bytes: f.bytes,
      downloadUrl: `/api/v1/projects/${projectRow.id}/documents/${f.id}`,
    });
    filesByVersion.set(f.versionId, arr);
  }

  const versions = versionsRes.rows.map((v) => ({
    ...v,
    isApproved: projectRow.approved_version_id === v.id,
    isPending: projectRow.pending_version_id === v.id,
    attachments: filesByVersion.get(v.id) ?? [],
  }));

  const draft = draftRes.rows[0]
    ? {
        ...draftRes.rows[0],
        attachments: draftFilesRes.rows.map((f) => ({
          ...f,
          downloadUrl: `/api/v1/projects/${projectRow.id}/documents/${f.id}`,
        })),
      }
    : null;

  const approvedVersion = versions.find((v) => v.id === projectRow.approved_version_id) ?? null;
  const pendingVersion = versions.find((v) => v.id === projectRow.pending_version_id) ?? null;
  const openModification =
    modRes.rows.find((m) => m.id === projectRow.open_modification_id) ??
    modRes.rows.find((m) => ['draft', 'awaiting_review', 'corrections'].includes(m.state)) ??
    null;

  let similarity = [];
  if (includeSimilarity) {
    const titleToCheck = pendingVersion?.proposal?.title || draft?.proposal?.title || approvedVersion?.proposal?.title || '';
    similarity = await computeSessionSimilarity(db, projectRow.session_id, projectRow.id, titleToCheck);
  }

  return {
    id: projectRow.id,
    projectCode: projectRow.project_code,
    teamId: projectRow.team_id,
    teamName: projectRow.team_name,
    groupNumber: projectRow.group_number,
    department: projectRow.department,
    sessionId: projectRow.session_id,
    sessionLabel: projectRow.session_label,
    mentorName: projectRow.mentor_name,
    mentorEmail: projectRow.mentor_email,
    state: projectRow.state,
    title: approvedVersion?.proposal?.title || pendingVersion?.proposal?.title || draft?.proposal?.title || projectRow.title || '',
    approvedVersionId: projectRow.approved_version_id,
    pendingVersionId: projectRow.pending_version_id,
    openModificationId: projectRow.open_modification_id,
    createdAt: projectRow.created_at,
    updatedAt: projectRow.updated_at,
    draft: role === 'student' || projectRow.state !== 'approved' ? draft : null,
    approvedVersion,
    pendingVersion,
    versions,
    openModification,
    modificationHistory: modRes.rows,
    similarity,
    activity: actRes.rows,
  };
}

export function createProjectService(pool, storage = null) {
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

  async function requireProjectAccess(db, actor, projectId) {
    const pId = uuidParam(projectId, 'Project ID');
    const res = await db.query(
      `select p.*, t.name as team_name, t.group_number, t.session_id, t.mentor_id, t.leader_id, t.state as team_state,
              s.label as session_label, s.department, s.state::text as session_state,
              m.full_name as mentor_name, m.email as mentor_email
       from projexa.projects p
       join projexa.teams t on t.id = p.team_id
       join projexa.academic_sessions s on s.id = t.session_id
       join projexa.profiles m on m.id = t.mentor_id
       where p.id = $1`,
      [pId],
    );
    const project = res.rows[0];
    if (!project) throw notFound('Project not found.');
    if (actor.role === 'admin') return project;
    if (actor.role === 'mentor') {
      if (project.mentor_id !== actor.id) throw forbidden('You do not supervise this project.');
      return project;
    }
    if (actor.role === 'student') {
      const mem = await db.query(
        `select 1 from projexa.team_memberships where team_id = $1 and student_id = $2 and ended_at is null`,
        [project.team_id, actor.id],
      );
      if (mem.rows.length === 0) {
        throw forbidden('Project access is restricted to active team members.');
      }
      return project;
    }
    throw forbidden('Access denied.');
  }

  return {
    async getStudentProjectWorkspace(actor) {
      requireStudent(actor, 'Student access is required.');
      const memRes = await pool.query(
        `select tm.team_id
         from projexa.team_memberships tm
         join projexa.teams t on t.id = tm.team_id
         where tm.student_id = $1 and tm.ended_at is null and t.state = 'approved'
         order by tm.joined_at desc
         limit 1`,
        [actor.id],
      );
      const teamId = memRes.rows[0]?.team_id ?? null;
      if (!teamId) {
        return {
          eligible: false,
          isLeader: false,
          readiness: { isReady: false, blockers: ['You must belong to a finalized team before starting a project proposal.'], memberCount: 0 },
          project: null,
        };
      }

      const readiness = await getTeamReadiness(pool, teamId);
      const pRes = await pool.query(
        `select p.*, t.name as team_name, t.group_number, t.session_id, t.mentor_id, t.leader_id, t.state as team_state,
                s.label as session_label, s.department,
                m.full_name as mentor_name, m.email as mentor_email
         from projexa.projects p
         join projexa.teams t on t.id = p.team_id
         join projexa.academic_sessions s on s.id = t.session_id
         join projexa.profiles m on m.id = t.mentor_id
         where p.team_id = $1`,
        [teamId],
      );
      const projectRow = pRes.rows[0] ?? null;
      const project = projectRow ? await buildProjectDetail(pool, projectRow, { role: 'student' }) : null;

      return {
        eligible: readiness.isReady,
        isLeader: readiness.team.leader_id === actor.id,
        team: {
          id: readiness.team.id,
          name: readiness.team.name,
          groupNumber: readiness.team.group_number,
          sessionId: readiness.team.session_id,
          sessionLabel: readiness.team.session_label,
          department: readiness.team.department,
          mentorName: readiness.team.mentor_name,
          mentorEmail: readiness.team.mentor_email,
        },
        readiness: {
          isReady: readiness.isReady,
          blockers: readiness.blockers,
          memberCount: readiness.memberCount,
        },
        project,
      };
    },

    async checkTitleSimilarity(actor, query = {}) {
      requireStudent(actor, 'Student access is required.');
      const title = optionalText(query.title, 'Title', 160);
      const memRes = await pool.query(
        `select t.id as team_id, t.session_id, p.id as project_id
         from projexa.team_memberships tm
         join projexa.teams t on t.id = tm.team_id
         left join projexa.projects p on p.team_id = t.id
         where tm.student_id = $1 and tm.ended_at is null and t.state = 'approved'
         limit 1`,
        [actor.id],
      );
      const ctx = memRes.rows[0];
      if (!ctx) throw forbidden('Active finalized team membership is required.');
      const matches = await computeSessionSimilarity(pool, ctx.session_id, ctx.project_id ?? null, title);
      return { matches };
    },

    async saveStudentDraft(actor, body = {}) {
      requireStudent(actor, 'Student access is required.');
      const proposal = normalizeProposal(body?.proposal ?? body, false);

      return withTx(async (db) => {
        const memRes = await db.query(
          `select tm.team_id
           from projexa.team_memberships tm
           join projexa.teams t on t.id = tm.team_id
           where tm.student_id = $1 and tm.ended_at is null and t.state = 'approved'
           for update of tm`,
          [actor.id],
        );
        const teamId = memRes.rows[0]?.team_id;
        if (!teamId) throw forbidden('Only active members of a finalized team can edit a project proposal.');

        const readiness = await getTeamReadiness(db, teamId);
        const existingRes = await db.query(`select * from projexa.projects where team_id = $1 for update`, [teamId]);
        let project = existingRes.rows[0];

        if (!project) {
          if (!readiness.isReady) {
            throw conflict(readiness.blockers[0] || 'Team does not meet project eligibility requirements.');
          }
          const code = await nextProjectCode(db);
          const pIns = await db.query(
            `insert into projexa.projects(team_id, project_code, title, state, created_by)
             values($1, $2, $3, 'draft', $4)
             returning *`,
            [teamId, code, proposal.title || null, actor.id],
          );
          project = pIns.rows[0];
          await db.query(
            `insert into projexa.project_drafts(project_id, revision, proposal, updated_by)
             values($1, 1, $2::jsonb, $3)`,
            [project.id, JSON.stringify(proposal), actor.id],
          );
          await db.query(
            `insert into projexa.workflow_events(team_id, project_id, actor_id, kind, summary)
             values($1, $2, $3, 'PROJECT_CREATED', $4)`,
            [teamId, project.id, actor.id, `${actor.fullName} started the project proposal draft (${code}).`],
          );
          await recordAuditEvent(db, {
            actorId: actor.id,
            actorRole: actor.role,
            teamId,
            action: 'PROJECT_CREATED',
            metadata: { projectId: project.id, projectCode: code },
          });
        } else {
          if (!['draft', 'corrections', 'rejected'].includes(project.state)) {
            throw conflict('Proposal draft cannot be edited while awaiting review or already approved.');
          }
          const expectedRev = revisionOf(body?.revision);
          const draftRes = await db.query(
            `select * from projexa.project_drafts where project_id = $1 for update`,
            [project.id],
          );
          const draft = draftRes.rows[0];
          if (!draft || draft.revision !== expectedRev) {
            throw conflict('This draft was updated by a teammate. Reload to merge the latest changes before saving.');
          }
          await db.query(
            `update projexa.project_drafts
             set revision = revision + 1, proposal = $2::jsonb, updated_by = $3, updated_at = now()
             where project_id = $1`,
            [project.id, JSON.stringify(proposal), actor.id],
          );
          await db.query(
            `update projexa.projects set title = coalesce(nullif($2, ''), title), updated_at = now() where id = $1`,
            [project.id, proposal.title],
          );
        }

        const fullRow = (
          await db.query(
            `select p.*, t.name as team_name, t.group_number, t.session_id, t.mentor_id, t.leader_id, t.state as team_state,
                    s.label as session_label, s.department,
                    m.full_name as mentor_name, m.email as mentor_email
             from projexa.projects p
             join projexa.teams t on t.id = p.team_id
             join projexa.academic_sessions s on s.id = t.session_id
             join projexa.profiles m on m.id = t.mentor_id
             where p.id = $1`,
            [project.id],
          )
        ).rows[0];
        return buildProjectDetail(db, fullRow, { role: 'student' });
      });
    },

    async uploadDraftDocument(actor, projectId, { buffer, filename, contentType, revision }) {
      requireStudent(actor, 'Only active team students can upload proposal attachments.');
      if (!storage) {
        throw new ApiError(503, 'STORAGE_UNAVAILABLE', 'Private document storage is not configured.');
      }
      const checked = validateDocumentUpload(buffer, filename, contentType);
      const expectedRev = revisionOf(revision);

      const prep = await withTx(async (db) => {
        const project = await requireProjectAccess(db, actor, projectId);
        if (!['draft', 'corrections', 'rejected'].includes(project.state)) {
          throw conflict('Attachments can only be changed while the proposal is editable.');
        }
        const draftRes = await db.query(
          `select revision from projexa.project_drafts where project_id = $1 for update`,
          [project.id],
        );
        if (draftRes.rows[0]?.revision !== expectedRev) {
          throw conflict('Draft has changed. Reload before uploading an attachment.');
        }
        const countRes = await db.query(
          `select count(*)::int as n from projexa.project_draft_files where project_id = $1`,
          [project.id],
        );
        if ((countRes.rows[0]?.n ?? 0) >= DOCUMENT_MAX_ATTACHMENTS) {
          throw conflict(`Attach at most ${DOCUMENT_MAX_ATTACHMENTS} supporting documents per draft.`);
        }
        const key = `projects/${project.id}/${randomUUID()}.${checked.ext}`;
        const docRes = await db.query(
          `insert into projexa.project_documents(project_id, object_key, content_type, bytes, filename, uploaded_by)
           values($1, $2, $3, $4, $5, $6)
           returning id`,
          [project.id, key, checked.contentType, checked.bytes, checked.filename, actor.id],
        );
        return { project, docId: docRes.rows[0].id, key };
      });

      try {
        await storage.put(prep.key, checked.buffer);
        return await withTx(async (db) => {
          const draftRes = await db.query(
            `select revision from projexa.project_drafts where project_id = $1 for update`,
            [prep.project.id],
          );
          if (draftRes.rows[0]?.revision !== expectedRev) {
            throw conflict('Draft was modified during upload. Reload and try again.');
          }
          await db.query(
            `update projexa.project_documents set state = 'ready', ready_at = now() where id = $1`,
            [prep.docId],
          );
          await db.query(
            `insert into projexa.project_draft_files(project_id, document_id) values($1, $2)`,
            [prep.project.id, prep.docId],
          );
          const revRes = await db.query(
            `update projexa.project_drafts
             set revision = revision + 1, updated_by = $2, updated_at = now()
             where project_id = $1
             returning revision`,
            [prep.project.id, actor.id],
          );
          await recordAuditEvent(db, {
            actorId: actor.id,
            actorRole: actor.role,
            teamId: prep.project.team_id,
            action: 'PROJECT_DOCUMENT_UPLOADED',
            metadata: { projectId: prep.project.id, documentId: prep.docId, filename: checked.filename },
          });
          return { id: prep.docId, filename: checked.filename, revision: revRes.rows[0].revision };
        });
      } catch (err) {
        await pool.query(`update projexa.project_documents set state = 'abandoned' where id = $1`, [prep.docId]).catch(() => {});
        throw err;
      }
    },

    async detachDraftDocument(actor, projectId, documentId, body = {}) {
      requireStudent(actor, 'Only active team students can remove draft attachments.');
      const docId = uuidParam(documentId, 'Document ID');
      const expectedRev = revisionOf(body?.revision);

      return withTx(async (db) => {
        const project = await requireProjectAccess(db, actor, projectId);
        if (!['draft', 'corrections', 'rejected'].includes(project.state)) {
          throw conflict('Attachments cannot be removed while awaiting review or approved.');
        }
        const draftRes = await db.query(
          `select revision from projexa.project_drafts where project_id = $1 for update`,
          [project.id],
        );
        if (draftRes.rows[0]?.revision !== expectedRev) {
          throw conflict('Draft has changed. Reload before removing an attachment.');
        }
        const del = await db.query(
          `delete from projexa.project_draft_files where project_id = $1 and document_id = $2`,
          [project.id, docId],
        );
        if (del.rowCount === 0) throw notFound('Draft attachment not found.');
        const revRes = await db.query(
          `update projexa.project_drafts
           set revision = revision + 1, updated_by = $2, updated_at = now()
           where project_id = $1
           returning revision`,
          [project.id, actor.id],
        );
        await recordAuditEvent(db, {
          actorId: actor.id,
          actorRole: actor.role,
          teamId: project.team_id,
          action: 'PROJECT_DOCUMENT_DETACHED',
          metadata: { projectId: project.id, documentId: docId },
        });
        return { removed: true, revision: revRes.rows[0].revision };
      });
    },

    async downloadDocument(actor, projectId, documentId) {
      if (!storage) {
        throw new ApiError(503, 'STORAGE_UNAVAILABLE', 'Private document storage is not configured.');
      }
      const docId = uuidParam(documentId, 'Document ID');
      const project = await requireProjectAccess(pool, actor, projectId);
      const docRes = await pool.query(
        `select d.object_key, d.filename, d.content_type
         from projexa.project_documents d
         where d.project_id = $1 and d.id = $2 and d.state = 'ready'
           and (
             exists (select 1 from projexa.project_version_files vf where vf.project_id = $1 and vf.document_id = d.id)
             or exists (select 1 from projexa.project_draft_files df where df.project_id = $1 and df.document_id = d.id)
           )`,
        [project.id, docId],
      );
      const doc = docRes.rows[0];
      if (!doc) throw notFound('Project document not found.');
      const buffer = await storage.get(doc.object_key);
      return { buffer, filename: doc.filename, contentType: doc.content_type };
    },

    async submitProposal(actor, projectId, body = {}) {
      requireStudent(actor, 'Only the current Team Leader can submit a proposal.');
      const expectedRev = revisionOf(body?.revision);

      return withTx(async (db) => {
        const project = await requireProjectAccess(db, actor, projectId);
        const readiness = await getTeamReadiness(db, project.team_id);
        if (readiness.team.leader_id !== actor.id) {
          throw forbidden('Only the current appointed Team Leader can submit the proposal.');
        }
        if (!readiness.isReady) {
          throw conflict(readiness.blockers[0] || 'Team does not meet submission readiness requirements.');
        }
        if (!['draft', 'corrections', 'rejected'].includes(project.state)) {
          throw conflict('Proposal is already awaiting review or approved.');
        }

        const draftRes = await db.query(
          `select * from projexa.project_drafts where project_id = $1 for update`,
          [project.id],
        );
        const draft = draftRes.rows[0];
        if (!draft || draft.revision !== expectedRev) {
          throw conflict('This draft was modified by a teammate. Reload before submitting.');
        }

        const completeProposal = normalizeProposal(draft.proposal, true);
        const maxNumRes = await db.query(
          `select coalesce(max(number), 0)::int as n from projexa.project_versions where project_id = $1`,
          [project.id],
        );
        const nextNum = (maxNumRes.rows[0]?.n ?? 0) + 1;
        const isResubmission = nextNum > 1;
        const similar = await computeSessionSimilarity(db, project.session_id, project.id, completeProposal.title);

        const verRes = await db.query(
          `insert into projexa.project_versions(
             project_id, number, proposal, similar_topics, group_number, team_context, submitted_by
           )
           values($1, $2, $3::jsonb, $4::jsonb, $5, $6::jsonb, $7)
           returning id`,
          [
            project.id,
            nextNum,
            JSON.stringify(completeProposal),
            JSON.stringify(similar),
            readiness.team.group_number || 'UNASSIGNED',
            JSON.stringify({
              teamId: readiness.team.id,
              teamName: readiness.team.name,
              members: readiness.members.map((m) => ({ id: m.student_id, fullName: m.full_name })),
            }),
            actor.id,
          ],
        );
        const versionId = verRes.rows[0].id;

        await db.query(
          `insert into projexa.project_version_files(project_id, version_id, document_id)
           select project_id, $2, document_id from projexa.project_draft_files where project_id = $1`,
          [project.id, versionId],
        );

        await db.query(
          `update projexa.projects
           set state = 'awaiting_review', pending_version_id = $2, title = $3, updated_at = now()
           where id = $1`,
          [project.id, versionId, completeProposal.title],
        );
        await db.query(
          `update projexa.project_drafts set revision = revision + 1, updated_at = now() where project_id = $1`,
          [project.id],
        );

        const action = isResubmission ? 'PROPOSAL_RESUBMITTED' : 'PROPOSAL_SUBMITTED';
        await db.query(
          `insert into projexa.workflow_events(team_id, project_id, actor_id, kind, summary)
           values($1, $2, $3, $4, $5)`,
          [
            project.team_id,
            project.id,
            actor.id,
            action,
            `${actor.fullName} ${isResubmission ? 'resubmitted' : 'submitted'} proposal v${nextNum}: ${completeProposal.title}.`,
          ],
        );
        await recordAuditEvent(db, {
          actorId: actor.id,
          actorRole: actor.role,
          teamId: project.team_id,
          action,
          metadata: { projectId: project.id, versionId, versionNumber: nextNum },
        });
        await notify(db, {
          recipientId: project.mentor_id,
          eventType: action,
          title: isResubmission ? 'Project proposal resubmitted' : 'New project proposal submitted',
          message: `${readiness.team.name} (${readiness.team.group_number}) submitted "${completeProposal.title}" (v${nextNum}).`,
          entityType: 'project',
          entityId: project.id,
          href: '/mentor/reviews',
          dedupKey: `proposal-submit:${versionId}`,
        });

        return { projectId: project.id, versionId, versionNumber: nextNum, state: 'awaiting_review' };
      });
    },

    async listMentorProjects(actor, query = {}) {
      requireMentor(actor, 'Mentor access is required.');
      const stateFilter = optionalText(query.state, 'State', 30);
      const search = optionalText(query.search, 'Search', 100).toLowerCase();

      const res = await pool.query(
        `select p.*, t.name as team_name, t.group_number, t.session_id, t.mentor_id, t.leader_id, t.state as team_state,
                s.label as session_label, s.department,
                m.full_name as mentor_name, m.email as mentor_email
         from projexa.projects p
         join projexa.teams t on t.id = p.team_id
         join projexa.academic_sessions s on s.id = t.session_id
         join projexa.profiles m on m.id = t.mentor_id
         where t.mentor_id = $1
           and ($2 = '' or p.state = $2)
           and ($3 = '' or strpos(lower(coalesce(p.title, '')), $3) > 0
             or strpos(lower(t.name), $3) > 0
             or strpos(lower(coalesce(p.project_code, '')), $3) > 0)
         order by (p.state = 'awaiting_review' or p.open_modification_id is not null) desc, p.updated_at desc`,
        [actor.id, stateFilter, search],
      );

      const projects = await Promise.all(
        res.rows.map(async (row) => {
          const detail = await buildProjectDetail(pool, row, { role: 'mentor' });
          const readiness = await getTeamReadiness(pool, row.team_id);
          return {
            ...detail,
            readiness: {
              isReady: readiness.isReady,
              blockers: readiness.blockers,
              memberCount: readiness.memberCount,
            },
          };
        }),
      );

      const pendingProposalReviews = projects.filter((p) => p.state === 'awaiting_review').length;
      const pendingModificationReviews = projects.filter(
        (p) => p.openModification && p.openModification.state === 'awaiting_review',
      ).length;

      return {
        items: projects,
        counts: {
          total: projects.length,
          pendingProposalReviews,
          pendingModificationReviews,
          totalPendingReviews: pendingProposalReviews + pendingModificationReviews,
          approved: projects.filter((p) => p.state === 'approved').length,
          corrections: projects.filter((p) => p.state === 'corrections').length,
        },
      };
    },

    async reviewProposal(actor, projectId, body = {}) {
      requireMentor(actor, 'Only mentors can review project proposals.');
      const { decision, feedback } = reviewDecisionInput(body);
      const versionId = uuidParam(body?.versionId, 'Version ID');

      return withTx(async (db) => {
        const project = await requireProjectAccess(db, actor, projectId);
        if (project.state !== 'awaiting_review' || project.pending_version_id !== versionId) {
          throw conflict('This submitted proposal version is no longer awaiting review.');
        }

        const readiness = await getTeamReadiness(db, project.team_id);
        if (decision === 'approved' && !readiness.isReady) {
          throw conflict(`Cannot approve proposal: ${readiness.blockers[0]}`);
        }

        const verRes = await db.query(`select * from projexa.project_versions where id = $1`, [versionId]);
        const version = verRes.rows[0];
        if (!version) throw notFound('Submitted proposal version not found.');

        await db.query(
          `insert into projexa.project_reviews(version_id, reviewer_id, decision, feedback)
           values($1, $2, $3, $4)`,
          [versionId, actor.id, decision, feedback],
        );

        const nextTitle = version.proposal?.title || project.title;
        if (decision === 'approved') {
          await db.query(
            `update projexa.projects
             set state = 'approved', approved_version_id = $2, pending_version_id = null, title = $3, updated_at = now()
             where id = $1`,
            [project.id, versionId, nextTitle],
          );
        } else {
          await db.query(
            `update projexa.projects
             set state = $2, pending_version_id = null, updated_at = now()
             where id = $1`,
            [project.id, decision],
          );
        }

        const eventMap = {
          approved: 'PROPOSAL_APPROVED',
          corrections: 'PROPOSAL_CORRECTIONS_REQUESTED',
          rejected: 'PROPOSAL_REJECTED',
        };
        const eventType = eventMap[decision];

        await db.query(
          `insert into projexa.workflow_events(team_id, project_id, actor_id, kind, summary)
           values($1, $2, $3, $4, $5)`,
          [
            project.team_id,
            project.id,
            actor.id,
            eventType,
            `${actor.fullName} ${decision === 'approved' ? 'approved' : decision === 'corrections' ? 'requested corrections on' : 'rejected'} proposal v${version.number} (${nextTitle}).`,
          ],
        );
        await recordAuditEvent(db, {
          actorId: actor.id,
          actorRole: actor.role,
          teamId: project.team_id,
          action: eventType,
          reason: feedback,
          metadata: { projectId: project.id, versionId, versionNumber: version.number },
        });

        const memberIds = readiness.members.map((m) => m.student_id);
        await notifyMany(
          db,
          memberIds.map((studentId) => ({
            recipientId: studentId,
            eventType,
            title:
              decision === 'approved'
                ? 'Project proposal approved'
                : decision === 'corrections'
                  ? 'Proposal corrections requested'
                  : 'Project proposal rejected',
            message:
              decision === 'approved'
                ? `${actor.fullName} approved "${nextTitle}" (v${version.number}).`
                : `${actor.fullName} ${decision === 'corrections' ? 'requested corrections on' : 'rejected'} "${nextTitle}" (v${version.number}): ${feedback}`,
            entityType: 'project',
            entityId: project.id,
            href: '/student/project',
            dedupKey: `proposal-review:${versionId}:${studentId}`,
          })),
        );

        return { projectId: project.id, versionId, decision, state: decision };
      });
    },

    async saveModificationDraft(actor, projectId, body = {}) {
      requireStudent(actor, 'Student access is required.');
      const reason = field(body?.reason, 'Modification reason', { min: 5, max: 500 });
      const proposed = normalizeProposal(body?.proposal ?? body?.proposedProposal ?? {}, false);

      return withTx(async (db) => {
        const project = await requireProjectAccess(db, actor, projectId);
        if (project.state !== 'approved' || !project.approved_version_id) {
          throw conflict('Only an approved project can open a modification request.');
        }

        const baseRes = await db.query(`select proposal from projexa.project_versions where id = $1`, [
          project.approved_version_id,
        ]);
        const baseProposal = baseRes.rows[0]?.proposal ?? {};
        const changedFields = Object.keys(PROPOSAL_FIELDS).filter(
          (k) => (proposed[k] ?? '') !== (baseProposal[k] ?? ''),
        );

        const openRes = await db.query(
          `select * from projexa.project_modifications
           where project_id = $1 and state in ('draft', 'awaiting_review', 'corrections')
           for update`,
          [project.id],
        );
        const existing = openRes.rows[0];

        if (!existing) {
          const ins = await db.query(
            `insert into projexa.project_modifications(
               project_id, base_version_id, opened_by, reason, state, revision, proposed_proposal, changed_fields
             )
             values($1, $2, $3, $4, 'draft', 1, $5::jsonb, $6)
             returning id`,
            [project.id, project.approved_version_id, actor.id, reason, JSON.stringify(proposed), changedFields],
          );
          await db.query(`update projexa.projects set open_modification_id = $2, updated_at = now() where id = $1`, [
            project.id,
            ins.rows[0].id,
          ]);
          return { modificationId: ins.rows[0].id, revision: 1, state: 'draft' };
        }

        if (!['draft', 'corrections'].includes(existing.state)) {
          throw conflict('This modification request is already awaiting mentor review.');
        }
        const expectedRev = revisionOf(body?.revision);
        if (existing.revision !== expectedRev) {
          throw conflict('Modification draft was updated by a teammate. Reload before saving.');
        }
        const upd = await db.query(
          `update projexa.project_modifications
           set reason = $2, proposed_proposal = $3::jsonb, changed_fields = $4, revision = revision + 1
           where id = $1
           returning revision, state`,
          [existing.id, reason, JSON.stringify(proposed), changedFields],
        );
        return { modificationId: existing.id, revision: upd.rows[0].revision, state: upd.rows[0].state };
      });
    },

    async submitModification(actor, projectId, modificationId, body = {}) {
      requireStudent(actor, 'Only the current Team Leader can submit a modification request.');
      const modId = uuidParam(modificationId, 'Modification ID');
      const expectedRev = revisionOf(body?.revision);

      return withTx(async (db) => {
        const project = await requireProjectAccess(db, actor, projectId);
        const readiness = await getTeamReadiness(db, project.team_id);
        if (readiness.team.leader_id !== actor.id) {
          throw forbidden('Only the current appointed Team Leader can submit project modification requests.');
        }
        if (!readiness.isReady) {
          throw conflict(readiness.blockers[0] || 'Team does not meet readiness requirements.');
        }

        const modRes = await db.query(
          `select * from projexa.project_modifications where id = $1 and project_id = $2 for update`,
          [modId, project.id],
        );
        const mod = modRes.rows[0];
        if (!mod) throw notFound('Modification request not found.');
        if (!['draft', 'corrections'].includes(mod.state)) {
          throw conflict('This modification request is not open for submission.');
        }
        if (mod.revision !== expectedRev) {
          throw conflict('Modification draft was updated by a teammate. Reload before submitting.');
        }

        const completeProposed = normalizeProposal(mod.proposed_proposal, true);
        const baseRes = await db.query(`select proposal from projexa.project_versions where id = $1`, [
          mod.base_version_id,
        ]);
        const baseProposal = baseRes.rows[0]?.proposal ?? {};
        const changedFields = Object.keys(PROPOSAL_FIELDS).filter(
          (k) => (completeProposed[k] ?? '') !== (baseProposal[k] ?? ''),
        );
        if (changedFields.length === 0) {
          throw invalid('Modify at least one proposal field before submitting a modification request.');
        }

        await db.query(
          `update projexa.project_modifications
           set state = 'awaiting_review', proposed_proposal = $2::jsonb, changed_fields = $3,
               submitted_by = $4, submitted_at = now(), revision = revision + 1
           where id = $1`,
          [mod.id, JSON.stringify(completeProposed), changedFields, actor.id],
        );

        await db.query(
          `insert into projexa.workflow_events(team_id, project_id, actor_id, kind, summary)
           values($1, $2, $3, 'MODIFICATION_SUBMITTED', $4)`,
          [
            project.team_id,
            project.id,
            actor.id,
            `${actor.fullName} submitted a project modification request (${changedFields.join(', ')}).`,
          ],
        );
        await recordAuditEvent(db, {
          actorId: actor.id,
          actorRole: actor.role,
          teamId: project.team_id,
          action: 'MODIFICATION_SUBMITTED',
          reason: mod.reason,
          metadata: { projectId: project.id, modificationId: mod.id, changedFields },
        });
        await notify(db, {
          recipientId: project.mentor_id,
          eventType: 'MODIFICATION_SUBMITTED',
          title: 'Project modification requested',
          message: `${readiness.team.name} requested changes to "${completeProposed.title}" (${changedFields.join(', ')}).`,
          entityType: 'project',
          entityId: project.id,
          href: '/mentor/reviews',
        });

        return { modificationId: mod.id, state: 'awaiting_review', changedFields };
      });
    },

    async reviewModification(actor, projectId, modificationId, body = {}) {
      requireMentor(actor, 'Only mentors can review project modifications.');
      const modId = uuidParam(modificationId, 'Modification ID');
      const { decision, feedback } = reviewDecisionInput(body);

      return withTx(async (db) => {
        const project = await requireProjectAccess(db, actor, projectId);
        const modRes = await db.query(
          `select * from projexa.project_modifications where id = $1 and project_id = $2 for update`,
          [modId, project.id],
        );
        const mod = modRes.rows[0];
        if (!mod) throw notFound('Modification request not found.');
        if (mod.state !== 'awaiting_review') {
          throw conflict('This modification request is no longer awaiting review.');
        }

        const readiness = await getTeamReadiness(db, project.team_id);
        if (decision === 'approved' && !readiness.isReady) {
          throw conflict(`Cannot approve modification: ${readiness.blockers[0]}`);
        }

        let newVersionId = null;
        const proposed = mod.proposed_proposal;
        if (decision === 'approved') {
          const maxNumRes = await db.query(
            `select coalesce(max(number), 0)::int as n from projexa.project_versions where project_id = $1`,
            [project.id],
          );
          const nextNum = (maxNumRes.rows[0]?.n ?? 0) + 1;
          const similar = await computeSessionSimilarity(db, project.session_id, project.id, proposed.title);
          const verIns = await db.query(
            `insert into projexa.project_versions(
               project_id, modification_id, number, proposal, similar_topics, group_number, team_context, submitted_by, submitted_at
             )
             values($1, $2, $3, $4::jsonb, $5::jsonb, $6, $7::jsonb, $8, coalesce($9, now()))
             returning id`,
            [
              project.id,
              mod.id,
              nextNum,
              JSON.stringify(proposed),
              JSON.stringify(similar),
              readiness.team.group_number || 'UNASSIGNED',
              JSON.stringify({
                teamId: readiness.team.id,
                teamName: readiness.team.name,
                members: readiness.members.map((m) => ({ id: m.student_id, fullName: m.full_name })),
              }),
              mod.submitted_by ?? mod.opened_by,
              mod.submitted_at,
            ],
          );
          newVersionId = verIns.rows[0].id;
          await db.query(
            `insert into projexa.project_reviews(version_id, reviewer_id, decision, feedback)
             values($1, $2, 'approved', $3)`,
            [newVersionId, actor.id, feedback],
          );
          await db.query(
            `update projexa.projects
             set approved_version_id = $2, open_modification_id = null, title = $3, updated_at = now()
             where id = $1`,
            [project.id, newVersionId, proposed.title],
          );
          await db.query(
            `update projexa.project_modifications
             set state = 'approved', reviewed_by = $2, review_feedback = $3, reviewed_at = now(), resolved_at = now()
             where id = $1`,
            [mod.id, actor.id, feedback],
          );
        } else if (decision === 'corrections') {
          await db.query(
            `update projexa.project_modifications
             set state = 'corrections', reviewed_by = $2, review_feedback = $3, reviewed_at = now()
             where id = $1`,
            [mod.id, actor.id, feedback],
          );
        } else {
          await db.query(`update projexa.projects set open_modification_id = null, updated_at = now() where id = $1`, [
            project.id,
          ]);
          await db.query(
            `update projexa.project_modifications
             set state = 'rejected', reviewed_by = $2, review_feedback = $3, reviewed_at = now(), resolved_at = now()
             where id = $1`,
            [mod.id, actor.id, feedback],
          );
        }

        const eventMap = {
          approved: 'MODIFICATION_APPROVED',
          corrections: 'MODIFICATION_CORRECTIONS_REQUESTED',
          rejected: 'MODIFICATION_REJECTED',
        };
        const eventType = eventMap[decision];

        let activeTaskCount = 0;
        let evidenceImpact = { evidenceCount: 0, pendingEvidenceReviews: 0, verifiedEvidenceCount: 0 };
        const otTable = await db.query(
          `select 1 from information_schema.tables where table_schema = 'projexa' and table_name = 'official_tasks'`,
        );
        if (otTable.rows.length > 0) {
          const otRes = await db.query(
            `select count(*)::int as cnt from projexa.official_tasks where project_id = $1 and state <> 'cancelled'`,
            [project.id],
          );
          activeTaskCount = otRes.rows[0]?.cnt ?? 0;
        }
        const evTable = await db.query(
          `select 1 from information_schema.tables where table_schema = 'projexa' and table_name = 'evidence_items'`,
        );
        if (evTable.rows.length > 0) {
          const evRes = await db.query(
            `select
               count(*) filter (where state <> 'draft')::int as "evidenceCount",
               count(*) filter (where state = 'submitted')::int as "pendingEvidenceReviews",
               count(*) filter (where state = 'verified')::int as "verifiedEvidenceCount"
             from projexa.evidence_items
             where project_id = $1`,
            [project.id],
          );
          evidenceImpact = evRes.rows[0] ?? evidenceImpact;
        }

        let milestoneImpact = {
          milestoneCount: 0,
          completedMilestoneCount: 0,
          activeMilestoneCount: 0,
          pendingMilestoneReviews: 0,
          milestonesRequiringReassessment: 0,
        };
        const msTable = await db.query(
          `select 1 from information_schema.tables where table_schema = 'projexa' and table_name = 'milestones'`,
        );
        if (msTable.rows.length > 0) {
          const msRes = await db.query(
            `select
               count(*)::int as "milestoneCount",
               count(*) filter (where state = 'completed')::int as "completedMilestoneCount",
               count(*) filter (where state <> 'completed')::int as "activeMilestoneCount",
               count(*) filter (where state = 'in_review')::int as "pendingMilestoneReviews",
               count(*) filter (where needs_reassessment = true)::int as "milestonesRequiringReassessment"
             from projexa.milestones
             where project_id = $1`,
            [project.id],
          );
          milestoneImpact = msRes.rows[0] ?? milestoneImpact;
        }

        await db.query(
          `insert into projexa.workflow_events(team_id, project_id, actor_id, kind, summary, details)
           values($1, $2, $3, $4, $5, $6::jsonb)`,
          [
            project.team_id,
            project.id,
            actor.id,
            eventType,
            `${actor.fullName} ${decision === 'approved' ? 'approved' : decision === 'corrections' ? 'requested corrections on' : 'rejected'} project modification request.${decision === 'approved' && activeTaskCount > 0 ? ` (${activeTaskCount} active certified task(s) remain aligned to review.)` : ''}`,
            JSON.stringify({ modificationId: mod.id, newVersionId, activeTaskCount, ...evidenceImpact, ...milestoneImpact }),
          ],
        );
        await recordAuditEvent(db, {
          actorId: actor.id,
          actorRole: actor.role,
          teamId: project.team_id,
          action: eventType,
          reason: feedback ?? mod.reason,
          metadata: { projectId: project.id, modificationId: mod.id, newVersionId },
        });

        await notifyMany(
          db,
          readiness.members.map((m) => ({
            recipientId: m.student_id,
            eventType,
            title:
              decision === 'approved'
                ? 'Project modification approved'
                : decision === 'corrections'
                  ? 'Modification corrections requested'
                  : 'Project modification rejected',
            message:
              decision === 'approved'
                ? `${actor.fullName} approved your modification to "${proposed.title}".`
                : `${actor.fullName} ${decision === 'corrections' ? 'requested corrections on' : 'rejected'} your modification: ${feedback}`,
            entityType: 'project',
            entityId: project.id,
            href: '/student/project',
          })),
        );

        return { modificationId: mod.id, decision, newVersionId };
      });
    },

    async getAdminProjects(actor, query = {}) {
      requireAdmin(actor, 'Admin access is required.');
      const mentorId = query.mentorId ? uuidParam(query.mentorId, 'Mentor ID') : null;
      const sessionId = query.sessionId ? uuidParam(query.sessionId, 'Session ID') : null;
      const department = optionalText(query.department, 'Department', 100);
      const state = optionalText(query.state, 'State', 30);
      const search = optionalText(query.search, 'Search', 100).toLowerCase();

      const [teamsRes, projectsRes, mentorsRes, sessionsRes] = await Promise.all([
        pool.query(
          `select t.id, t.state,
                  (select count(*)::int from projexa.team_memberships tm where tm.team_id = t.id and tm.ended_at is null) as member_count
           from projexa.teams t
           join projexa.academic_sessions s on s.id = t.session_id
           where ($1::uuid is null or t.mentor_id = $1::uuid)
             and ($2::uuid is null or t.session_id = $2::uuid)
             and ($3 = '' or lower(btrim(s.department)) = lower(btrim($3)))`,
          [mentorId, sessionId, department],
        ),
        pool.query(
          `select p.*, t.name as team_name, t.group_number, t.session_id, t.mentor_id, t.leader_id, t.state as team_state,
                  s.label as session_label, s.department,
                  m.full_name as mentor_name, m.email as mentor_email
           from projexa.projects p
           join projexa.teams t on t.id = p.team_id
           join projexa.academic_sessions s on s.id = t.session_id
           join projexa.profiles m on m.id = t.mentor_id
           where ($1::uuid is null or t.mentor_id = $1::uuid)
             and ($2::uuid is null or t.session_id = $2::uuid)
             and ($3 = '' or lower(btrim(s.department)) = lower(btrim($3)))
             and ($4 = '' or p.state = $4)
             and ($5 = '' or strpos(lower(coalesce(p.title, '')), $5) > 0
               or strpos(lower(coalesce(p.project_code, '')), $5) > 0
               or strpos(lower(t.name), $5) > 0)
           order by p.updated_at desc`,
          [mentorId, sessionId, department, state, search],
        ),
        pool.query(`select id, full_name as "fullName" from projexa.profiles where role = 'mentor' and status = 'active' order by full_name`),
        pool.query(`select id, code, label, department, state from projexa.academic_sessions order by starts_on desc`),
      ]);

      const items = await Promise.all(
        projectsRes.rows.map((row) => buildProjectDetail(pool, row, { role: 'admin', includeSimilarity: false })),
      );

      const validFinalizedTeams = teamsRes.rows.filter((t) => t.state === 'approved' && Number(t.member_count) >= 2).length;
      const stats = {
        validFinalizedTeams,
        teamsWithoutProposal: Math.max(0, validFinalizedTeams - projectsRes.rows.length),
        draftProposals: items.filter((p) => p.state === 'draft').length,
        pendingReviews: items.filter((p) => p.state === 'awaiting_review').length,
        correctionsRequested: items.filter((p) => p.state === 'corrections').length,
        rejectedProposals: items.filter((p) => p.state === 'rejected').length,
        approvedProjects: items.filter((p) => p.state === 'approved').length,
        pendingModifications: items.filter((p) => p.openModification?.state === 'awaiting_review').length,
      };

      return {
        stats,
        items,
        facets: {
          mentors: mentorsRes.rows,
          departments: Array.from(new Set(sessionsRes.rows.map((s) => s.department).filter(Boolean))).sort(),
          sessions: sessionsRes.rows,
        },
      };
    },
  };
}
