import { Router } from 'express';
import { limitRequests } from '../../middleware/accountAccess.js';

export function milestoneRoutes(milestoneService, access) {
  const router = Router();
  const guard = [access.session, access.passwordReady];
  const writeLimit = limitRequests(60_000, 120);

  router.get('/milestones', ...guard, async (req, res, next) => {
    try {
      const data = await milestoneService.listProjects(req.user);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.get('/milestones/:projectId', ...guard, async (req, res, next) => {
    try {
      const data = await milestoneService.getWorkspace(req.user, req.params.projectId);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.post('/milestones/:projectId/actions', ...guard, writeLimit, (_req, res) => {
    res.status(410).json({
      success: false,
      error: {
        code: 'FEATURE_RETIRED',
        message: 'Milestones have been retired from active use. Historical milestone records remain preserved.',
      },
    });
  });

  router.get('/admin/milestones', ...guard, access.administrator, async (req, res, next) => {
    try {
      const data = await milestoneService.adminMilestonesMonitoring(req.user, req.query ?? {});
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
