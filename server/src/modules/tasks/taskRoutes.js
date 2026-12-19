import { Router } from 'express';
import { limitRequests } from '../../middleware/accountAccess.js';

export function taskRoutes(taskService, access) {
  const router = Router();
  const guard = [access.session, access.passwordReady];
  const writeLimit = limitRequests(60_000, 120);

  router.get('/mentor/dashboard', ...guard, async (req, res, next) => {
    try {
      const data = await taskService.getMentorDashboard(req.user);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.get('/tasks', ...guard, async (req, res, next) => {
    try {
      const data = await taskService.listProjects(req.user);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.get('/tasks/:projectId', ...guard, async (req, res, next) => {
    try {
      const data = await taskService.getWorkspace(req.user, req.params.projectId);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.post('/tasks/:projectId/actions', ...guard, writeLimit, async (req, res, next) => {
    try {
      const data = await taskService.executeAction(req.user, req.params.projectId, req.body ?? {});
      res.json({ success: true, data: data ?? null });
    } catch (err) {
      next(err);
    }
  });

  router.get('/admin/tasks', ...guard, access.administrator, async (req, res, next) => {
    try {
      const data = await taskService.adminTasksMonitoring(req.user, req.query ?? {});
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
