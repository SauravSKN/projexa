import { Router } from 'express';
import { asyncRoute } from '../../middleware/accountAccess.js';

const ok = (res, data, status = 200) => res.status(status).json({ success: true, data });

export function adminTeamsRoutes(service, access) {
  const router = Router();
  const signed = [access.session, access.passwordReady];

  router.get('/admin/teams', ...signed, asyncRoute(async (req, res) => {
    return ok(res, await service.getMonitoring(req.user, req.query));
  }));

  router.get('/admin/audit/history', ...signed, asyncRoute(async (req, res) => {
    return ok(res, await service.getAuditHistory(req.user, req.query));
  }));

  return router;
}
