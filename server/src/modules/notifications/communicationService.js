import { randomUUID } from 'node:crypto';
import { ApiError, optionalText, uuidParam } from '../accounts/validation.js';
import { validateEvidenceFile } from '../evidence/evidenceFilePolicy.js';
import { notify } from './notificationService.js';

const CATEGORIES = [
  'general_announcement',
  'important_announcement',
  'task_instruction',
  'document_request',
  'institutional_message',
];

const ADMIN_SCOPES = [
  'all_students',
  'all_mentors',
  'selected_students',
  'academic_session',
  'department',
  'division',
  'teams',
];

const MENTOR_SCOPES = ['assigned_students', 'assigned_teams', 'selected_students'];

function normalizeDept(value) {
  const upper = String(value ?? '').trim().toUpperCase();
  if (!upper) return '';
  if (upper === 'CO' || upper === 'COMPUTER ENGINEERING' || upper === 'COMPUTER SCIENCE') return 'CO';
  if (upper === 'IT' || upper === 'INFORMATION TECHNOLOGY') return 'IT';
  if (upper === 'EJ' || upper === 'ELECTRONICS ENGINEERING' || upper === 'ELECTRONICS & TELECOMMUNICATION') return 'EJ';
  return upper;
}

function normalizeExternalLink(raw) {
  const clean = optionalText(raw, 500);
  if (!clean) return null;
  if (/^https?:\/\/[^\s]+$/i.test(clean) || /^\/[^/\s\\].*$/.test(clean)) {
    return clean;
  }
  throw new ApiError(400, 'VALIDATION_ERROR', 'Attachment link must start with https://, http://, or /.');
}

function eventTypeForCategory(category, isImportant) {
  if (category === 'task_instruction') return 'COMM_TASK_INSTRUCTION';
  if (category === 'document_request') return 'COMM_DOCUMENT_REQUEST';
  if (category === 'institutional_message') return 'COMM_INSTITUTIONAL_MESSAGE';
  if (category === 'important_announcement' || isImportant) return 'COMM_IMPORTANT_ANNOUNCEMENT';
  return 'COMM_ANNOUNCEMENT';
}

function mapUploadRow(row) {
  return {
    id: row.id,
    originalName: row.originalName,
    mimeType: row.mimeType,
    sizeBytes: Number(row.sizeBytes),
    uploadedAt: row.uploadedAt,
    studentId: row.studentId,
    ...(row.studentName ? { studentName: row.studentName } : {}),
  };
}

export function createCommunicationService(pool, storage, filePolicy, emailService) {
  function requireComposer(actor) {
    if (!actor || (actor.role !== 'admin' && actor.role !== 'mentor')) {
      throw new ApiError(403, 'FORBIDDEN', 'Only Admin and Mentor accounts can send communications.');
    }
  }

  async function resolveMentorAuthorizedStudentIds(mentorId) {
    const res = await pool.query(
      `select distinct p.id
       from projexa.profiles p
       left join projexa.student_academics sa on sa.profile_id = p.id
       left join projexa.academic_sessions s on s.id = sa.academic_session_id
       where p.role = 'student'
         and p.status = 'active'
         and (
           exists (
             select 1
             from projexa.teams t
             where t.mentor_id = $1
               and t.state in ('forming', 'approved')
               and (
                 exists (
                   select 1 from projexa.team_memberships tm
                   where tm.team_id = t.id and tm.student_id = p.id and tm.ended_at is null
                 )
                 or exists (
                   select 1 from projexa.team_invitations ti
                   where ti.team_id = t.id and ti.student_id = p.id and ti.state = 'accepted' and ti.consumed_at is null
                 )
               )
           )
           or (
             s.id is not null
             and s.state = 'active'
             and projexa.student_matches_session(s, sa.department, sa.batch, sa.semester)
           )
         )`,
      [mentorId],
    );
    return new Set(res.rows.map((r) => r.id));
  }

  async function resolveRecipients(actor, targetScope, filters) {
    const isAdmin = actor.role === 'admin';
    if (isAdmin && !ADMIN_SCOPES.includes(targetScope)) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid target audience scope for Admin.');
    }
    if (!isAdmin && !MENTOR_SCOPES.includes(targetScope)) {
      throw new ApiError(403, 'FORBIDDEN', 'Mentors can only target their assigned teams, assigned students, or eligible directory students.');
    }

    if (targetScope === 'all_students') {
      const res = await pool.query(
        `select id, full_name as "fullName", email, role::text as role
         from projexa.profiles where role = 'student' and status = 'active' order by full_name asc`,
      );
      return res.rows;
    }

    if (targetScope === 'all_mentors') {
      const res = await pool.query(
        `select id, full_name as "fullName", email, role::text as role
         from projexa.profiles where role = 'mentor' and status = 'active' order by full_name asc`,
      );
      return res.rows;
    }

    if (targetScope === 'academic_session') {
      const sessionId = uuidParam(filters.sessionId, 'Academic session ID');
      const res = await pool.query(
        `select p.id, p.full_name as "fullName", p.email, p.role::text as role
         from projexa.profiles p
         join projexa.student_academics sa on sa.profile_id = p.id
         where p.role = 'student' and p.status = 'active' and sa.academic_session_id = $1
         order by p.full_name asc`,
        [sessionId],
      );
      return res.rows;
    }

    if (targetScope === 'department') {
      const dept = normalizeDept(filters.department);
      if (!dept) throw new ApiError(400, 'VALIDATION_ERROR', 'Select a department.');
      const res = await pool.query(
        `select p.id, p.full_name as "fullName", p.email, p.role::text as role, sa.department
         from projexa.profiles p
         join projexa.student_academics sa on sa.profile_id = p.id
         where p.role = 'student' and p.status = 'active'`,
      );
      return res.rows.filter((r) => normalizeDept(r.department) === dept);
    }

    if (targetScope === 'division') {
      const dept = normalizeDept(filters.department);
      const division = String(filters.division ?? '').trim().toUpperCase();
      if (!division) throw new ApiError(400, 'VALIDATION_ERROR', 'Select a division.');
      const res = await pool.query(
        `select p.id, p.full_name as "fullName", p.email, p.role::text as role, sa.department, sa.division
         from projexa.profiles p
         join projexa.student_academics sa on sa.profile_id = p.id
         where p.role = 'student' and p.status = 'active'`,
      );
      return res.rows.filter(
        (r) => String(r.division ?? '').trim().toUpperCase() === division && (!dept || normalizeDept(r.department) === dept),
      );
    }

    if (targetScope === 'teams' || targetScope === 'assigned_teams') {
      const teamIds = Array.isArray(filters.teamIds) ? filters.teamIds.map((id) => uuidParam(id, 'Team ID')) : [];
      if (!teamIds.length) throw new ApiError(400, 'VALIDATION_ERROR', 'Select at least one team.');
      if (!isAdmin) {
        const ownedRes = await pool.query(
          `select id from projexa.teams where id = any($1::uuid[]) and mentor_id = $2 and state in ('forming', 'approved')`,
          [teamIds, actor.id],
        );
        if (ownedRes.rows.length !== new Set(teamIds).size) {
          throw new ApiError(403, 'FORBIDDEN', 'You can only send messages to teams assigned to you.');
        }
      }
      const res = await pool.query(
        `select distinct p.id, p.full_name as "fullName", p.email, p.role::text as role
         from projexa.teams t
         join projexa.profiles p on p.role = 'student' and p.status = 'active'
         where t.id = any($1::uuid[])
           and t.state in ('forming', 'approved')
           and (
             exists (
               select 1 from projexa.team_memberships tm
               where tm.team_id = t.id and tm.student_id = p.id and tm.ended_at is null
             )
             or exists (
               select 1 from projexa.team_invitations ti
               where ti.team_id = t.id and ti.student_id = p.id and ti.state = 'accepted' and ti.consumed_at is null
             )
           )
         order by p.full_name asc`,
        [teamIds],
      );
      return res.rows;
    }

    if (targetScope === 'assigned_students') {
      const res = await pool.query(
        `select distinct p.id, p.full_name as "fullName", p.email, p.role::text as role
         from projexa.teams t
         join projexa.profiles p on p.role = 'student' and p.status = 'active'
         where t.mentor_id = $1
           and t.state in ('forming', 'approved')
           and (
             exists (
               select 1 from projexa.team_memberships tm
               where tm.team_id = t.id and tm.student_id = p.id and tm.ended_at is null
             )
             or exists (
               select 1 from projexa.team_invitations ti
               where ti.team_id = t.id and ti.student_id = p.id and ti.state = 'accepted' and ti.consumed_at is null
             )
           )
         order by p.full_name asc`,
        [actor.id],
      );
      return res.rows;
    }

    if (targetScope === 'selected_students') {
      const studentIds = Array.isArray(filters.studentIds)
        ? [...new Set(filters.studentIds.map((id) => uuidParam(id, 'Student ID')))]
        : [];
      if (!studentIds.length) throw new ApiError(400, 'VALIDATION_ERROR', 'Select at least one student.');
      if (!isAdmin) {
        const authorizedIds = await resolveMentorAuthorizedStudentIds(actor.id);
        for (const sid of studentIds) {
          if (!authorizedIds.has(sid)) {
            throw new ApiError(403, 'FORBIDDEN', 'You cannot send messages to unauthorized students or other mentors.');
          }
        }
      }
      const res = await pool.query(
        `select id, full_name as "fullName", email, role::text as role
         from projexa.profiles
         where id = any($1::uuid[]) and role = 'student' and status = 'active'
         order by full_name asc`,
        [studentIds],
      );
      if (res.rows.length !== studentIds.length) {
        throw new ApiError(403, 'FORBIDDEN', 'All selected recipients must be active student accounts.');
      }
      return res.rows;
    }

    return [];
  }

  async function buildAudienceOptions(actor) {
    if (actor.role === 'student') return null;

    if (actor.role === 'admin') {
      const [sessionsRes, teamsRes, studentsRes] = await Promise.all([
        pool.query(
          `select id, code, label, department
           from projexa.academic_sessions
           where state = 'active'
           order by created_at desc`,
        ),
        pool.query(
          `select
             t.id,
             t.name,
             t.group_number as "groupNumber",
             t.department,
             t.division,
             s.label as "sessionLabel"
           from projexa.teams t
           join projexa.academic_sessions s on s.id = t.session_id
           where t.state in ('forming', 'approved')
           order by t.created_at desc`,
        ),
        pool.query(
          `select
             p.id,
             p.full_name as "fullName",
             sa.enrollment as "enrollmentNumber",
             sa.department,
             sa.division,
             sa.academic_session_id as "sessionId"
           from projexa.profiles p
           left join projexa.student_academics sa on sa.profile_id = p.id
           where p.role = 'student' and p.status = 'active'
           order by p.full_name asc`,
        ),
      ]);

      const departments = [...new Set(
        studentsRes.rows.map((s) => normalizeDept(s.department)).filter(Boolean),
      )].sort();
      const divisions = [...new Set(
        studentsRes.rows.map((s) => String(s.division ?? '').trim().toUpperCase()).filter(Boolean),
      )].sort();

      return {
        sessions: sessionsRes.rows,
        departments,
        divisions,
        teams: teamsRes.rows,
        students: studentsRes.rows,
      };
    }

    const [teamsRes, studentsRes] = await Promise.all([
      pool.query(
        `select
           t.id,
           t.name,
           t.group_number as "groupNumber",
           t.department,
           t.division,
           s.label as "sessionLabel"
         from projexa.teams t
         join projexa.academic_sessions s on s.id = t.session_id
         where t.mentor_id = $1 and t.state in ('forming', 'approved')
         order by t.created_at desc`,
        [actor.id],
      ),
      pool.query(
        `select distinct
           p.id,
           p.full_name as "fullName",
           sa.enrollment as "enrollmentNumber",
           sa.department,
           sa.division,
           sa.academic_session_id as "sessionId"
         from projexa.profiles p
         left join projexa.student_academics sa on sa.profile_id = p.id
         left join projexa.academic_sessions s on s.id = sa.academic_session_id
         where p.role = 'student'
           and p.status = 'active'
           and (
             exists (
               select 1
               from projexa.teams t
               where t.mentor_id = $1
                 and t.state in ('forming', 'approved')
                 and (
                   exists (
                     select 1 from projexa.team_memberships tm
                     where tm.team_id = t.id and tm.student_id = p.id and tm.ended_at is null
                   )
                   or exists (
                     select 1 from projexa.team_invitations ti
                     where ti.team_id = t.id and ti.student_id = p.id and ti.state = 'accepted' and ti.consumed_at is null
                   )
                 )
             )
             or (
               s.id is not null
               and s.state = 'active'
               and projexa.student_matches_session(s, sa.department, sa.batch, sa.semester)
             )
           )
         order by p.full_name asc`,
        [actor.id],
      ),
    ]);

    return {
      sessions: [],
      departments: [],
      divisions: [],
      teams: teamsRes.rows,
      students: studentsRes.rows,
    };
  }

  async function deliverImportantEmails(broadcast, deliveries) {
    if (!broadcast.isImportant || !deliveries.length) return;
    for (const d of deliveries) {
      if (d.emailStatus === 'sent') continue;
      const subject = `[PROJEXA Important] ${broadcast.title}`;
      const text = [
        broadcast.title,
        '',
        broadcast.message,
        broadcast.submissionInstructions ? `\nSubmission instructions: ${broadcast.submissionInstructions}` : '',
        broadcast.submissionDeadline ? `\nDeadline: ${new Date(broadcast.submissionDeadline).toLocaleString()}` : '',
        broadcast.externalLink ? `\nLink: ${broadcast.externalLink}` : '',
        '\nOpen PROJEXA Notifications Center to view details.',
      ]
        .filter(Boolean)
        .join('\n');

      const result = await emailService.sendImportantEmail({
        to: d.email,
        subject,
        text,
      });

      await pool.query(
        `update projexa.communication_deliveries
         set email_status = $2,
             email_error = $3,
             email_attempts = email_attempts + 1,
             email_sent_at = case when $2 = 'sent' then now() else email_sent_at end
         where id = $1`,
        [d.deliveryId, result.status, result.error],
      );
    }
  }

  return {
    async getWorkspace(actor) {
      const [inboxRes, sentRes, audienceOptions] = await Promise.all([
        pool.query(
          `select
             b.id as "broadcastId",
             d.id as "deliveryId",
             b.category,
             b.title,
             b.message,
             b.is_important as "isImportant",
             b.external_link as "externalLink",
             b.submission_instructions as "submissionInstructions",
             b.submission_deadline::text as "submissionDeadline",
             b.requires_acknowledgement as "requiresAcknowledgement",
             b.requires_upload as "requiresUpload",
             b.sender_id as "senderId",
             sender.full_name as "senderName",
             b.sender_role as "senderRole",
             d.read_at::text as "readAt",
             d.acknowledged_at::text as "acknowledgedAt",
             d.email_status as "emailStatus",
             b.created_at::text as "createdAt"
           from projexa.communication_deliveries d
           join projexa.communication_broadcasts b on b.id = d.broadcast_id
           join projexa.profiles sender on sender.id = b.sender_id
           where d.recipient_id = $1
           order by b.created_at desc`,
          [actor.id],
        ),
        actor.role === 'student'
          ? Promise.resolve({ rows: [] })
          : pool.query(
              `select
                 b.id,
                 b.category,
                 b.title,
                 b.message,
                 b.is_important as "isImportant",
                 b.external_link as "externalLink",
                 b.submission_instructions as "submissionInstructions",
                 b.submission_deadline::text as "submissionDeadline",
                 b.requires_acknowledgement as "requiresAcknowledgement",
                 b.requires_upload as "requiresUpload",
                 b.target_scope as "targetScope",
                 b.target_filters as "targetFilters",
                 b.sender_id as "senderId",
                 sender.full_name as "senderName",
                 b.sender_role as "senderRole",
                 b.created_at::text as "createdAt"
               from projexa.communication_broadcasts b
               join projexa.profiles sender on sender.id = b.sender_id
               where ($1 = 'admin' or b.sender_id = $2)
               order by b.created_at desc`,
              [actor.role, actor.id],
            ),
        buildAudienceOptions(actor),
      ]);

      const inboxDeliveryIds = inboxRes.rows.map((r) => r.deliveryId);
      const inboxUploadsMap = new Map();
      if (inboxDeliveryIds.length) {
        const upRes = await pool.query(
          `select
             u.id,
             u.delivery_id as "deliveryId",
             u.original_name as "originalName",
             u.mime_type as "mimeType",
             u.size_bytes as "sizeBytes",
             u.uploaded_at::text as "uploadedAt",
             u.student_id as "studentId"
           from projexa.communication_uploads u
           where u.delivery_id = any($1::uuid[])
           order by u.uploaded_at desc`,
          [inboxDeliveryIds],
        );
        for (const u of upRes.rows) {
          const arr = inboxUploadsMap.get(u.deliveryId) ?? [];
          arr.push(mapUploadRow(u));
          inboxUploadsMap.set(u.deliveryId, arr);
        }
      }

      const inbox = inboxRes.rows.map((row) => ({
        ...row,
        uploads: inboxUploadsMap.get(row.deliveryId) ?? [],
      }));

      let sent = [];
      if (sentRes.rows.length) {
        const broadcastIds = sentRes.rows.map((b) => b.id);
        const [recRes, sentUpRes] = await Promise.all([
          pool.query(
            `select
               d.id as "deliveryId",
               d.broadcast_id as "broadcastId",
               d.recipient_id as "recipientId",
               p.full_name as "recipientName",
               p.role::text as "recipientRole",
               sa.department,
               sa.division,
               d.read_at::text as "readAt",
               d.acknowledged_at::text as "acknowledgedAt",
               d.email_status as "emailStatus",
               d.email_error as "emailError",
               d.email_attempts as "emailAttempts"
             from projexa.communication_deliveries d
             join projexa.profiles p on p.id = d.recipient_id
             left join projexa.student_academics sa on sa.profile_id = p.id
             where d.broadcast_id = any($1::uuid[])
             order by p.full_name asc`,
            [broadcastIds],
          ),
          pool.query(
            `select
               u.id,
               u.delivery_id as "deliveryId",
               u.original_name as "originalName",
               u.mime_type as "mimeType",
               u.size_bytes as "sizeBytes",
               u.uploaded_at::text as "uploadedAt",
               u.student_id as "studentId",
               p.full_name as "studentName"
             from projexa.communication_uploads u
             join projexa.profiles p on p.id = u.student_id
             where u.broadcast_id = any($1::uuid[])
             order by u.uploaded_at desc`,
            [broadcastIds],
          ),
        ]);

        const uploadsByDelivery = new Map();
        for (const u of sentUpRes.rows) {
          const arr = uploadsByDelivery.get(u.deliveryId) ?? [];
          arr.push(mapUploadRow(u));
          uploadsByDelivery.set(u.deliveryId, arr);
        }

        const recByBroadcast = new Map();
        for (const r of recRes.rows) {
          const arr = recByBroadcast.get(r.broadcastId) ?? [];
          arr.push({
            deliveryId: r.deliveryId,
            recipientId: r.recipientId,
            recipientName: r.recipientName,
            recipientRole: r.recipientRole,
            department: r.department,
            division: r.division,
            readAt: r.readAt,
            acknowledgedAt: r.acknowledgedAt,
            emailStatus: r.emailStatus,
            emailError: r.emailError,
            emailAttempts: Number(r.emailAttempts),
            uploads: uploadsByDelivery.get(r.deliveryId) ?? [],
          });
          recByBroadcast.set(r.broadcastId, arr);
        }

        sent = sentRes.rows.map((b) => {
          const recipients = recByBroadcast.get(b.id) ?? [];
          return {
            ...b,
            totalRecipients: recipients.length,
            readCount: recipients.filter((r) => Boolean(r.readAt)).length,
            acknowledgedCount: recipients.filter((r) => Boolean(r.acknowledgedAt)).length,
            uploadedRecipientCount: recipients.filter((r) => r.uploads.length > 0).length,
            emailSentCount: recipients.filter((r) => r.emailStatus === 'sent').length,
            emailFailedCount: recipients.filter((r) => r.emailStatus === 'failed').length,
            emailUnconfiguredCount: recipients.filter((r) => r.emailStatus === 'unconfigured').length,
            recipients,
          };
        });
      }

      return {
        emailService: emailService.getPublicStatus(),
        inbox,
        sent,
        audienceOptions,
      };
    },

    async createBroadcast(actor, body = {}) {
      requireComposer(actor);

      const category = String(body.category ?? '').trim();
      if (!CATEGORIES.includes(category)) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'Choose a valid message category.');
      }
      const title = optionalText(body.title, 140);
      if (!title || title.length < 3) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'Title must be at least 3 characters.');
      }
      const message = optionalText(body.message, 2000);
      if (!message || message.length < 3) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'Message description must be at least 3 characters.');
      }

      const isImportant = Boolean(body.isImportant) || category === 'important_announcement';
      const externalLink = normalizeExternalLink(body.externalLink);
      const submissionInstructions = optionalText(body.submissionInstructions, 1000);
      let submissionDeadline = null;
      if (body.submissionDeadline) {
        const parsed = new Date(body.submissionDeadline);
        if (Number.isNaN(parsed.getTime())) {
          throw new ApiError(400, 'VALIDATION_ERROR', 'Provide a valid submission deadline.');
        }
        submissionDeadline = parsed.toISOString();
      }

      const requiresAcknowledgement = Boolean(body.requiresAcknowledgement);
      const requiresUpload = Boolean(body.requiresUpload) || category === 'document_request';
      const targetScope = String(body.targetScope ?? '').trim();
      const targetFilters = body.targetFilters && typeof body.targetFilters === 'object' ? body.targetFilters : {};

      const recipients = await resolveRecipients(actor, targetScope, targetFilters);
      if (!recipients.length) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'No active recipients match the selected target audience.');
      }

      const eventType = eventTypeForCategory(category, isImportant);
      const client = await pool.connect();
      let broadcast;
      const deliveries = [];

      try {
        await client.query('begin');
        const bRes = await client.query(
          `insert into projexa.communication_broadcasts (
             sender_id, sender_role, category, title, message, is_important,
             external_link, submission_instructions, submission_deadline,
             requires_acknowledgement, requires_upload, target_scope, target_filters
           ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb)
           returning
             id,
             category,
             title,
             message,
             is_important as "isImportant",
             external_link as "externalLink",
             submission_instructions as "submissionInstructions",
             submission_deadline::text as "submissionDeadline",
             requires_acknowledgement as "requiresAcknowledgement",
             requires_upload as "requiresUpload",
             created_at::text as "createdAt"`,
          [
            actor.id,
            actor.role,
            category,
            title,
            message,
            isImportant,
            externalLink,
            submissionInstructions,
            submissionDeadline,
            requiresAcknowledgement,
            requiresUpload,
            targetScope,
            JSON.stringify(targetFilters),
          ],
        );
        broadcast = bRes.rows[0];

        for (const r of recipients) {
          const notifId = await notify(client, {
            recipientId: r.id,
            eventType,
            title,
            message,
            entityType: 'communication',
            entityId: broadcast.id,
            href: `/${r.role}/notifications`,
            dedupKey: `comm:${broadcast.id}`,
          });

          const dRes = await client.query(
            `insert into projexa.communication_deliveries (
               broadcast_id, recipient_id, notification_id, email_status
             ) values ($1, $2, $3, $4)
             returning id`,
            [broadcast.id, r.id, notifId, isImportant ? 'pending' : 'not_required'],
          );
          deliveries.push({
            deliveryId: dRes.rows[0].id,
            recipientId: r.id,
            email: r.email,
            emailStatus: isImportant ? 'pending' : 'not_required',
          });
        }

        await client.query('commit');
      } catch (err) {
        await client.query('rollback');
        throw err;
      } finally {
        client.release();
      }

      await deliverImportantEmails(broadcast, deliveries);

      return {
        id: broadcast.id,
        recipientCount: recipients.length,
        isImportant,
      };
    },

    async markCommunicationRead(actor, broadcastId) {
      const id = uuidParam(broadcastId, 'Communication ID');
      const res = await pool.query(
        `update projexa.communication_deliveries
         set read_at = coalesce(read_at, now())
         where broadcast_id = $1 and recipient_id = $2
         returning id, notification_id as "notificationId", read_at::text as "readAt"`,
        [id, actor.id],
      );
      if (!res.rows[0]) {
        throw new ApiError(404, 'NOT_FOUND', 'Communication item not found.');
      }
      if (res.rows[0].notificationId) {
        await pool.query(
          `update projexa.notifications set read_at = coalesce(read_at, now()) where id = $1 and recipient_id = $2`,
          [res.rows[0].notificationId, actor.id],
        );
      }
      return { id: res.rows[0].id, readAt: res.rows[0].readAt };
    },

    async acknowledgeCommunication(actor, broadcastId) {
      const id = uuidParam(broadcastId, 'Communication ID');
      const res = await pool.query(
        `update projexa.communication_deliveries
         set read_at = coalesce(read_at, now()),
             acknowledged_at = coalesce(acknowledged_at, now())
         where broadcast_id = $1 and recipient_id = $2
         returning id, notification_id as "notificationId", read_at::text as "readAt", acknowledged_at::text as "acknowledgedAt"`,
        [id, actor.id],
      );
      if (!res.rows[0]) {
        throw new ApiError(404, 'NOT_FOUND', 'Communication item not found.');
      }
      if (res.rows[0].notificationId) {
        await pool.query(
          `update projexa.notifications set read_at = coalesce(read_at, now()) where id = $1 and recipient_id = $2`,
          [res.rows[0].notificationId, actor.id],
        );
      }
      return {
        id: res.rows[0].id,
        readAt: res.rows[0].readAt,
        acknowledgedAt: res.rows[0].acknowledgedAt,
      };
    },

    async uploadDocument(actor, broadcastId, { buffer, filename }) {
      if (actor.role !== 'student') {
        throw new ApiError(403, 'FORBIDDEN', 'Only student recipients can upload requested documents.');
      }
      if (!storage) {
        throw new ApiError(503, 'STORAGE_UNAVAILABLE', 'File storage is not configured.');
      }
      const id = uuidParam(broadcastId, 'Communication ID');
      const delRes = await pool.query(
        `select
           d.id as "deliveryId",
           d.notification_id as "notificationId",
           b.requires_upload as "requiresUpload",
           b.category
         from projexa.communication_deliveries d
         join projexa.communication_broadcasts b on b.id = d.broadcast_id
         where d.broadcast_id = $1 and d.recipient_id = $2`,
        [id, actor.id],
      );
      const delivery = delRes.rows[0];
      if (!delivery) {
        throw new ApiError(403, 'FORBIDDEN', 'You are not a recipient of this communication.');
      }
      if (!delivery.requiresUpload && delivery.category !== 'document_request') {
        throw new ApiError(400, 'VALIDATION_ERROR', 'This message does not accept document uploads.');
      }

      const validated = validateEvidenceFile(buffer, filename, filePolicy);
      const existingDup = await pool.query(
        `select id from projexa.communication_uploads
         where delivery_id = $1 and original_name = $2 and sha256 = $3`,
        [delivery.deliveryId, validated.filename, validated.checksum],
      );
      if (existingDup.rows[0]) {
        throw new ApiError(409, 'DUPLICATE_UPLOAD', 'This exact file has already been uploaded for this request.');
      }

      const objectKey = `communications/${id}/${actor.id}/${randomUUID()}-${validated.filename}`;
      await storage.put({ key: objectKey, buffer: validated.buffer, contentType: validated.type });

      const insRes = await pool.query(
        `insert into projexa.communication_uploads (
           delivery_id, broadcast_id, student_id, object_key, original_name, mime_type, size_bytes, sha256
         ) values ($1, $2, $3, $4, $5, $6, $7, $8)
         returning
           id,
           original_name as "originalName",
           mime_type as "mimeType",
           size_bytes as "sizeBytes",
           uploaded_at::text as "uploadedAt",
           student_id as "studentId"`,
        [
          delivery.deliveryId,
          id,
          actor.id,
          objectKey,
          validated.filename,
          validated.type,
          validated.buffer.length,
          validated.checksum,
        ],
      );

      await pool.query(
        `update projexa.communication_deliveries set read_at = coalesce(read_at, now()) where id = $1`,
        [delivery.deliveryId],
      );
      if (delivery.notificationId) {
        await pool.query(
          `update projexa.notifications set read_at = coalesce(read_at, now()) where id = $1`,
          [delivery.notificationId],
        );
      }

      return mapUploadRow(insRes.rows[0]);
    },

    async downloadUpload(actor, uploadId) {
      if (!storage) {
        throw new ApiError(503, 'STORAGE_UNAVAILABLE', 'File storage is not configured.');
      }
      const id = uuidParam(uploadId, 'Upload ID');
      const res = await pool.query(
        `select
           u.id,
           u.student_id as "studentId",
           u.object_key as "objectKey",
           u.original_name as "originalName",
           u.mime_type as "mimeType",
           b.sender_id as "senderId"
         from projexa.communication_uploads u
         join projexa.communication_broadcasts b on b.id = u.broadcast_id
         where u.id = $1`,
        [id],
      );
      const row = res.rows[0];
      if (!row) {
        throw new ApiError(404, 'NOT_FOUND', 'Uploaded document not found.');
      }

      let authorized = actor.role === 'admin' || actor.id === row.studentId || (actor.role === 'mentor' && row.senderId === actor.id);
      if (!authorized && actor.role === 'mentor') {
        const mentorTeamRes = await pool.query(
          `select 1
           from projexa.team_memberships tm
           join projexa.teams t on t.id = tm.team_id
           where tm.student_id = $1 and tm.ended_at is null and t.mentor_id = $2 and t.state in ('forming', 'approved')
           limit 1`,
          [row.studentId, actor.id],
        );
        authorized = mentorTeamRes.rows.length > 0;
      }

      if (!authorized) {
        throw new ApiError(403, 'FORBIDDEN', 'You are not authorized to download this document.');
      }

      const buffer = await storage.get({ key: row.objectKey });
      return {
        buffer,
        filename: row.originalName,
        contentType: row.mimeType,
      };
    },

    async retryImportantEmails(actor, broadcastId) {
      requireComposer(actor);
      const id = uuidParam(broadcastId, 'Communication ID');
      const bRes = await pool.query(
        `select
           id,
           sender_id as "senderId",
           title,
           message,
           is_important as "isImportant",
           external_link as "externalLink",
           submission_instructions as "submissionInstructions",
           submission_deadline::text as "submissionDeadline"
         from projexa.communication_broadcasts
         where id = $1`,
        [id],
      );
      const broadcast = bRes.rows[0];
      if (!broadcast) {
        throw new ApiError(404, 'NOT_FOUND', 'Communication broadcast not found.');
      }
      if (actor.role !== 'admin' && broadcast.senderId !== actor.id) {
        throw new ApiError(403, 'FORBIDDEN', 'You can only retry email delivery for your own broadcasts.');
      }
      if (!broadcast.isImportant) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'Email delivery is only enabled for important messages.');
      }

      const dRes = await pool.query(
        `select
           d.id as "deliveryId",
           d.recipient_id as "recipientId",
           d.email_status as "emailStatus",
           p.email
         from projexa.communication_deliveries d
         join projexa.profiles p on p.id = d.recipient_id
         where d.broadcast_id = $1 and d.email_status in ('failed', 'unconfigured', 'pending')`,
        [id],
      );

      await deliverImportantEmails(broadcast, dRes.rows);

      const summaryRes = await pool.query(
        `select
           count(*) filter (where email_status = 'sent')::int as "sentCount",
           count(*) filter (where email_status = 'failed')::int as "failedCount",
           count(*) filter (where email_status = 'unconfigured')::int as "unconfiguredCount"
         from projexa.communication_deliveries
         where broadcast_id = $1`,
        [id],
      );
      return summaryRes.rows[0];
    },
  };
}
