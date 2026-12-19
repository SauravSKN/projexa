import { Router } from 'express';
import { ApiError } from '../accounts/validation.js';

export function progressRoutes(progressService, access) {
  const router = Router();
  const guard = [access.session, access.passwordReady];

  router.get('/progress', ...guard, async (req, res, next) => {
    try {
      const data = await progressService.getWorkspace(req.user, req.query ?? {});
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.get('/progress/other-teams', ...guard, async (req, res, next) => {
    try {
      const data = await progressService.getOtherTeamsProgress(req.user, []);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.get('/progress/teams/:teamId/students/:studentId', ...guard, async (req, res, next) => {
    try {
      const data = await progressService.getTeamMemberDetailForMentor(
        req.user,
        req.params.teamId,
        req.params.studentId,
      );
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.post('/progress', ...guard, (_req, _res, next) => {
    next(new ApiError(403, 'FORBIDDEN', 'Progress values are calculated automatically and cannot be edited manually.'));
  });

  router.get('/admin/progress', ...guard, access.administrator, async (req, res, next) => {
    try {
      const data = await progressService.adminProgressMonitoring(req.user, req.query ?? {});
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
