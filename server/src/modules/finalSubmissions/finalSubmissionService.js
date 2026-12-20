import { createHash, randomUUID } from 'node:crypto';
import { ApiError, uuidParam } from '../accounts/validation.js';
import { recordAuditEvent } from '../audit/auditHelper.js';
import { notifyMany } from '../notifications/notificationService.js';
import { createProgressService } from '../progress/progressService.js';
import {
  DEFAULT_CUSTOM_FORMATS,
  cleanText,
  draftInput,
  finalSubmissionFilePolicy,
  requirementInput,
  reviewInput,
  validateHttpsUrl,
} from './finalSubmissionValidation.js';

const invalid = (msg) => new ApiError(400, 'VALIDATION_ERROR', msg);
const forbidden = (msg = 'You are not authorized to perform this action.') => new ApiError(403, 'FORBIDDEN', msg);
const notFound = (msg = 'Requested record was not found.') => new ApiError(404, 'NOT_FOUND', msg);
const conflict = (msg) => new ApiError(409, 'CONFLICT', msg);

const DEFAULT_REQUIREMENTS = [
  {
    reqKey: 'final_report',
    name: 'Final Project Report',
    instructions: 'Upload the complete final project report (PDF or DOCX).',
    kind: 'file',
    acceptedFormats: ['pdf', 'docx'],
    position: 1,
  },
  {
    reqKey: 'final_presentation',
    name: 'Final Project Presentation',
    instructions: 'Upload the final presentation deck (PPTX or PDF).',
    kind: 'file',
    acceptedFormats: ['pptx', 'pdf'],
    position: 2,
  },
  {
    reqKey: 'source_repository',
    name: 'Source Code Repository Link',
    instructions: 'Provide a valid HTTPS link to your source code repository.',
    kind: 'link',
    acceptedFormats: [],
    position: 3,
  },
];

async function withTx(pool, fn) {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const out = await fn(client);
    await client.query('commit');
    return out;
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export function createFinalSubmissionService(pool, storage, policy = finalSubmissionFilePolicy()) {
  const progressService = createProgressService(pool);

  async function loadProjectContext(db, actor, rawProjectId, { writeRole = null } = {}) {
    if (!actor?.id) throw new ApiError(401, 'UNAUTHORIZED', 'Sign in to continue.');
    const projectId = uuidParam(rawProjectId, 'Project ID');
    const res = await db.query(
      `select
         p.id as "projectId",
         p.project_code as "projectCode",
         p.state::text as "projectState",
         coalesce(v.proposal->>'title', p.title) as "projectTitle",
         coalesce(v.proposal->>'domain', '') as "projectDomain",
         coalesce(v.proposal->>'abstract', '') as "projectAbstract",
         t.id as "teamId",
         t.name as "teamName",
         t.group_number as "groupNumber",
         t.mentor_id as "mentorId",
         t.leader_id as "leaderId",
         t.session_id as "sessionId",
         t.state::text as "teamState",
         s.label as "sessionLabel",
         s.department as "department",
         s.state::text as "sessionState",
         m.full_name as "mentorName"
       from projexa.projects p
       join projexa.teams t on t.id = p.team_id
       join projexa.academic_sessions s on s.id = t.session_id
       left join projexa.profiles m on m.id = t.mentor_id
       left join projexa.project_versions v on v.id = p.approved_version_id
       where p.id = $1`,
      [projectId],
    );
    const ctx = res.rows[0];
    if (!ctx) throw new ApiError(404, 'NOT_FOUND', 'Project not found.');
    if (writeRole && ctx.sessionState === 'closed') {
      throw new ApiError(409, 'SESSION_ARCHIVED', 'Academic session is archived and read-only.');
    }
    if (!ctx) throw notFound('Project not found.');
    if (ctx.projectState !== 'approved' || ctx.teamState !== 'approved') {
      throw conflict('Final submission is available only for finalized teams with an approved project.');
    }

    if (actor.role === 'student') {
      const mem = await db.query(
        `select 1 from projexa.team_memberships where team_id = $1 and student_id = $2 and ended_at is null limit 1`,
        [ctx.teamId, actor.id],
      );
      if (mem.rows.length === 0) {
        throw forbidden('You are not an active member of this project team.');
      }
    } else if (actor.role === 'mentor') {
      if (ctx.mentorId !== actor.id) {
        throw forbidden('Only the assigned mentor can access this team final submission.');
      }
    } else if (actor.role !== 'admin') {
      throw forbidden();
    }

    if (writeRole && actor.role !== writeRole) {
      throw forbidden(`Only ${writeRole}s can perform this action.`);
    }
    if (actor.role === 'admin' && writeRole) {
      throw forbidden('Administrator access is strictly read-only for final submissions.');
    }

    return ctx;
  }

  async function getActiveMemberIds(db, teamId) {
    const res = await db.query(
      `select tm.student_id as id, p.full_name as name, p.email, tm.responsibilities
       from projexa.team_memberships tm
       join projexa.profiles p on p.id = tm.student_id
       where tm.team_id = $1 and tm.ended_at is null
       order by tm.slot asc`,
      [teamId],
    );
    return res.rows;
  }

  async function ensureSubmissionContainer(db, ctx) {
    await db.query(
      `insert into projexa.final_submissions(project_id, team_id, session_id)
       values($1, $2, $3)
       on conflict (project_id) do nothing`,
      [ctx.projectId, ctx.teamId, ctx.sessionId],
    );
    const subRes = await db.query(
      `select * from projexa.final_submissions where project_id = $1`,
      [ctx.projectId],
    );
    const sub = subRes.rows[0];

    for (const def of DEFAULT_REQUIREMENTS) {
      await db.query(
        `insert into projexa.final_submission_requirements(
           submission_id, project_id, req_key, name, instructions, kind, accepted_formats, is_default, is_required, position
         )
         values($1, $2, $3, $4, $5, $6, $7::jsonb, true, true, $8)
         on conflict (submission_id, req_key) do nothing`,
        [sub.id, ctx.projectId, def.reqKey, def.name, def.instructions, def.kind, JSON.stringify(def.acceptedFormats), def.position],
      );
    }

    return sub;
  }

  function computeReadiness(requirements, draftFiles, draft) {
    const activeReqs = requirements.filter((r) => !r.retiredAt);
    const requiredItems = activeReqs.filter((r) => r.isRequired);
    const missingRequired = [];
    let completedRequiredCount = 0;

    for (const req of requiredItems) {
      if (req.kind === 'link') {
        const hasLink = Boolean(draft.repositoryUrl && draft.repositoryUrl.trim().startsWith('https://'));
        if (hasLink) completedRequiredCount += 1;
        else missingRequired.push({ id: req.id, name: req.name, kind: req.kind });
      } else {
        const hasFile = draftFiles.some((f) => f.requirementId === req.id);
        if (hasFile) completedRequiredCount += 1;
        else missingRequired.push({ id: req.id, name: req.name, kind: req.kind });
      }
    }

    const optionalAttachedCount =
      draftFiles.filter((f) => !f.requirementId || activeReqs.some((r) => r.id === f.requirementId && !r.isRequired)).length +
      (draft.demoUrl ? 1 : 0) +
      (draft.videoUrl ? 1 : 0);

    return {
      totalRequired: requiredItems.length,
      completedRequired: completedRequiredCount,
      missingRequired,
      optionalAttachedCount,
      readyToSubmit: missingRequired.length === 0,
    };
  }

  async function buildWorkspacePayload(db, ctx, sub, actor) {
    const [members, reqRes, filesRes, verRes] = await Promise.all([
      getActiveMemberIds(db, ctx.teamId),
      db.query(
        `select id, req_key as "reqKey", name, instructions, kind, accepted_formats as "acceptedFormats",
                is_default as "isDefault", is_required as "isRequired",
                retired_at::text as "retiredAt", position, created_at::text as "createdAt", updated_at::text as "updatedAt"
         from projexa.final_submission_requirements
         where submission_id = $1
         order by is_default desc, position asc, created_at asc`,
        [sub.id],
      ),
      db.query(
        `select f.id, f.requirement_id as "requirementId", f.filename, f.content_type as "contentType",
                f.bytes, f.checksum, f.uploader_id as "uploaderId", u.full_name as "uploaderName",
                f.in_draft as "inDraft", f.created_at::text as "createdAt"
         from projexa.final_submission_files f
         join projexa.profiles u on u.id = f.uploader_id
         where f.submission_id = $1 and f.in_draft = true
         order by f.created_at desc`,
        [sub.id],
      ),
      db.query(
        `select v.id, v.version_number as "versionNumber", v.submitted_by as "submittedBy",
                sb.full_name as "submittedByName", v.submitted_at::text as "submittedAt",
                v.project_snapshot as "projectSnapshot", v.summary, v.repository_url as "repositoryUrl",
                v.demo_url as "demoUrl", v.video_url as "videoUrl",
                v.requirements_snapshot as "requirementsSnapshot", v.progress_snapshot as "progressSnapshot",
                v.review_state as "reviewState",
                r.id as "reviewId", r.decision as "reviewDecision", r.feedback as "reviewFeedback",
                r.reviewed_at::text as "reviewedAt", rv.full_name as "reviewedByName",
                coalesce((
                  select jsonb_agg(jsonb_build_object(
                    'id', f.id,
                    'filename', f.filename,
                    'contentType', f.content_type,
                    'bytes', f.bytes,
                    'requirementId', vf.requirement_id,
                    'requirementName', vf.requirement_name,
                    'uploaderName', fu.full_name
                  ) order by f.created_at asc)
                  from projexa.final_submission_version_files vf
                  join projexa.final_submission_files f on f.id = vf.file_id
                  join projexa.profiles fu on fu.id = f.uploader_id
                  where vf.version_id = v.id
                ), '[]'::jsonb) as files
         from projexa.final_submission_versions v
         join projexa.profiles sb on sb.id = v.submitted_by
         left join projexa.final_submission_reviews r on r.version_id = v.id
         left join projexa.profiles rv on rv.id = r.reviewer_id
         where v.submission_id = $1
         order by v.version_number desc`,
        [sub.id],
      ),
    ]);

    const updatedByRow = sub.draft_updated_by
      ? (await db.query(`select full_name from projexa.profiles where id = $1`, [sub.draft_updated_by])).rows[0]
      : null;

    const draft = {
      revision: sub.draft_revision,
      summary: sub.draft_summary,
      repositoryUrl: sub.draft_repository_url,
      demoUrl: sub.draft_demo_url,
      videoUrl: sub.draft_video_url,
      updatedBy: sub.draft_updated_by,
      updatedByName: updatedByRow?.full_name ?? null,
      updatedAt: sub.draft_updated_at ? new Date(sub.draft_updated_at).toISOString() : null,
      files: filesRes.rows,
    };

    const requirements = reqRes.rows;
    const versions = verRes.rows;
    const latestVersion = versions.find((v) => v.id === sub.latest_version_id) ?? versions[0] ?? null;
    const approvedVersion = versions.find((v) => v.id === sub.approved_version_id) ?? null;
    const pendingVersion = versions.find((v) => v.reviewState === 'pending') ?? null;
    const readiness = computeReadiness(requirements, draft.files, draft);

    return {
      project: {
        id: ctx.projectId,
        code: ctx.projectCode,
        title: ctx.projectTitle,
        domain: ctx.projectDomain,
        abstract: ctx.projectAbstract,
        teamId: ctx.teamId,
        teamName: ctx.teamName,
        groupNumber: ctx.groupNumber,
        mentorId: ctx.mentorId,
        mentorName: ctx.mentorName,
        sessionLabel: ctx.sessionLabel,
        department: ctx.department,
        leaderId: ctx.leaderId,
      },
      members: members.map((m) => ({
        id: m.id,
        name: m.name,
        email: m.email,
        isLeader: m.id === ctx.leaderId,
        responsibilities: Array.isArray(m.responsibilities) ? m.responsibilities : [],
      })),
      submission: {
        id: sub.id,
        state: sub.state,
        latestVersionId: sub.latest_version_id,
        approvedVersionId: sub.approved_version_id,
        latestVersionNumber: latestVersion?.versionNumber ?? null,
        approvedVersionNumber: approvedVersion?.versionNumber ?? null,
        hasPendingVersion: Boolean(pendingVersion),
      },
      draft,
      requirements,
      readiness,
      versions,
      approvedVersion,
      pendingVersion,
      liveProgress: null,
      permissions: {
        canEditDraft: actor.role === 'student',
        canSubmit: actor.role === 'student' && !pendingVersion,
        canReview: actor.role === 'mentor' && Boolean(pendingVersion),
        canManageRequirements: actor.role === 'mentor',
        readOnly: actor.role === 'admin',
      },
    };
  }

  async function attachLiveProgress(actor, payload) {
    if (!payload?.project?.teamId) return payload;
    try {
      const progWs = await progressService.getWorkspace(actor, { teamId: payload.project.teamId });
      const activeTeam =
        progWs.activeTeam ?? progWs.assignedTeams?.find((t) => t.teamId === payload.project.teamId) ?? null;
      if (activeTeam) {
        payload.liveProgress = {
          teamProgress: activeTeam.teamProgress,
          teammates: activeTeam.teammates ?? [],
        };
      }
    } catch {
      payload.liveProgress = null;
    }
    return payload;
  }

  async function captureProgressSnapshot(actor, ctx) {
    try {
      const progWs = await progressService.getWorkspace(actor, { teamId: ctx.teamId });
      const activeTeam = progWs.activeTeam ?? progWs.assignedTeams?.find((t) => t.teamId === ctx.teamId) ?? null;
      if (!activeTeam) return {};
      return {
        modelVersion: 'progress-v1',
        capturedAt: new Date().toISOString(),
        teamProgress: activeTeam.teamProgress,
        teammates: (activeTeam.teammates ?? []).map((tm) => ({
          studentId: tm.studentId,
          name: tm.name,
          overallPercent: tm.overallPercent,
          taskPercent: tm.taskPercent,
          evidencePercent: tm.evidencePercent,
          attendancePercent: tm.attendancePercent,
          allocatedPoints: tm.allocatedPoints,
          earnedTaskPoints: tm.earnedTaskPoints,
          earnedEvidencePoints: tm.earnedEvidencePoints,
        })),
      };
    } catch {
      return {};
    }
  }

  async function notifyUsers(db, recipientIds, { eventType, title, message, projectId, hrefRoleMap, dedupKey }) {
    const cleanIds = [...new Set(recipientIds.filter(Boolean))];
    if (cleanIds.length === 0) return;
    await notifyMany(
      db,
      cleanIds.map((recipientId) => ({
        recipientId,
        eventType,
        title,
        message,
        entityType: 'final_submission',
        entityId: projectId,
        href: hrefRoleMap?.[recipientId] ?? '/',
        dedupKey: dedupKey ? `${dedupKey}:${recipientId}` : null,
      })),
    );
  }

  return {
    async listProjects(actor) {
      if (!actor?.id) throw new ApiError(401, 'UNAUTHORIZED', 'Sign in to continue.');
      let scopeSql = '';
      const params = [];
      if (actor.role === 'student') {
        params.push(actor.id);
        scopeSql = `and exists (select 1 from projexa.team_memberships tm where tm.team_id = t.id and tm.student_id = $1::uuid and tm.ended_at is null)`;
      } else if (actor.role === 'mentor') {
        params.push(actor.id);
        scopeSql = `and t.mentor_id = $1::uuid`;
      } else if (actor.role !== 'admin') {
        throw forbidden();
      }

      const res = await pool.query(
        `select
           p.id as "projectId",
           p.project_code as "projectCode",
           coalesce(v.proposal->>'title', p.title) as "projectTitle",
           t.id as "teamId",
           t.name as "teamName",
           t.group_number as "groupNumber",
           m.full_name as "mentorName",
           fs.id as "submissionId",
           coalesce(fs.state, 'not_started') as state,
           lv.version_number as "latestVersionNumber",
           av.version_number as "approvedVersionNumber",
           lv.submitted_at::text as "latestSubmittedAt",
           sb.full_name as "latestSubmittedByName"
         from projexa.projects p
         join projexa.teams t on t.id = p.team_id
         left join projexa.profiles m on m.id = t.mentor_id
         left join projexa.project_versions v on v.id = p.approved_version_id
         left join projexa.final_submissions fs on fs.project_id = p.id
         left join projexa.final_submission_versions lv on lv.id = fs.latest_version_id
         left join projexa.final_submission_versions av on av.id = fs.approved_version_id
         left join projexa.profiles sb on sb.id = lv.submitted_by
         where p.state = 'approved' and t.state = 'approved' ${scopeSql}
         order by fs.updated_at desc nulls last, p.created_at desc`,
        params,
      );
      return res.rows;
    },

    async getWorkspace(actor, projectId) {
      const payload = await withTx(pool, async (db) => {
        const ctx = await loadProjectContext(db, actor, projectId);
        const sub = await ensureSubmissionContainer(db, ctx);
        return buildWorkspacePayload(db, ctx, sub, actor);
      });
      return attachLiveProgress(actor, payload);
    },

    async saveDraft(actor, projectId, input) {
      const data = draftInput(input);
      const payload = await withTx(pool, async (db) => {
        const ctx = await loadProjectContext(db, actor, projectId, { writeRole: 'student' });
        const sub = await ensureSubmissionContainer(db, ctx);
        const lockRes = await db.query(
          `select * from projexa.final_submissions where id = $1 for update`,
          [sub.id],
        );
        const locked = lockRes.rows[0];
        if (locked.draft_revision !== data.revision) {
          throw conflict('Shared submission draft was updated by another teammate. Reload and try again.');
        }

        const nextRev = locked.draft_revision + 1;
        await db.query(
          `update projexa.final_submissions
           set draft_summary = $2,
               draft_repository_url = $3,
               draft_demo_url = $4,
               draft_video_url = $5,
               draft_updated_by = $6,
               draft_updated_at = now(),
               draft_revision = $7,
               updated_at = now()
           where id = $1`,
          [sub.id, data.summary, data.repositoryUrl, data.demoUrl, data.videoUrl, actor.id, nextRev],
        );

        const refreshed = (await db.query(`select * from projexa.final_submissions where id = $1`, [sub.id])).rows[0];
        return buildWorkspacePayload(db, ctx, refreshed, actor);
      });
      return attachLiveProgress(actor, payload);
    },

    async uploadDraftFile(actor, projectId, { requirementId = null, validated }) {
      const reqUuid = requirementId ? uuidParam(requirementId, 'Requirement ID') : null;
      const fileId = randomUUID();
      const objectKey = `final-submissions/${projectId}/${fileId}-${validated.filename}`;
      await storage.put(objectKey, validated.buffer);

      try {
        return await withTx(pool, async (db) => {
          const ctx = await loadProjectContext(db, actor, projectId, { writeRole: 'student' });
          const sub = await ensureSubmissionContainer(db, ctx);
          await db.query(`select id from projexa.final_submissions where id = $1 for update`, [sub.id]);

          const draftFilesCount = (
            await db.query(
              `select count(*)::int as cnt, coalesce(sum(bytes), 0)::int as total_bytes
               from projexa.final_submission_files
               where submission_id = $1 and in_draft = true`,
              [sub.id],
            )
          ).rows[0];

          if (draftFilesCount.cnt >= policy.maxFiles) {
            throw invalid(`Maximum ${policy.maxFiles} draft files allowed.`);
          }
          if (draftFilesCount.total_bytes + validated.buffer.length > policy.maxAggregateBytes) {
            throw invalid('Total draft file size exceeds the allowed limit.');
          }

          if (reqUuid) {
            const rRes = await db.query(
              `select * from projexa.final_submission_requirements where id = $1 and submission_id = $2`,
              [reqUuid, sub.id],
            );
            const reqRow = rRes.rows[0];
            if (!reqRow || reqRow.retired_at) {
              throw notFound('Selected submission requirement was not found or is retired.');
            }
            if (reqRow.kind !== 'file') {
              throw invalid('This requirement expects an external HTTPS link rather than a file upload.');
            }
            const allowed = Array.isArray(reqRow.accepted_formats) ? reqRow.accepted_formats : DEFAULT_CUSTOM_FORMATS;
            if (!allowed.includes(validated.ext)) {
              throw invalid(`${reqRow.name} accepts only: ${allowed.join(', ').toUpperCase()}.`);
            }

            // Replace previous draft file for this single requirement without deleting historical version files
            await db.query(
              `update projexa.final_submission_files
               set in_draft = false
               where submission_id = $1 and requirement_id = $2 and in_draft = true`,
              [sub.id, reqUuid],
            );
          }

          await db.query(
            `insert into projexa.final_submission_files(
               id, submission_id, project_id, requirement_id, object_key, filename, content_type, bytes, checksum, uploader_id, in_draft
             )
             values($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, true)`,
            [
              fileId,
              sub.id,
              ctx.projectId,
              reqUuid,
              objectKey,
              validated.filename,
              validated.type,
              validated.buffer.length,
              validated.checksum,
              actor.id,
            ],
          );

          await db.query(
            `update projexa.final_submissions
             set draft_revision = draft_revision + 1, draft_updated_by = $2, draft_updated_at = now(), updated_at = now()
             where id = $1`,
            [sub.id, actor.id],
          );

          const refreshed = (await db.query(`select * from projexa.final_submissions where id = $1`, [sub.id])).rows[0];
          return buildWorkspacePayload(db, ctx, refreshed, actor);
        });
      } catch (err) {
        await storage.remove(objectKey).catch(() => {});
        throw err;
      }
    },

    async removeDraftFile(actor, projectId, rawFileId) {
      const fileId = uuidParam(rawFileId, 'File ID');
      let objectKeyToDelete = null;
      const out = await withTx(pool, async (db) => {
        const ctx = await loadProjectContext(db, actor, projectId, { writeRole: 'student' });
        const sub = await ensureSubmissionContainer(db, ctx);
        await db.query(`select id from projexa.final_submissions where id = $1 for update`, [sub.id]);

        const fRes = await db.query(
          `select * from projexa.final_submission_files where id = $1 and submission_id = $2`,
          [fileId, sub.id],
        );
        const fileRow = fRes.rows[0];
        if (!fileRow || !fileRow.in_draft) {
          throw notFound('Draft attachment not found.');
        }

        await db.query(
          `update projexa.final_submission_files set in_draft = false where id = $1`,
          [fileId],
        );

        const refRes = await db.query(
          `select 1 from projexa.final_submission_version_files where file_id = $1 limit 1`,
          [fileId],
        );
        if (refRes.rows.length === 0) {
          objectKeyToDelete = fileRow.object_key;
          await db.query(`delete from projexa.final_submission_files where id = $1`, [fileId]);
        }

        await db.query(
          `update projexa.final_submissions
           set draft_revision = draft_revision + 1, draft_updated_by = $2, draft_updated_at = now(), updated_at = now()
           where id = $1`,
          [sub.id, actor.id],
        );

        const refreshed = (await db.query(`select * from projexa.final_submissions where id = $1`, [sub.id])).rows[0];
        return buildWorkspacePayload(db, ctx, refreshed, actor);
      });

      if (objectKeyToDelete) {
        await storage.remove(objectKeyToDelete).catch(() => {});
      }
      return out;
    },

    async getFileContent(actor, projectId, rawFileId, { inline = false } = {}) {
      const fileId = uuidParam(rawFileId, 'File ID');
      const ctx = await loadProjectContext(pool, actor, projectId);
      const fRes = await pool.query(
        `select * from projexa.final_submission_files where id = $1 and project_id = $2`,
        [fileId, ctx.projectId],
      );
      const fileRow = fRes.rows[0];
      if (!fileRow) throw notFound('Submission file not found.');
      const buffer = await storage.get(fileRow.object_key);
      if (!buffer) throw notFound('File content is unavailable in storage.');

      const previewable = ['application/pdf', 'image/png', 'image/jpeg', 'text/plain'].includes(fileRow.content_type);
      return {
        buffer,
        contentType: fileRow.content_type,
        filename: fileRow.filename,
        disposition: inline && previewable ? 'inline' : 'attachment',
      };
    },

    async submit(actor, projectId, input = {}) {
      const preCtx = await loadProjectContext(pool, actor, projectId, { writeRole: 'student' });
      const progressSnapshot = await captureProgressSnapshot(actor, preCtx);
      const payload = await withTx(pool, async (db) => {
        const ctx = await loadProjectContext(db, actor, projectId, { writeRole: 'student' });
        const sub = await ensureSubmissionContainer(db, ctx);
        const lockRes = await db.query(
          `select * from projexa.final_submissions where id = $1 for update`,
          [sub.id],
        );
        const locked = lockRes.rows[0];

        if (input?.revision !== undefined && Number(input.revision) !== locked.draft_revision) {
          throw conflict('Shared submission draft changed before submission. Reload and review before submitting.');
        }

        const pendingRes = await db.query(
          `select id from projexa.final_submission_versions where submission_id = $1 and review_state = 'pending' limit 1`,
          [sub.id],
        );
        if (pendingRes.rows.length > 0) {
          throw conflict('A final submission version is already awaiting mentor review.');
        }

        const reqRes = await db.query(
          `select * from projexa.final_submission_requirements
           where submission_id = $1 and retired_at is null
           order by is_default desc, position asc, created_at asc`,
          [sub.id],
        );
        const activeReqs = reqRes.rows;
        const filesRes = await db.query(
          `select * from projexa.final_submission_files where submission_id = $1 and in_draft = true order by created_at asc`,
          [sub.id],
        );
        const draftFiles = filesRes.rows;

        // Validate all active required items (NO progress/task/evidence/attendance thresholds!)
        for (const req of activeReqs.filter((r) => r.is_required)) {
          if (req.kind === 'link') {
            validateHttpsUrl(locked.draft_repository_url, req.name, true);
          } else if (!draftFiles.some((f) => f.requirement_id === req.id)) {
            throw invalid(`Missing required document: ${req.name}.`);
          }
        }

        const fingerprint = createHash('sha256')
          .update(
            JSON.stringify({
              summary: locked.draft_summary,
              repositoryUrl: locked.draft_repository_url,
              demoUrl: locked.draft_demo_url,
              videoUrl: locked.draft_video_url,
              files: draftFiles.map((f) => ({ id: f.id, req: f.requirement_id, checksum: f.checksum })),
              reqIds: activeReqs.map((r) => `${r.id}:${r.is_required}:${r.name}`),
            }),
          )
          .digest('hex');

        const latestRes = await db.query(
          `select version_number, content_fingerprint from projexa.final_submission_versions
           where submission_id = $1 order by version_number desc limit 1`,
          [sub.id],
        );
        const latest = latestRes.rows[0];
        if (latest && latest.content_fingerprint === fingerprint) {
          throw conflict('No changes detected since the last submitted version.');
        }

        const members = await getActiveMemberIds(db, ctx.teamId);
        const nextVerNum = (latest?.version_number ?? 0) + 1;
        const reqSnapshot = activeReqs.map((r) => ({
          id: r.id,
          reqKey: r.req_key,
          name: r.name,
          instructions: r.instructions,
          kind: r.kind,
          acceptedFormats: r.accepted_formats,
          isDefault: r.is_default,
          isRequired: r.is_required,
        }));
        const projectSnapshot = {
          projectId: ctx.projectId,
          projectCode: ctx.projectCode,
          projectTitle: ctx.projectTitle,
          projectDomain: ctx.projectDomain,
          teamId: ctx.teamId,
          teamName: ctx.teamName,
          groupNumber: ctx.groupNumber,
          mentorName: ctx.mentorName,
          members: members.map((m) => ({ id: m.id, name: m.name, isLeader: m.id === ctx.leaderId })),
        };

        const verIns = await db.query(
          `insert into projexa.final_submission_versions(
             submission_id, project_id, version_number, submitted_by, content_fingerprint,
             project_snapshot, summary, repository_url, demo_url, video_url,
             requirements_snapshot, progress_snapshot, review_state
           )
           values($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10, $11::jsonb, $12::jsonb, 'pending')
           returning id`,
          [
            sub.id,
            ctx.projectId,
            nextVerNum,
            actor.id,
            fingerprint,
            JSON.stringify(projectSnapshot),
            locked.draft_summary,
            locked.draft_repository_url,
            locked.draft_demo_url,
            locked.draft_video_url,
            JSON.stringify(reqSnapshot),
            JSON.stringify(progressSnapshot),
          ],
        );
        const versionId = verIns.rows[0].id;

        const reqNameById = new Map(activeReqs.map((r) => [r.id, r.name]));
        for (const f of draftFiles) {
          await db.query(
            `insert into projexa.final_submission_version_files(version_id, submission_id, file_id, requirement_id, requirement_name)
             values($1, $2, $3, $4, $5)`,
            [versionId, sub.id, f.id, f.requirement_id, reqNameById.get(f.requirement_id) ?? 'Additional Document'],
          );
        }

        await db.query(
          `update projexa.final_submissions
           set state = 'submitted',
               latest_version_id = $2,
               draft_revision = draft_revision + 1,
               updated_at = now()
           where id = $1`,
          [sub.id, versionId],
        );

        const isResub = nextVerNum > 1;
        await recordAuditEvent(db, {
          actorId: actor.id,
          actorRole: actor.role,
          teamId: ctx.teamId,
          projectId: ctx.projectId,
          action: isResub ? 'FINAL_SUBMISSION_RESUBMITTED' : 'FINAL_SUBMISSION_SUBMITTED',
          reason: `Submitted final project version v${nextVerNum} for mentor review.`,
          metadata: { submissionId: sub.id, versionId, versionNumber: nextVerNum },
        });

        await notifyUsers(db, [ctx.mentorId], {
          eventType: isResub ? 'FINAL_SUBMISSION_UPDATED' : 'FINAL_SUBMISSION_RECEIVED',
          title: isResub ? 'Updated final submission received' : 'Final submission received',
          message: `${actor.fullName} submitted final project v${nextVerNum} for ${ctx.teamName} (${ctx.projectTitle}).`,
          projectId: ctx.projectId,
          hrefRoleMap: { [ctx.mentorId]: `/mentor/final-submissions?project=${ctx.projectId}` },
          dedupKey: `final-sub:${sub.id}:v${nextVerNum}`,
        });

        const refreshed = (await db.query(`select * from projexa.final_submissions where id = $1`, [sub.id])).rows[0];
        return buildWorkspacePayload(db, ctx, refreshed, actor);
      });
      return attachLiveProgress(actor, payload);
    },

    async review(actor, projectId, input) {
      const data = reviewInput(input);
      return withTx(pool, async (db) => {
        const ctx = await loadProjectContext(db, actor, projectId, { writeRole: 'mentor' });
        const sub = await ensureSubmissionContainer(db, ctx);
        await db.query(`select id from projexa.final_submissions where id = $1 for update`, [sub.id]);

        const vRes = await db.query(
          `select * from projexa.final_submission_versions where id = $1 and submission_id = $2 for update`,
          [data.versionId, sub.id],
        );
        const version = vRes.rows[0];
        if (!version) throw notFound('Submission version not found.');
        if (version.review_state !== 'pending') {
          throw conflict('This submission version has already been reviewed.');
        }

        await db.query(
          `insert into projexa.final_submission_reviews(version_id, submission_id, reviewer_id, decision, feedback)
           values($1, $2, $3, $4, $5)`,
          [version.id, sub.id, actor.id, data.decision, data.feedback],
        );

        await db.query(
          `update projexa.final_submission_versions set review_state = $2 where id = $1`,
          [version.id, data.decision],
        );

        if (data.decision === 'approved') {
          await db.query(
            `update projexa.final_submissions
             set state = 'approved', approved_version_id = $2, updated_at = now()
             where id = $1`,
            [sub.id, version.id],
          );
        } else {
          await db.query(
            `update projexa.final_submissions
             set state = 'corrections', updated_at = now()
             where id = $1`,
            [sub.id],
          );
        }

        const members = await getActiveMemberIds(db, ctx.teamId);
        const memberIds = members.map((m) => m.id);

        await recordAuditEvent(db, {
          actorId: actor.id,
          actorRole: actor.role,
          teamId: ctx.teamId,
          projectId: ctx.projectId,
          action: data.decision === 'approved' ? 'FINAL_SUBMISSION_APPROVED' : 'FINAL_SUBMISSION_CORRECTIONS_REQUESTED',
          reason: data.feedback || `Approved final submission v${version.version_number}.`,
          metadata: { submissionId: sub.id, versionId: version.id, versionNumber: version.version_number },
        });

        await notifyUsers(db, memberIds, {
          eventType: data.decision === 'approved' ? 'FINAL_SUBMISSION_APPROVED' : 'FINAL_SUBMISSION_CORRECTIONS_REQUESTED',
          title: data.decision === 'approved' ? 'Final submission approved' : 'Final submission corrections requested',
          message:
            data.decision === 'approved'
              ? `${actor.fullName} approved final submission v${version.version_number} for "${ctx.projectTitle}".`
              : `${actor.fullName} requested corrections on final submission v${version.version_number}: ${data.feedback}`,
          projectId: ctx.projectId,
          hrefRoleMap: Object.fromEntries(memberIds.map((id) => [id, '/student/final-submission'])),
          dedupKey: `final-rev:${version.id}:${data.decision}`,
        });

        const refreshed = (await db.query(`select * from projexa.final_submissions where id = $1`, [sub.id])).rows[0];
        return buildWorkspacePayload(db, ctx, refreshed, actor);
      });
    },

    async addRequirement(actor, projectId, input) {
      const data = requirementInput(input);
      return withTx(pool, async (db) => {
        const ctx = await loadProjectContext(db, actor, projectId, { writeRole: 'mentor' });
        const sub = await ensureSubmissionContainer(db, ctx);
        const posRes = await db.query(
          `select coalesce(max(position), 3)::int + 1 as next_pos from projexa.final_submission_requirements where submission_id = $1`,
          [sub.id],
        );
        const ins = await db.query(
          `insert into projexa.final_submission_requirements(
             submission_id, project_id, req_key, name, instructions, kind, accepted_formats, is_default, is_required, position, created_by, updated_by
           )
           values($1, $2, null, $3, $4, 'file', $5::jsonb, false, $6, $7, $8, $8)
           returning id`,
          [sub.id, ctx.projectId, data.name, data.instructions, JSON.stringify(data.acceptedFormats), data.isRequired, posRes.rows[0].next_pos, actor.id],
        );
        const reqId = ins.rows[0].id;

        const members = await getActiveMemberIds(db, ctx.teamId);
        const memberIds = members.map((m) => m.id);
        await recordAuditEvent(db, {
          actorId: actor.id,
          actorRole: actor.role,
          teamId: ctx.teamId,
          projectId: ctx.projectId,
          action: 'FINAL_SUBMISSION_REQ_CREATED',
          reason: `Added ${data.isRequired ? 'required' : 'optional'} document requirement "${data.name}".`,
          metadata: { requirementId: reqId },
        });
        await notifyUsers(db, memberIds, {
          eventType: 'FINAL_SUBMISSION_REQ_ADDED',
          title: 'Final submission requirement added',
          message: `${actor.fullName} added ${data.isRequired ? 'required' : 'optional'} document "${data.name}" for ${ctx.projectTitle}.`,
          projectId: ctx.projectId,
          hrefRoleMap: Object.fromEntries(memberIds.map((id) => [id, '/student/final-submission'])),
          dedupKey: `final-req-add:${reqId}`,
        });

        const refreshed = (await db.query(`select * from projexa.final_submissions where id = $1`, [sub.id])).rows[0];
        return buildWorkspacePayload(db, ctx, refreshed, actor);
      });
    },

    async updateRequirement(actor, projectId, rawRequirementId, input) {
      const reqId = uuidParam(rawRequirementId, 'Requirement ID');
      return withTx(pool, async (db) => {
        const ctx = await loadProjectContext(db, actor, projectId, { writeRole: 'mentor' });
        const sub = await ensureSubmissionContainer(db, ctx);
        const rRes = await db.query(
          `select * from projexa.final_submission_requirements where id = $1 and submission_id = $2 for update`,
          [reqId, sub.id],
        );
        const existing = rRes.rows[0];
        if (!existing) throw notFound('Requirement not found.');
        if (existing.is_default) {
          throw forbidden('Default mandatory submission requirements cannot be edited or retired.');
        }

        if (input?.retire === true) {
          await db.query(
            `update projexa.final_submission_requirements
             set retired_at = now(), retired_by = $2, updated_by = $2, updated_at = now()
             where id = $1`,
            [reqId, actor.id],
          );
          await recordAuditEvent(db, {
            actorId: actor.id,
            actorRole: actor.role,
            teamId: ctx.teamId,
            projectId: ctx.projectId,
            action: 'FINAL_SUBMISSION_REQ_RETIRED',
            reason: `Retired custom document requirement "${existing.name}".`,
            metadata: { requirementId: reqId },
          });
        } else {
          const data = requirementInput({
            name: input?.name ?? existing.name,
            instructions: input?.instructions !== undefined ? input.instructions : existing.instructions,
            isRequired: input?.isRequired !== undefined ? input.isRequired : existing.is_required,
            acceptedFormats: input?.acceptedFormats ?? existing.accepted_formats,
          });
          const materiallyChanged = data.isRequired !== existing.is_required || data.name !== existing.name;
          await db.query(
            `update projexa.final_submission_requirements
             set name = $2, instructions = $3, is_required = $4, accepted_formats = $5::jsonb, updated_by = $6, updated_at = now()
             where id = $1`,
            [reqId, data.name, data.instructions, data.isRequired, JSON.stringify(data.acceptedFormats), actor.id],
          );
          await recordAuditEvent(db, {
            actorId: actor.id,
            actorRole: actor.role,
            teamId: ctx.teamId,
            projectId: ctx.projectId,
            action: 'FINAL_SUBMISSION_REQ_UPDATED',
            reason: `Updated custom document requirement "${data.name}".`,
            metadata: { requirementId: reqId },
          });
          if (materiallyChanged) {
            const members = await getActiveMemberIds(db, ctx.teamId);
            const memberIds = members.map((m) => m.id);
            await notifyUsers(db, memberIds, {
              eventType: 'FINAL_SUBMISSION_REQ_CHANGED',
              title: 'Final submission requirement updated',
              message: `${actor.fullName} updated "${data.name}" (${data.isRequired ? 'Required' : 'Optional'}) for ${ctx.projectTitle}.`,
              projectId: ctx.projectId,
              hrefRoleMap: Object.fromEntries(memberIds.map((id) => [id, '/student/final-submission'])),
              dedupKey: `final-req-upd:${reqId}:${Date.now()}`,
            });
          }
        }

        const refreshed = (await db.query(`select * from projexa.final_submissions where id = $1`, [sub.id])).rows[0];
        return buildWorkspacePayload(db, ctx, refreshed, actor);
      });
    },

    async listMentorQueue(actor, query = {}) {
      if (actor.role !== 'mentor') throw forbidden('Only mentors can access the final submission review queue.');
      const stateFilter = ['pending', 'submitted', 'corrections', 'approved', 'draft'].includes(query.state)
        ? query.state
        : '';

      const res = await pool.query(
        `select
           p.id as "projectId",
           p.project_code as "projectCode",
           coalesce(pv.proposal->>'title', p.title) as "projectTitle",
           t.id as "teamId",
           t.name as "teamName",
           t.group_number as "groupNumber",
           coalesce(fs.state, 'not_started') as state,
           lv.id as "latestVersionId",
           lv.version_number as "latestVersionNumber",
           lv.review_state as "latestReviewState",
           lv.submitted_at::text as "latestSubmittedAt",
           sb.full_name as "submittedByName",
           av.id as "approvedVersionId",
           av.version_number as "approvedVersionNumber",
           ar.reviewed_at::text as "approvedAt"
         from projexa.projects p
         join projexa.teams t on t.id = p.team_id
         left join projexa.project_versions pv on pv.id = p.approved_version_id
         left join projexa.final_submissions fs on fs.project_id = p.id
         left join projexa.final_submission_versions lv on lv.id = fs.latest_version_id
         left join projexa.profiles sb on sb.id = lv.submitted_by
         left join projexa.final_submission_versions av on av.id = fs.approved_version_id
         left join projexa.final_submission_reviews ar on ar.version_id = av.id
         where p.state = 'approved' and t.state = 'approved' and t.mentor_id = $1::uuid
         order by (coalesce(fs.state, 'not_started') = 'submitted') desc, lv.submitted_at desc nulls last, p.created_at desc`,
        [actor.id],
      );

      const items = stateFilter
        ? res.rows.filter((r) => (stateFilter === 'pending' ? r.state === 'submitted' : r.state === stateFilter))
        : res.rows;

      return {
        stats: {
          totalProjects: res.rows.length,
          pendingReview: res.rows.filter((r) => r.state === 'submitted').length,
          correctionsRequired: res.rows.filter((r) => r.state === 'corrections').length,
          approved: res.rows.filter((r) => r.state === 'approved').length,
        },
        items,
      };
    },

    async adminMonitoring(actor, query = {}) {
      if (actor.role !== 'admin') throw forbidden('Administrator access is required.');
      const search = cleanText(query.search, 120).toLowerCase();
      const mentorId = query.mentorId ? uuidParam(query.mentorId, 'Mentor ID') : null;
      const department = cleanText(query.department, 120).toLowerCase();
      const sessionId = query.sessionId ? uuidParam(query.sessionId, 'Session ID') : null;
      const stateFilter = ['not_started', 'draft', 'submitted', 'corrections', 'approved'].includes(query.state)
        ? query.state
        : '';

      const res = await pool.query(
        `select
           p.id as "projectId",
           p.project_code as "projectCode",
           coalesce(pv.proposal->>'title', p.title) as "projectTitle",
           t.id as "teamId",
           t.name as "teamName",
           t.group_number as "groupNumber",
           t.mentor_id as "mentorId",
           m.full_name as "mentorName",
           s.id as "sessionId",
           s.label as "sessionLabel",
           s.department,
           coalesce(fs.state, 'not_started') as state,
           fs.id as "submissionId",
           (select count(*)::int from projexa.final_submission_versions v where v.submission_id = fs.id) as "versionCount",
           lv.version_number as "latestVersionNumber",
           lv.submitted_at::text as "latestSubmittedAt",
           sb.full_name as "latestSubmittedByName",
           av.version_number as "approvedVersionNumber",
           ar.reviewed_at::text as "approvedAt",
           (select count(*)::int from projexa.final_submission_requirements r where r.submission_id = fs.id and r.retired_at is null and r.is_required = true) as "requiredCount"
         from projexa.projects p
         join projexa.teams t on t.id = p.team_id
         join projexa.academic_sessions s on s.id = t.session_id
         left join projexa.profiles m on m.id = t.mentor_id
         left join projexa.project_versions pv on pv.id = p.approved_version_id
         left join projexa.final_submissions fs on fs.project_id = p.id
         left join projexa.final_submission_versions lv on lv.id = fs.latest_version_id
         left join projexa.profiles sb on sb.id = lv.submitted_by
         left join projexa.final_submission_versions av on av.id = fs.approved_version_id
         left join projexa.final_submission_reviews ar on ar.version_id = av.id
         where p.state = 'approved' and t.state = 'approved'
         order by (coalesce(fs.state, 'not_started') = 'submitted') desc, fs.updated_at desc nulls last, p.created_at desc`,
      );

      const filtered = res.rows.filter((r) => {
        if (mentorId && r.mentorId !== mentorId) return false;
        if (sessionId && r.sessionId !== sessionId) return false;
        if (department && r.department.toLowerCase() !== department) return false;
        if (stateFilter && r.state !== stateFilter) return false;
        if (
          search &&
          !`${r.teamName} ${r.projectTitle} ${r.projectCode} ${r.mentorName ?? ''}`.toLowerCase().includes(search)
        ) {
          return false;
        }
        return true;
      });

      return {
        stats: {
          totalProjects: res.rows.length,
          notStarted: res.rows.filter((r) => r.state === 'not_started').length,
          draft: res.rows.filter((r) => r.state === 'draft').length,
          submitted: res.rows.filter((r) => r.state === 'submitted').length,
          corrections: res.rows.filter((r) => r.state === 'corrections').length,
          approved: res.rows.filter((r) => r.state === 'approved').length,
        },
        items: filtered,
      };
    },
  };
}
