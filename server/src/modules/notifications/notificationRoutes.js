import { Router } from 'express';
import { asyncRoute } from '../../middleware/accountAccess.js';

const ok = (res, data, status = 200) => res.status(status).json({ success: true, data });

export function notificationRoutes(service, access) {
  const router = Router();
  const signed = [access.session, access.passwordReady];

  router.get('/notifications', ...signed, asyncRoute(async (req, res) => {
    const unreadOnly = req.query.unread === 'true' || req.query.unread === '1';
    const category = typeof req.query.category === 'string' ? req.query.category : '';
    const data = await service.listForUser(req.user, {
      unreadOnly,
      category,
      page: Number(req.query.page) || 1,
      pageSize: Number(req.query.pageSize) || 20,
    });
    return ok(res, data);
  }));

  router.get('/notifications/unread-count', ...signed, asyncRoute(async (req, res) => {
    return ok(res, await service.unreadCount(req.user));
  }));

  router.patch('/notifications/read-all', ...signed, asyncRoute(async (req, res) => {
    return ok(res, await service.markAllRead(req.user));
  }));

  router.patch('/notifications/:id/read', ...signed, asyncRoute(async (req, res) => {
    return ok(res, await service.markRead(req.user, req.params.id));
  }));

  return router;
}
