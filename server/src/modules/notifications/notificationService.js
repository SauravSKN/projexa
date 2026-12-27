import { ApiError, uuidParam } from '../accounts/validation.js';

export function assertSafeHref(href) {
  if (typeof href !== 'string') return '/';
  const clean = href.trim();
  if (clean === '/') return '/';
  if (!/^\/[^/\s\\].*$/.test(clean) || clean.length > 200 || /^\/.*:/.test(clean)) {
    return '/';
  }
  return clean;
}

export function resolveNotificationMeta(eventType) {
  const type = String(eventType ?? '');
  let category = 'team';
  if (type.startsWith('ACCOUNT_')) category = 'account';
  else if (type.startsWith('ACADEMIC_')) category = 'academic_updates';
  else if (type.startsWith('TEAM_REQUEST_')) category = 'student_requests';
  else if (type.startsWith('PROPOSAL_') || type.startsWith('MODIFICATION_')) category = 'project';
  else if (type.startsWith('TASK_')) category = 'task';
  else if (type.startsWith('EVIDENCE_')) category = 'evidence';
  else if (type.startsWith('MILESTONE_')) category = 'milestone';
  else if (type.startsWith('MEETING_') || type.startsWith('ATTENDANCE_')) category = 'meeting';
  else if (type.startsWith('FINAL_SUBMISSION_')) category = 'final_submission';
  else if (type === 'COMM_TASK_INSTRUCTION') category = 'task_instruction';
  else if (type === 'COMM_DOCUMENT_REQUEST') category = 'document_request';
  else if (type.startsWith('COMM_')) category = 'announcement';

  let priority = 'normal';
  if (
    ['TEAM_MEMBER_REMOVED', 'TEAM_INCOMPLETE', 'ACCOUNT_DEACTIVATED', 'PROPOSAL_REJECTED', 'MODIFICATION_REJECTED'].includes(
      type,
    )
  ) {
    priority = 'urgent';
  } else if (
    [
      'TEAM_INVITATION_SENT',
      'TEAM_INVITATION_REMINDER',
      'TEAM_FINALIZED',
      'TEAM_LEADER_APPOINTED',
      'TEAM_LEADER_REASSIGNED',
      'TEAM_REQUEST_SUBMITTED',
      'TEAM_REQUEST_APPROVED',
      'TEAM_REQUEST_REJECTED',
      'PROPOSAL_SUBMITTED',
      'PROPOSAL_RESUBMITTED',
      'PROPOSAL_CORRECTIONS_REQUESTED',
      'PROPOSAL_APPROVED',
      'MODIFICATION_SUBMITTED',
      'MODIFICATION_CORRECTIONS_REQUESTED',
      'MODIFICATION_APPROVED',
      'MILESTONE_PROPOSAL_SUBMITTED',
      'MILESTONE_MODIFICATION_SUBMITTED',
      'MILESTONE_CORRECTIONS_REQUESTED',
      'MILESTONE_COMPLETION_CORRECTIONS',
      'MILESTONE_PROPOSAL_DENIED',
      'MILESTONE_REOPENED',
      'MILESTONE_EXTENSION_REQUESTED',
      'MEETING_REQUEST_SUBMITTED',
      'MEETING_MODIFIED_APPROVED',
      'MEETING_REQUEST_CORRECTIONS',
      'MEETING_REQUEST_REJECTED',
      'MEETING_RESCHEDULED',
      'MEETING_CANCELLED',
      'MEETING_REMINDER',
      'MEETING_NOT_HELD',
      'MEETING_REPORT_REQUIRED',
      'MEETING_REPORT_AUTHORIZED',
      'MEETING_REPORT_SUBMITTED',
      'MEETING_REPORT_CHANGES_REQUESTED',
      'MEETING_REPORT_APPROVED',
      'OFFICIAL_TASK_ASSIGNED',
      'ATTENDANCE_CORRECTION_REQUESTED',
      'ATTENDANCE_CORRECTION_APPROVED',
      'ATTENDANCE_CORRECTION_REJECTED',
      'ATTENDANCE_CORRECTED',
      'FINAL_SUBMISSION_RECEIVED',
      'FINAL_SUBMISSION_UPDATED',
      'FINAL_SUBMISSION_CORRECTIONS_REQUESTED',
      'FINAL_SUBMISSION_APPROVED',
      'FINAL_SUBMISSION_REQ_ADDED',
      'FINAL_SUBMISSION_REQ_CHANGED',
      'COMM_IMPORTANT_ANNOUNCEMENT',
      'COMM_INSTITUTIONAL_MESSAGE',
    ].includes(type)
  ) {
    priority = 'important';
  }
  return { category, priority };
}

export async function notify(db, {
  recipientId,
  eventType,
  title,
  message,
  entityType = null,
  entityId = null,
  href = '/',
  dedupKey = null,
}) {
  if (!recipientId || !eventType || !title || !message) return null;
  const safeHref = assertSafeHref(href);
  const { category, priority } = resolveNotificationMeta(eventType);
  const res = await db.query(
    `insert into projexa.notifications (
       recipient_id, event_type, category, priority, title, message, entity_type, entity_id, href, dedup_key
     ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     on conflict (recipient_id, dedup_key) do nothing
     returning id`,
    [
      recipientId,
      String(eventType).slice(0, 80),
      category,
      priority,
      String(title).trim().slice(0, 140),
      String(message).trim().slice(0, 500),
      entityType,
      entityId,
      safeHref,
      dedupKey,
    ],
  );
  return res.rows[0]?.id ?? null;
}

export async function notifyMany(db, recipients) {
  for (const item of recipients) {
    await notify(db, item);
  }
}

export function createNotificationService(pool) {
  return {
    async listForUser(actor, { unreadOnly = false, category = '', page = 1, pageSize = 20 } = {}) {
      const safePage = Math.max(1, Number(page) || 1);
      const safeSize = Math.min(50, Math.max(1, Number(pageSize) || 20));
      const offset = (safePage - 1) * safeSize;
      const validCategories = ['team', 'student_requests', 'account', 'academic_updates', 'project', 'task', 'evidence', 'milestone', 'meeting', 'final_submission', 'announcement', 'task_instruction', 'document_request'];
      const safeCategory = validCategories.includes(category) ? category : '';
      const where = `
        where recipient_id = $1
          ${unreadOnly ? 'and read_at is null' : ''}
          and ($2 = '' or category = $2)
      `;

      const [itemsRes, countRes, unreadRes] = await Promise.all([
        pool.query(
          `select
             id,
             event_type as "eventType",
             category,
             priority,
             title,
             message,
             entity_type as "entityType",
             entity_id as "entityId",
             href,
             read_at::text as "readAt",
             created_at::text as "createdAt"
           from projexa.notifications
           ${where}
           order by created_at desc, id desc
           limit $3 offset $4`,
          [actor.id, safeCategory, safeSize + 1, offset],
        ),
        pool.query(`select count(*)::int as total from projexa.notifications ${where}`, [actor.id, safeCategory]),
        pool.query(`select count(*)::int as unread from projexa.notifications where recipient_id = $1 and read_at is null`, [
          actor.id,
        ]),
      ]);

      return {
        items: itemsRes.rows.slice(0, safeSize),
        unreadCount: unreadRes.rows[0]?.unread ?? 0,
        total: countRes.rows[0]?.total ?? 0,
        page: safePage,
        hasNext: itemsRes.rows.length > safeSize,
      };
    },

    async unreadCount(actor) {
      const res = await pool.query(
        `select count(*)::int as count from projexa.notifications where recipient_id = $1 and read_at is null`,
        [actor.id],
      );
      return { count: res.rows[0]?.count ?? 0 };
    },

    async markRead(actor, notificationId) {
      const id = uuidParam(notificationId, 'Notification ID');
      const res = await pool.query(
        `update projexa.notifications
         set read_at = coalesce(read_at, now())
         where id = $1 and recipient_id = $2
         returning id, read_at::text as "readAt"`,
        [id, actor.id],
      );
      if (!res.rows[0]) {
        throw new ApiError(404, 'NOT_FOUND', 'Notification not found.');
      }
      return res.rows[0];
    },

    async markAllRead(actor) {
      const res = await pool.query(
        `update projexa.notifications
         set read_at = now()
         where recipient_id = $1 and read_at is null`,
        [actor.id],
      );
      return { updated: res.rowCount ?? 0 };
    },
  };
}
