import express, { Router } from 'express';
import { asyncRoute } from '../../middleware/accountAccess.js';

const ok = (res, data, status = 200) => res.status(status).json({ success: true, data });

export function notificationRoutes(service, access, communicationService = null) {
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

  if (communicationService) {
    router.get('/communications', ...signed, asyncRoute(async (req, res) => {
      return ok(res, await communicationService.getWorkspace(req.user));
    }));

    router.post('/communications', ...signed, asyncRoute(async (req, res) => {
      return ok(res, await communicationService.createBroadcast(req.user, req.body), 201);
    }));

    router.post('/communications/:id/read', ...signed, asyncRoute(async (req, res) => {
      return ok(res, await communicationService.markCommunicationRead(req.user, req.params.id));
    }));

    router.post('/communications/:id/acknowledge', ...signed, asyncRoute(async (req, res) => {
      return ok(res, await communicationService.acknowledgeCommunication(req.user, req.params.id));
    }));

    router.post(
      '/communications/:id/uploads',
      ...signed,
      express.raw({ type: '*/*', limit: '11mb' }),
      asyncRoute(async (req, res) => {
        const filename = req.get('x-filename') || req.query.filename || '';
        const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        return ok(
          res,
          await communicationService.uploadDocument(req.user, req.params.id, { buffer, filename }),
          201,
        );
      }),
    );

    router.get('/communications/uploads/:uploadId', ...signed, asyncRoute(async (req, res) => {
      const { buffer, filename, contentType } = await communicationService.downloadUpload(
        req.user,
        req.params.uploadId,
      );
      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${filename.replace(/"/g, '')}"`);
      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(200).send(buffer);
    }));

    router.post('/communications/:id/retry-emails', ...signed, asyncRoute(async (req, res) => {
      return ok(res, await communicationService.retryImportantEmails(req.user, req.params.id));
    }));
  }

  return router;
}
