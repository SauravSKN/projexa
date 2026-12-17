import { Router } from 'express';
import { asyncRoute } from '../../middleware/accountAccess.js';
import { requireStudent } from '../accounts/authorization.js';

export function studentDashboardRoutes(service, access) {
  const router = Router();

  router.get(
    '/student/dashboard',
    access.session,
    access.passwordReady,
    asyncRoute(async (req, res) => {
      requireStudent(req.user, 'Only student accounts can access the Student Dashboard.');
      const data = await service.getDashboard(req.user);
      return res.status(200).json({ success: true, data });
    }),
  );

  return router;
}
