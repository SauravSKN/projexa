import { randomUUID } from 'node:crypto';
import { requireAdmin, requireMentor } from '../accounts/authorization.js';
import { ApiError, uuidParam } from '../accounts/validation.js';
import { recordAuditEvent } from '../audit/auditHelper.js';
import { notifyMany } from '../notifications/notificationService.js';
import { safeRecordTeamSnapshot } from '../progress/progressService.js';
import {
  EDITABLE_EVIDENCE_STATES,
  EVIDENCE_CATEGORIES,
  EVIDENCE_KINDS,
  EVIDENCE_STATES,
  cleanText,
  parseEvidenceBody,
} from './evidenceValidation.js';

const invalid = (msg) => new ApiError(400, 'VALIDATION_ERROR', msg);
const forbidden = (msg = 'You are not authorized to perform this action.') => new ApiError(403, 'FORBIDDEN', msg);
const notFound = (msg = 'Evidence record not found.') => new ApiError(404, 'NOT_FOUND', msg);
const conflict = (msg) => new ApiError(409, 'CONFLICT', msg);

export function createEvidenceService(pool, storage, policy) {
  async function withTx(fn) {
    const db = await pool.connect();
    try {
      await db.query('begin');
      const res = await fn(db);
      await db.query('commit');
      return res;
    } catch (err) {
      await db.query('rollback').catch(() => {});
      throw err;
    } finally {
      db.release();
    }
  }

  async function loadTaskContext(db, actor, taskId, { forWrite = false, lock = false } = {}) {
    const tId = uuidParam(taskId, 'Task ID');
    const lockSql = lock ? 'for update of t' : '';
    const res = await db.query(
      `select
         t.id as task_id,
         t.project_id,
         t.certification,
         t.revision as task_revision,
         t.state as task_state,
         t.title as task_title,
         t.task_owners,
         t.evidence_owners,
         coalesce(v.proposal->>'title', p.title, tm.name) as project_title,
         p.project_code,
         p.approved_version_id,
         tm.id as team_id,
         tm.name as team_name,
         tm.mentor_id,
         s.label as session_label,
         s.department,
         s.state::text as session_state,
         m.full_name as mentor_name
       from projexa.official_tasks t
       join projexa.projects p on p.id = t.project_id
       join projexa.teams tm on tm.id = p.team_id
       join projexa.academic_sessions s on s.id = tm.session_id
       join projexa.profiles m on m.id = tm.mentor_id
       left join projexa.project_versions v on v.id = p.approved_version_id
       where t.id = $1
       ${lockSql}`,
      [tId],
    );
    const ctx = res.rows[0];
    if (!ctx) throw notFound('Official task not found.');
    if (!ctx.approved_version_id) throw conflict('Project must be approved.');

    if (actor.role === 'student') {
      const mem = await db.query(
        `select 1 from projexa.team_memberships where team_id = $1 and student_id = $2 and ended_at is null`,
        [ctx.team_id, actor.id],
      );
      if (mem.rows.length === 0) {
        throw forbidden('You do not have active membership on this project team.');
      }
      if (forWrite) {
        if (ctx.session_state !== 'active') {
          throw conflict('Academic session is closed. Evidence changes are disabled.');
        }
        if (ctx.task_state === 'cancelled') {
          throw conflict('Cancelled tasks do not accept new evidence.');
        }
        const owners = Array.isArray(ctx.task_owners) ? ctx.task_owners : [];
        if (!owners.some((o) => o.id === actor.id && o.share > 0)) {
          throw forbidden('Only students assigned to this official task can manage its evidence.');
        }
      }
    } else if (actor.role === 'mentor') {
      if (ctx.mentor_id !== actor.id) {
        throw forbidden('You are not the assigned mentor for this project.');
      }
    } else if (actor.role === 'admin') {
      if (forWrite) {
        throw forbidden('Administrators have read-only monitoring access for evidence.');
      }
    } else {
      throw forbidden();
    }

    return ctx;
  }

  async function recordEvent(db, actor, ctx, { kind, summary, reason = null, evidenceId, extra = {} }) {
    await db.query(
      `insert into projexa.workflow_events(team_id, project_id, actor_id, kind, summary, reason, details)
       values($1, $2, $3, $4, $5, $6, $7::jsonb)`,
      [
        ctx.team_id,
        ctx.project_id,
        actor.id,
        kind,
        summary,
        reason,
        JSON.stringify({ taskId: ctx.task_id, evidenceId, ...extra }),
      ],
    );
  }

  async function notifyEvidence(db, ctx, recipients, { eventType, title, message, evidenceId, priority = 'normal', dedupKey = null }) {
    const uniqueIds = [...new Set((recipients ?? []).filter(Boolean))];
    if (!uniqueIds.length) return;
    await notifyMany(
      db,
      uniqueIds.map((uid) => ({
        recipientId: uid,
        eventType,
        category: 'evidence',
        priority,
        title,
        message,
        entityType: 'evidence',
        entityId: evidenceId,
        dedupKey: dedupKey ? `${dedupKey}:${uid}` : null,
        href:
          uid === ctx.mentor_id
            ? `/mentor/tasks/${ctx.project_id}?tab=evidence&evidence=${evidenceId}`
            : `/student/work/${ctx.project_id}?tab=evidence&evidence=${evidenceId}`,
      })),
    );
  }

  async function hydrateEvidenceItems(db, rows, actor) {
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);

    const [draftFilesRes, versionsRes, versionFilesRes, profilesRes] = await Promise.all([
      db.query(
        `select df.evidence_id, f.id, f.evidence_id as "evidenceId", f.filename, f.content_type as "contentType",
                f.bytes, f.checksum, u.full_name as "uploaderName", f.created_at::text as "createdAt", f.ready_at::text as "readyAt"
         from projexa.evidence_draft_files df
         join projexa.evidence_files f on f.id = df.file_id
         join projexa.profiles u on u.id = f.uploader_id
         where df.evidence_id = any($1::uuid[]) and f.state = 'ready'
         order by f.created_at asc`,
        [ids],
      ),
      db.query(
        `select ev.id, ev.evidence_id as "evidenceId", ev.task_id as "taskId", ev.number,
                ev.task_certification as "taskCertification", ev.task_revision as "taskRevision",
                ev.body, ev.submitted_by as "submittedBy", sb.full_name as "submittedByName",
                ev.submitted_at::text as "submittedAt",
                er.decision, er.reason, er.feedback, rv.full_name as "reviewerName",
                er.reviewed_at::text as "reviewedAt"
         from projexa.evidence_versions ev
         join projexa.profiles sb on sb.id = ev.submitted_by
         left join projexa.evidence_reviews er on er.version_id = ev.id
         left join projexa.profiles rv on rv.id = er.reviewer_id
         where ev.evidence_id = any($1::uuid[])
         order by ev.number desc`,
        [ids],
      ),
      db.query(
        `select vf.version_id, f.id, f.evidence_id as "evidenceId", f.filename, f.content_type as "contentType",
                f.bytes, f.checksum, u.full_name as "uploaderName", f.created_at::text as "createdAt", f.ready_at::text as "readyAt"
         from projexa.evidence_version_files vf
         join projexa.evidence_files f on f.id = vf.file_id
         join projexa.profiles u on u.id = f.uploader_id
         where vf.evidence_id = any($1::uuid[])
         order by f.created_at asc`,
        [ids],
      ),
      db.query(`select id, full_name from projexa.profiles`),
    ]);

    const nameById = new Map(profilesRes.rows.map((p) => [p.id, p.full_name]));
    const draftFilesByEv = new Map();
    for (const f of draftFilesRes.rows) {
      if (!draftFilesByEv.has(f.evidence_id)) draftFilesByEv.set(f.evidence_id, []);
      draftFilesByEv.get(f.evidence_id).push(f);
    }

    const filesByVer = new Map();
    for (const f of versionFilesRes.rows) {
      if (!filesByVer.has(f.version_id)) filesByVer.set(f.version_id, []);
      filesByVer.get(f.version_id).push(f);
    }

    const versionsByEv = new Map();
    for (const v of versionsRes.rows) {
      if (!versionsByEv.has(v.evidenceId)) versionsByEv.set(v.evidenceId, []);
      versionsByEv.get(v.evidenceId).push(v);
    }

    return rows.map((row) => {
      const contributorIds = Array.isArray(row.contributors) ? row.contributors : [];
      const contributors = contributorIds.map((cid) => ({
        id: cid,
        name: nameById.get(cid) ?? 'Former member',
      }));
      const canSeeDraftFiles =
        actor.role === 'student' && (row.creator_id === actor.id || contributorIds.includes(actor.id));
      const rawVersions = versionsByEv.get(row.id) ?? [];
      const reopenedAfterReview = (reviewedAt) =>
        Boolean(row.task_reopened_at && reviewedAt && new Date(reviewedAt).getTime() < new Date(row.task_reopened_at).getTime());
      const versions = rawVersions.map((v) => {
        const wasReopened = reopenedAfterReview(v.reviewedAt);
        const eligible =
          v.decision === 'verified' &&
          v.taskCertification === row.task_certification &&
          row.task_state !== 'cancelled' &&
          !wasReopened;
        const requiresReverification =
          v.decision === 'verified' &&
          (v.taskCertification !== row.task_certification || wasReopened) &&
          row.task_state !== 'cancelled';
        return {
          ...v,
          currentlyEligible: eligible,
          requiresReverification,
          files: filesByVer.get(v.id) ?? [],
        };
      });
      const latestVer = versions[0] ?? null;
      const currentlyEligible =
        row.state === 'verified' && Boolean(latestVer?.currentlyEligible);
      const requiresReverification =
        Boolean(latestVer?.requiresReverification) && row.state !== 'draft';

      return {
        id: row.id,
        taskId: row.task_id,
        taskTitle: row.task_title,
        taskState: row.task_state,
        taskCertification: row.task_certification,
        projectId: row.project_id,
        projectCode: row.project_code,
        projectTitle: row.project_title,
        teamId: row.team_id,
        teamName: row.team_name,
        sessionLabel: row.session_label,
        department: row.department,
        mentorName: row.mentor_name,
        creatorId: row.creator_id,
        creatorName: row.creator_name,
        kind: row.kind,
        category: row.category,
        title: row.title,
        description: row.description,
        contributors,
        links: Array.isArray(row.links) ? row.links : [],
        state: row.state,
        revision: row.revision,
        lastVersion: row.last_version,
        currentlyEligible,
        requiresReverification,
        latestDecision: latestVer?.decision ?? null,
        latestFeedback: latestVer?.feedback ?? null,
        latestReason: latestVer?.reason ?? null,
        updatedByName: row.updated_by_name,
        updatedAt: row.updated_at,
        draftFiles: canSeeDraftFiles ? (draftFilesByEv.get(row.id) ?? []) : [],
        versions,
      };
    });
  }

  function assertEditorAccess(item, ctx, actor) {
    if (actor.role !== 'student') {
      throw forbidden('Only assigned students can edit evidence.');
    }
    const owners = Array.isArray(ctx.task_owners) ? ctx.task_owners : [];
    if (!owners.some((o) => o.id === actor.id && o.share > 0)) {
      throw forbidden('You are not currently assigned to this task.');
    }
    const contributors = Array.isArray(item.contributors) ? item.contributors : [];
    if (item.creator_id !== actor.id && !(item.kind === 'collaborative' && contributors.includes(actor.id))) {
      throw forbidden('You do not have edit permission on this evidence item.');
    }
  }

  return {
    async createDraft(actor, taskId, input = {}) {
      if (actor.role !== 'student') throw forbidden('Only assigned students can create evidence.');
      return withTx(async (db) => {
        const ctx = await loadTaskContext(db, actor, taskId, { forWrite: true, lock: true });
        const body = parseEvidenceBody(input, { actorId: actor.id, complete: false });

        const taskOwnerIds = new Set((ctx.task_owners ?? []).map((o) => o.id));
        if (body.contributors.some((cid) => !taskOwnerIds.has(cid))) {
          throw invalid('Select only students currently assigned to this official task as contributors.');
        }

        const ins = await db.query(
          `insert into projexa.evidence_items(
             task_id, project_id, creator_id, kind, category, title, description, contributors, links, updated_by
           )
           values($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $3)
           returning id, revision`,
          [
            ctx.task_id,
            ctx.project_id,
            actor.id,
            body.kind,
            body.category,
            body.title,
            body.description,
            JSON.stringify(body.contributors),
            JSON.stringify(body.links),
          ],
        );
        const created = ins.rows[0];
        await recordEvent(db, actor, ctx, {
          kind: 'EVIDENCE_DRAFT_CREATED',
          summary: `Evidence draft created · ${body.title || 'Untitled'}`,
          evidenceId: created.id,
        });
        await recordAuditEvent(db, {
          actorId: actor.id,
          actorRole: actor.role,
          teamId: ctx.team_id,
          action: 'EVIDENCE_DRAFT_CREATED',
          reason: `Created ${body.kind} evidence draft for "${ctx.task_title}".`,
          metadata: { projectId: ctx.project_id, taskId: ctx.task_id, evidenceId: created.id },
        });
        return created;
      });
    },

    async saveDraft(actor, evidenceId, input = {}) {
      const evId = uuidParam(evidenceId, 'Evidence ID');
      return withTx(async (db) => {
        const evRes = await db.query(`select * from projexa.evidence_items where id = $1 for update`, [evId]);
        const item = evRes.rows[0];
        if (!item) throw notFound();
        const ctx = await loadTaskContext(db, actor, item.task_id, { forWrite: true });
        assertEditorAccess(item, ctx, actor);

        if (!EDITABLE_EVIDENCE_STATES.includes(item.state)) {
          throw conflict('This evidence item is locked while pending review or verified.');
        }
        if (item.revision !== input.revision) {
          throw conflict('This evidence draft changed. Reload before saving.');
        }

        const body = parseEvidenceBody(input, { actorId: actor.id, complete: false });
        const taskOwnerIds = new Set((ctx.task_owners ?? []).map((o) => o.id));
        if (body.contributors.some((cid) => !taskOwnerIds.has(cid))) {
          throw invalid('Select only students currently assigned to this official task as contributors.');
        }

        const upd = await db.query(
          `update projexa.evidence_items
           set kind = $2,
               category = $3,
               title = $4,
               description = $5,
               contributors = $6::jsonb,
               links = $7::jsonb,
               revision = revision + 1,
               updated_by = $8,
               updated_at = now()
           where id = $1
           returning id, revision`,
          [
            evId,
            body.kind,
            body.category,
            body.title,
            body.description,
            JSON.stringify(body.contributors),
            JSON.stringify(body.links),
            actor.id,
          ],
        );
        return upd.rows[0];
      });
    },

    async uploadFile(actor, evidenceId, revision, validatedFile) {
      if (!storage) throw new ApiError(500, 'STORAGE_UNAVAILABLE', 'Private file storage is not configured.');
      const evId = uuidParam(evidenceId, 'Evidence ID');
      if (!Number.isSafeInteger(revision) || revision < 1) {
        throw invalid('Supply the current draft revision.');
      }

      const prep = await withTx(async (db) => {
        const evRes = await db.query(`select * from projexa.evidence_items where id = $1 for update`, [evId]);
        const item = evRes.rows[0];
        if (!item) throw notFound();
        const ctx = await loadTaskContext(db, actor, item.task_id, { forWrite: true });
        assertEditorAccess(item, ctx, actor);

        if (!EDITABLE_EVIDENCE_STATES.includes(item.state)) {
          throw conflict('Cannot upload files while evidence is pending review or verified.');
        }
        if (item.revision !== revision) {
          throw conflict('This evidence draft changed. Reload before uploading.');
        }

        const existingRes = await db.query(
          `select f.id, f.bytes, f.checksum
           from projexa.evidence_draft_files df
           join projexa.evidence_files f on f.id = df.file_id
           where df.evidence_id = $1`,
          [evId],
        );
        if (existingRes.rows.length >= policy.maxFiles) {
          throw conflict(`Maximum ${policy.maxFiles} files allowed per evidence item.`);
        }
        if (existingRes.rows.some((r) => r.checksum === validatedFile.checksum)) {
          throw conflict('This identical file is already attached to the draft.');
        }
        const totalBytes = existingRes.rows.reduce((sum, r) => sum + Number(r.bytes), 0);
        if (totalBytes + validatedFile.buffer.length > policy.maxAggregateBytes) {
          throw invalid('Total attached file size exceeds the 25 MB limit.');
        }

        const objectKey = `evidence/${ctx.task_id}/${evId}/${randomUUID()}.${validatedFile.ext}`;
        const fRes = await db.query(
          `insert into projexa.evidence_files(
             evidence_id, task_id, project_id, object_key, filename, content_type, bytes, checksum, uploader_id, state
           )
           values($1, $2, $3, $4, $5, $6, $7, $8, $9, 'pending')
           returning id`,
          [
            evId,
            ctx.task_id,
            ctx.project_id,
            objectKey,
            validatedFile.filename,
            validatedFile.type,
            validatedFile.buffer.length,
            validatedFile.checksum,
            actor.id,
          ],
        );
        return { fileId: fRes.rows[0].id, objectKey, ctx };
      });

      try {
        await storage.put(prep.objectKey, validatedFile.buffer);
        return await withTx(async (db) => {
          const evRes = await db.query(`select * from projexa.evidence_items where id = $1 for update`, [evId]);
          const item = evRes.rows[0];
          if (!item || !EDITABLE_EVIDENCE_STATES.includes(item.state) || item.revision !== revision) {
            throw conflict('Draft changed during upload. Please retry.');
          }
          await db.query(`update projexa.evidence_files set state = 'ready', ready_at = now() where id = $1`, [
            prep.fileId,
          ]);
          await db.query(`insert into projexa.evidence_draft_files(evidence_id, file_id) values($1, $2)`, [
            evId,
            prep.fileId,
          ]);
          const bump = await db.query(
            `update projexa.evidence_items
             set revision = revision + 1, updated_by = $2, updated_at = now()
             where id = $1
             returning revision`,
            [evId, actor.id],
          );
          await recordEvent(db, actor, prep.ctx, {
            kind: 'EVIDENCE_FILE_UPLOADED',
            summary: `Attached file ${validatedFile.filename} to evidence draft.`,
            evidenceId: evId,
            extra: { fileId: prep.fileId },
          });
          return { fileId: prep.fileId, revision: bump.rows[0].revision, filename: validatedFile.filename };
        });
      } catch (err) {
        await pool
          .query(`update projexa.evidence_files set state = 'abandoned' where id = $1 and state = 'pending'`, [
            prep.fileId,
          ])
          .catch(() => {});
        await storage.remove(prep.objectKey).catch(() => {});
        throw err;
      }
    },

    async removeDraftFile(actor, evidenceId, fileId, revision) {
      const evId = uuidParam(evidenceId, 'Evidence ID');
      const fId = uuidParam(fileId, 'File ID');
      const removedInfo = await withTx(async (db) => {
        const evRes = await db.query(`select * from projexa.evidence_items where id = $1 for update`, [evId]);
        const item = evRes.rows[0];
        if (!item) throw notFound();
        const ctx = await loadTaskContext(db, actor, item.task_id, { forWrite: true });
        assertEditorAccess(item, ctx, actor);

        if (!EDITABLE_EVIDENCE_STATES.includes(item.state)) {
          throw conflict('Cannot remove files while evidence is pending review or verified.');
        }
        if (item.revision !== revision) {
          throw conflict('This evidence draft changed. Reload before modifying attachments.');
        }

        const del = await db.query(
          `delete from projexa.evidence_draft_files where evidence_id = $1 and file_id = $2 returning file_id`,
          [evId, fId],
        );
        if (del.rowCount === 0) throw notFound('Draft attachment not found.');

        const refCheck = await db.query(
          `select 1 from projexa.evidence_version_files where file_id = $1 limit 1`,
          [fId],
        );
        let purgeKey = null;
        if (refCheck.rows.length === 0) {
          const fUpd = await db.query(
            `update projexa.evidence_files set state = 'purged' where id = $1 returning object_key`,
            [fId],
          );
          purgeKey = fUpd.rows[0]?.object_key ?? null;
        }

        const bump = await db.query(
          `update projexa.evidence_items set revision = revision + 1, updated_by = $2, updated_at = now() where id = $1 returning revision`,
          [evId, actor.id],
        );
        return { revision: bump.rows[0].revision, purgeKey };
      });

      if (removedInfo.purgeKey && storage) {
        await storage.remove(removedInfo.purgeKey).catch(() => {});
      }
      return { revision: removedInfo.revision };
    },

    async submitEvidence(actor, evidenceId, input = {}) {
      const evId = uuidParam(evidenceId, 'Evidence ID');
      return withTx(async (db) => {
        const evRes = await db.query(`select * from projexa.evidence_items where id = $1 for update`, [evId]);
        const item = evRes.rows[0];
        if (!item) throw notFound();
        const ctx = await loadTaskContext(db, actor, item.task_id, { forWrite: true });
        assertEditorAccess(item, ctx, actor);

        if (!EDITABLE_EVIDENCE_STATES.includes(item.state)) {
          throw conflict('This evidence item is already submitted or verified.');
        }
        if (item.revision !== input.revision) {
          throw conflict('This evidence draft changed. Reload before submitting.');
        }

        const body = parseEvidenceBody(
          input.body ?? {
            title: item.title,
            description: item.description,
            category: item.category,
            kind: item.kind,
            contributors: item.contributors,
            links: item.links,
          },
          { actorId: actor.id, complete: true },
        );

        const taskOwnerIds = new Set((ctx.task_owners ?? []).map((o) => o.id));
        if (body.contributors.some((cid) => !taskOwnerIds.has(cid))) {
          throw invalid('Select only students currently assigned to this official task as contributors.');
        }

        const filesRes = await db.query(
          `select f.id, f.state
           from projexa.evidence_draft_files df
           join projexa.evidence_files f on f.id = df.file_id
           where df.evidence_id = $1`,
          [evId],
        );
        if (filesRes.rows.some((f) => f.state !== 'ready')) {
          throw conflict('Wait for all attached files to finish uploading.');
        }
        if (filesRes.rows.length === 0 && body.links.length === 0) {
          throw invalid('Attach at least one supporting file or valid HTTPS link before submitting evidence.');
        }

        const contribRes = await db.query(
          `select id, full_name as name from projexa.profiles where id = any($1::uuid[]) order by full_name`,
          [body.contributors],
        );
        const snapshotBody = {
          title: body.title,
          description: body.description,
          category: body.category,
          kind: body.kind,
          contributors: contribRes.rows,
          links: body.links,
        };

        const nextVerNum = item.last_version + 1;
        const verIns = await db.query(
          `insert into projexa.evidence_versions(
             evidence_id, task_id, number, task_certification, task_revision, body, submitted_by
           )
           values($1, $2, $3, $4, $5, $6::jsonb, $7)
           returning id, number`,
          [
            evId,
            ctx.task_id,
            nextVerNum,
            ctx.certification,
            ctx.task_revision,
            JSON.stringify(snapshotBody),
            actor.id,
          ],
        );
        const ver = verIns.rows[0];

        await db.query(
          `insert into projexa.evidence_version_files(evidence_id, version_id, file_id)
           select evidence_id, $2, file_id from projexa.evidence_draft_files where evidence_id = $1`,
          [evId, ver.id],
        );

        const upd = await db.query(
          `update projexa.evidence_items
           set kind = $2,
               category = $3,
               title = $4,
               description = $5,
               contributors = $6::jsonb,
               links = $7::jsonb,
               state = 'submitted',
               last_version = $8,
               revision = revision + 1,
               updated_by = $9,
               updated_at = now()
           where id = $1
           returning revision`,
          [
            evId,
            body.kind,
            body.category,
            body.title,
            body.description,
            JSON.stringify(body.contributors),
            JSON.stringify(body.links),
            nextVerNum,
            actor.id,
          ],
        );

        const isResubmit = item.last_version > 0;
        const kind = isResubmit ? 'EVIDENCE_RESUBMITTED' : 'EVIDENCE_SUBMITTED';
        await recordEvent(db, actor, ctx, {
          kind,
          summary: `${isResubmit ? 'Resubmitted' : 'Submitted'} evidence v${ver.number}.0 · ${body.title}`,
          evidenceId: evId,
          extra: { versionId: ver.id, number: ver.number },
        });
        await recordAuditEvent(db, {
          actorId: actor.id,
          actorRole: actor.role,
          teamId: ctx.team_id,
          action: kind,
          reason: `Submitted evidence "${body.title}" v${ver.number}.0 for "${ctx.task_title}".`,
          metadata: { projectId: ctx.project_id, taskId: ctx.task_id, evidenceId: evId, versionId: ver.id },
        });
        await notifyEvidence(db, ctx, [ctx.mentor_id], {
          eventType: kind,
          title: isResubmit ? 'Evidence resubmitted for review' : 'New evidence submitted for review',
          message: `${actor.fullName} ${isResubmit ? 'resubmitted' : 'submitted'} "${body.title}" (v${ver.number}.0) on "${ctx.task_title}".`,
          evidenceId: evId,
          dedupKey: `ev-sub:${evId}:${ver.id}`,
        });

        return { id: evId, versionId: ver.id, number: ver.number, revision: upd.rows[0].revision, state: 'submitted' };
      });
    },

    async reviewEvidence(actor, evidenceId, input = {}) {
      requireMentor(actor, 'Only the assigned mentor can review submitted evidence.');
      const evId = uuidParam(evidenceId, 'Evidence ID');
      const versionId = uuidParam(input.versionId, 'Evidence Version ID');
      const decision = input.decision;
      const reason = cleanText(input.reason, 1500);
      const feedback = cleanText(input.feedback, 4000);

      if (!['verified', 'corrections', 'rejected'].includes(decision)) {
        throw invalid('Choose a valid evidence review decision (verified, corrections, or rejected).');
      }
      if (decision !== 'verified' && reason.length < 3) {
        throw invalid('Provide a meaningful reason for requesting corrections or rejecting evidence.');
      }

      let teamIdForSnapshot = null;
      const result = await withTx(async (db) => {
        const evRes = await db.query(`select * from projexa.evidence_items where id = $1 for update`, [evId]);
        const item = evRes.rows[0];
        if (!item) throw notFound();
        const ctx = await loadTaskContext(db, actor, item.task_id);
        teamIdForSnapshot = ctx.team_id;

        if (item.state !== 'submitted') {
          throw conflict('This evidence item is not currently awaiting review.');
        }
        if (item.revision !== input.revision) {
          throw conflict('This evidence item changed. Reload before reviewing.');
        }

        const verRes = await db.query(
          `select * from projexa.evidence_versions where id = $1 and evidence_id = $2 and number = $3`,
          [versionId, evId, item.last_version],
        );
        const ver = verRes.rows[0];
        if (!ver) {
          throw conflict('The submitted evidence version changed. Reload before reviewing.');
        }
        if (ver.task_certification !== ctx.certification) {
          throw conflict('Task certification changed since this version was submitted. Request resubmission.');
        }

        await db.query(
          `insert into projexa.evidence_reviews(version_id, reviewer_id, decision, reason, feedback)
           values($1, $2, $3, $4, $5)`,
          [ver.id, actor.id, decision, reason || null, feedback || reason],
        );

        const upd = await db.query(
          `update projexa.evidence_items
           set state = $2, revision = revision + 1, updated_by = $3, updated_at = now()
           where id = $1
           returning revision`,
          [evId, decision, actor.id],
        );

        const eventKind =
          decision === 'verified'
            ? 'EVIDENCE_VERIFIED'
            : decision === 'corrections'
              ? 'EVIDENCE_CORRECTIONS_REQUESTED'
              : 'EVIDENCE_REJECTED';

        await recordEvent(db, actor, ctx, {
          kind: eventKind,
          summary: `Evidence v${ver.number}.0 ${decision} · ${item.title}`,
          reason: reason || feedback || null,
          evidenceId: evId,
          extra: { versionId: ver.id, decision },
        });
        await recordAuditEvent(db, {
          actorId: actor.id,
          actorRole: actor.role,
          teamId: ctx.team_id,
          action: eventKind,
          reason: reason || feedback || `Marked evidence "${item.title}" v${ver.number}.0 as ${decision}.`,
          metadata: { projectId: ctx.project_id, taskId: ctx.task_id, evidenceId: evId, versionId: ver.id },
        });

        const recipients = [item.creator_id, ...(Array.isArray(item.contributors) ? item.contributors : [])];
        await notifyEvidence(db, ctx, recipients, {
          eventType: eventKind,
          title:
            decision === 'verified'
              ? 'Evidence verified'
              : decision === 'corrections'
                ? 'Evidence corrections requested'
                : 'Evidence rejected',
          message:
            decision === 'verified'
              ? `${actor.fullName} verified "${item.title}" (v${ver.number}.0).`
              : `${actor.fullName} marked "${item.title}" (v${ver.number}.0) as ${decision}. Reason: ${reason}`,
          evidenceId: evId,
          priority: decision === 'verified' ? 'normal' : 'important',
          dedupKey: `ev-rev:${ver.id}:${decision}`,
        });

        return { id: evId, versionId: ver.id, decision, revision: upd.rows[0].revision };
      });
      if (teamIdForSnapshot) {
        await safeRecordTeamSnapshot(pool, teamIdForSnapshot, `evidence_${decision}`);
      }
      return result;
    },

    async getFileContent(actor, evidenceId, fileId, { inline = false } = {}) {
      if (!storage) throw new ApiError(500, 'STORAGE_UNAVAILABLE', 'Private file storage is not configured.');
      const evId = uuidParam(evidenceId, 'Evidence ID');
      const fId = uuidParam(fileId, 'File ID');

      const res = await pool.query(
        `select f.*, ei.creator_id, ei.contributors, ei.kind
         from projexa.evidence_files f
         join projexa.evidence_items ei on ei.id = f.evidence_id
         where f.id = $1 and f.evidence_id = $2 and f.state = 'ready'`,
        [fId, evId],
      );
      const file = res.rows[0];
      if (!file) throw notFound('Evidence file not found.');

      await loadTaskContext(pool, actor, file.task_id);

      const verRef = await pool.query(
        `select 1 from projexa.evidence_version_files where file_id = $1 limit 1`,
        [fId],
      );
      const isSubmittedFile = verRef.rows.length > 0;
      if (!isSubmittedFile) {
        const contributors = Array.isArray(file.contributors) ? file.contributors : [];
        const canAccessDraft =
          actor.role === 'student' && (file.creator_id === actor.id || contributors.includes(actor.id));
        if (!canAccessDraft) {
          throw forbidden('Private draft files are restricted to the evidence author and collaborators.');
        }
      }

      const buffer = await storage.get(file.object_key);
      const safeInlineTypes = ['image/png', 'image/jpeg', 'application/pdf', 'text/plain'];
      const disposition = inline && safeInlineTypes.includes(file.content_type) ? 'inline' : 'attachment';

      return {
        buffer,
        filename: file.filename,
        contentType: file.content_type,
        disposition,
      };
    },

    async getEvidenceDetail(actor, evidenceId) {
      const evId = uuidParam(evidenceId, 'Evidence ID');
      const res = await pool.query(
        `select ei.*,
                t.title as task_title, t.state as task_state, t.certification as task_certification,
                t.reopened_at::text as task_reopened_at,
                coalesce(v.proposal->>'title', p.title, tm.name) as project_title, p.project_code,
                tm.id as team_id, tm.name as team_name,
                s.label as session_label, s.department,
                m.full_name as mentor_name,
                cr.full_name as creator_name,
                ub.full_name as updated_by_name,
                ei.updated_at::text as updated_at
         from projexa.evidence_items ei
         join projexa.official_tasks t on t.id = ei.task_id
         join projexa.projects p on p.id = ei.project_id
         join projexa.teams tm on tm.id = p.team_id
         join projexa.academic_sessions s on s.id = tm.session_id
         join projexa.profiles m on m.id = tm.mentor_id
         join projexa.profiles cr on cr.id = ei.creator_id
         join projexa.profiles ub on ub.id = ei.updated_by
         left join projexa.project_versions v on v.id = p.approved_version_id
         where ei.id = $1`,
        [evId],
      );
      const row = res.rows[0];
      if (!row) throw notFound();
      await loadTaskContext(pool, actor, row.task_id);

      if (row.state === 'draft') {
        const contributors = Array.isArray(row.contributors) ? row.contributors : [];
        const canSeeDraft =
          actor.role === 'student' && (row.creator_id === actor.id || contributors.includes(actor.id));
        if (!canSeeDraft) {
          throw forbidden('Private evidence drafts are not visible until submitted.');
        }
      }

      const [hydrated] = await hydrateEvidenceItems(pool, [row], actor);
      return hydrated;
    },

    async listEvidence(actor, query = {}) {
      const search = cleanText(query.search, 120).toLowerCase();
      const scope = String(query.scope ?? 'team');
      const taskId = query.taskId ? uuidParam(query.taskId, 'Task ID') : null;
      const projectId = query.projectId ? uuidParam(query.projectId, 'Project ID') : null;
      const contributorId = query.contributorId ? uuidParam(query.contributorId, 'Contributor ID') : null;
      const category = String(query.category ?? '').trim();
      const kind = String(query.kind ?? '').trim();
      const state = String(query.state ?? '').trim();
      const eligibility = String(query.eligibility ?? '').trim();
      const mentorId = query.mentorId ? uuidParam(query.mentorId, 'Mentor ID') : null;
      const sessionId = query.sessionId ? uuidParam(query.sessionId, 'Session ID') : null;
      const department = cleanText(query.department, 120);
      const page = Math.max(1, Math.min(10000, Number.parseInt(query.page, 10) || 1));
      const pageSize = 25;
      const offset = (page - 1) * pageSize;

      if (category && !EVIDENCE_CATEGORIES.includes(category)) throw invalid('Invalid evidence category filter.');
      if (kind && !EVIDENCE_KINDS.includes(kind)) throw invalid('Invalid evidence kind filter.');
      if (state && !EVIDENCE_STATES.includes(state)) throw invalid('Invalid evidence state filter.');

      let roleScopeSql = '$1::uuid is not null';
      if (actor.role === 'student') {
        roleScopeSql = `exists (
          select 1 from projexa.team_memberships tm2
          where tm2.team_id = tm.id and tm2.student_id = $1 and tm2.ended_at is null
        )`;
      } else if (actor.role === 'mentor') {
        roleScopeSql = 'tm.mentor_id = $1';
      } else if (actor.role !== 'admin') {
        throw forbidden();
      }

      const draftVisibilitySql =
        actor.role === 'student'
          ? `(ei.state <> 'draft' or ei.creator_id = $1::uuid or (ei.kind = 'collaborative' and ei.contributors @> jsonb_build_array($1::uuid::text)))`
          : `ei.state <> 'draft'`;

      const personalScopeSql =
        scope === 'personal' && actor.role === 'student'
          ? `and (ei.creator_id = $1::uuid or ei.contributors @> jsonb_build_array($1::uuid::text))`
          : '';

      const queueScopeSql = scope === 'queue' ? `and ei.state = 'submitted'` : '';

      const res = await pool.query(
        `select ei.*,
                t.title as task_title, t.state as task_state, t.certification as task_certification,
                t.reopened_at::text as task_reopened_at,
                coalesce(v.proposal->>'title', p.title, tm.name) as project_title, p.project_code,
                tm.id as team_id, tm.name as team_name,
                s.label as session_label, s.department,
                m.full_name as mentor_name,
                cr.full_name as creator_name,
                ub.full_name as updated_by_name,
                ei.updated_at::text as updated_at
         from projexa.evidence_items ei
         join projexa.official_tasks t on t.id = ei.task_id
         join projexa.projects p on p.id = ei.project_id
         join projexa.teams tm on tm.id = p.team_id
         join projexa.academic_sessions s on s.id = tm.session_id
         join projexa.profiles m on m.id = tm.mentor_id
         join projexa.profiles cr on cr.id = ei.creator_id
         join projexa.profiles ub on ub.id = ei.updated_by
         left join projexa.project_versions v on v.id = p.approved_version_id
         where ${roleScopeSql}
           and ${draftVisibilitySql}
           ${personalScopeSql}
           ${queueScopeSql}
           and ($2::uuid is null or ei.task_id = $2)
           and ($3::uuid is null or ei.project_id = $3)
           and ($4::uuid is null or ei.creator_id = $4::uuid or ei.contributors @> jsonb_build_array($4::uuid::text))
           and ($5::text = '' or ei.category = $5)
           and ($6::text = '' or ei.kind = $6)
           and ($7::text = '' or ei.state = $7)
           and ($8::uuid is null or tm.mentor_id = $8)
           and ($9::uuid is null or tm.session_id = $9)
           and ($10::text = '' or lower(trim(s.department)) = lower(trim($10)))
           and ($11::text = '' or lower(ei.title) like '%' || $11 || '%' or lower(t.title) like '%' || $11 || '%' or lower(tm.name) like '%' || $11 || '%')
         order by case when ei.state = 'submitted' then 0 else 1 end, ei.updated_at desc`,
        [
          actor.id,
          taskId,
          projectId,
          contributorId,
          category,
          kind,
          state,
          mentorId,
          sessionId,
          department,
          search,
        ],
      );

      let items = await hydrateEvidenceItems(pool, res.rows, actor);
      if (eligibility === 'eligible') {
        items = items.filter((i) => i.currentlyEligible);
      } else if (eligibility === 'reverification') {
        items = items.filter((i) => i.requiresReverification);
      }

      const total = items.length;
      const paged = items.slice(offset, offset + pageSize);
      return {
        items: paged,
        total,
        page,
        pageSize,
        hasNext: offset + pageSize < total,
      };
    },

    async getAdminEvidenceMonitoring(actor, query = {}) {
      requireAdmin(actor, 'Only administrators can access institutional evidence monitoring.');
      const list = await this.listEvidence(actor, { ...query, scope: 'all' });

      const [statsRes, mentorsRes, sessionsRes, deptsRes] = await Promise.all([
        pool.query(
          `select
             count(*) filter (where ei.state <> 'draft')::int as submitted,
             count(*) filter (where ei.state = 'submitted')::int as "pendingReviews",
             count(*) filter (where ei.state = 'verified')::int as verified,
             count(*) filter (where ei.state = 'corrections')::int as "correctionsRequired",
             count(*) filter (where ei.state = 'rejected')::int as rejected,
             count(*) filter (
               where ei.state = 'verified'
                 and ev.task_certification = t.certification
                 and t.state <> 'cancelled'
             )::int as "currentlyEligible",
             count(*) filter (
               where er.decision = 'verified'
                 and ev.task_certification <> t.certification
                 and t.state <> 'cancelled'
             )::int as "requiresReverification"
           from projexa.evidence_items ei
           join projexa.official_tasks t on t.id = ei.task_id
           left join projexa.evidence_versions ev on ev.evidence_id = ei.id and ev.number = ei.last_version
           left join projexa.evidence_reviews er on er.version_id = ev.id`,
        ),
        pool.query(`select id, full_name as "fullName" from projexa.profiles where role = 'mentor' and status = 'active' order by full_name asc`),
        pool.query(`select id, code, label, academic_year as "academicYear", semester, department, eligible_batches as "eligibleBatches", state::text as state, (state::text = 'active') as open from projexa.academic_sessions order by label asc`),
        pool.query(`select distinct department from projexa.academic_sessions order by department asc`),
      ]);

      return {
        stats: statsRes.rows[0],
        ...list,
        facets: {
          mentors: mentorsRes.rows,
          sessions: sessionsRes.rows,
          departments: deptsRes.rows.map((r) => r.department),
        },
      };
    },
  };
}
