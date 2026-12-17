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
  const res = await db.query(
    `insert into projexa.notifications (
       recipient_id, event_type, title, message, entity_type, entity_id, href, dedup_key
     ) values ($1, $2, $3, $4, $5, $6, $7, $8)
     on conflict (recipient_id, dedup_key) do nothing
     returning id`,
    [
      recipientId,
      String(eventType).slice(0, 80),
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
    async listForUser(actor, { unreadOnly = false, page = 1, pageSize = 20 } = {}) {
      const safePage = Math.max(1, Number(page) || 1);
      const safeSize = Math.min(50, Math.max(1, Number(pageSize) || 20));
      const offset = (safePage - 1) * safeSize;
      const where = unreadOnly ? 'where recipient_id = $1 and read_at is null' : 'where recipient_id = $1';

      const [itemsRes, countRes, unreadRes] = await Promise.all([
        pool.query(
          `select
             id,
             event_type as "eventType",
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
           limit $2 offset $3`,
          [actor.id, safeSize + 1, offset],
        ),
        pool.query(`select count(*)::int as total from projexa.notifications ${where}`, [actor.id]),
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
