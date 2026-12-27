import { Router } from 'express';
import { asyncRoute } from '../../middleware/accountAccess.js';

const ok = (res, data, status = 200) => res.status(status).json({ success: true, data });

export function adminTeamsRoutes(service, access, governance = null, operations = null) {
  const router = Router();
  const signed = [access.session, access.passwordReady];

  router.get('/admin/teams', ...signed, asyncRoute(async (req, res) => {
    return ok(res, await service.getMonitoring(req.user, req.query));
  }));

  router.get('/admin/audit/history', ...signed, asyncRoute(async (req, res) => {
    return ok(res, await service.getAuditHistory(req.user, req.query));
  }));

  if (governance) {
    // Institutional Classifications (readable by any authenticated user for dropdowns)
    router.get('/academics/classifications', ...signed, asyncRoute(async (req, res) => {
      return ok(res, await governance.listClassifications(req.user));
    }));
    router.post('/admin/classifications/departments', ...signed, asyncRoute(async (req, res) => {
      return ok(res, await governance.createDepartment(req.user, req.body), 201);
    }));
    router.patch('/admin/classifications/departments/:id', ...signed, asyncRoute(async (req, res) => {
      return ok(res, await governance.updateDepartment(req.user, req.params.id, req.body));
    }));
    router.post('/admin/classifications/batches', ...signed, asyncRoute(async (req, res) => {
      return ok(res, await governance.createBatch(req.user, req.body), 201);
    }));
    router.patch('/admin/classifications/batches/:id', ...signed, asyncRoute(async (req, res) => {
      return ok(res, await governance.updateBatch(req.user, req.params.id, req.body));
    }));
    router.post('/admin/classifications/semesters', ...signed, asyncRoute(async (req, res) => {
      return ok(res, await governance.createSemester(req.user, req.body), 201);
    }));
    router.patch('/admin/classifications/semesters/:id', ...signed, asyncRoute(async (req, res) => {
      return ok(res, await governance.updateSemester(req.user, req.params.id, req.body));
    }));

    // Academic Sessions, Eligibility Preview & Session Archival
    router.get('/admin/academic-sessions', ...signed, asyncRoute(async (req, res) => {
      return ok(res, await governance.listSessions(req.user, req.query));
    }));
    router.post('/admin/academic-sessions', ...signed, asyncRoute(async (req, res) => {
      return ok(res, await governance.createSession(req.user, req.body), 201);
    }));
    router.patch('/admin/academic-sessions/:id', ...signed, asyncRoute(async (req, res) => {
      return ok(res, await governance.updateSession(req.user, req.params.id, req.body));
    }));
    router.post('/admin/academic-sessions/:id/activate', ...signed, asyncRoute(async (req, res) => {
      return ok(res, await governance.activateSession(req.user, req.params.id));
    }));
    router.post('/admin/academic-sessions/:id/eligibility-preview', ...signed, asyncRoute(async (req, res) => {
      return ok(res, await governance.previewEligibility(req.user, req.params.id, req.body));
    }));
    router.get('/admin/academic-sessions/:id/closure-preview', ...signed, asyncRoute(async (req, res) => {
      return ok(res, await governance.getClosurePreview(req.user, req.params.id));
    }));
    router.post('/admin/academic-sessions/:id/archive', ...signed, asyncRoute(async (req, res) => {
      return ok(res, await governance.archiveSession(req.user, req.params.id, req.body));
    }));
  }

  if (operations) {
    // Admin-assisted team formation, mentor assignment/reassignment, workload, dashboard, audit exports
    router.post('/admin/teams', ...signed, asyncRoute(async (req, res) => {
      return ok(res, await operations.createTeamAsAdmin(req.user, req.body), 201);
    }));
    router.post('/admin/teams/:id/disband', ...signed, asyncRoute(async (req, res) => {
      return ok(res, await operations.disbandTeamAsAdmin(req.user, req.params.id, req.body));
    }));
    router.post('/admin/teams/:id/mentor', ...signed, asyncRoute(async (req, res) => {
      return ok(res, await operations.assignOrReassignMentor(req.user, req.params.id, req.body));
    }));
    router.get('/admin/teams/:id/mentor-history', ...signed, asyncRoute(async (req, res) => {
      return ok(res, await operations.getTeamMentorHistory(req.user, req.params.id));
    }));
    router.get('/admin/mentors/workload', ...signed, asyncRoute(async (req, res) => {
      return ok(res, await operations.getMentorWorkload(req.user, req.query));
    }));
    router.get('/admin/dashboard', ...signed, asyncRoute(async (req, res) => {
      return ok(res, await operations.getAdminDashboard(req.user, req.query));
    }));
    router.get('/admin/audit/logs', ...signed, asyncRoute(async (req, res) => {
      return ok(res, await operations.queryAuditLogs(req.user, req.query));
    }));
    router.get('/admin/audit/export', ...signed, asyncRoute(async (req, res) => {
      const out = await operations.exportAuditLogs(req.user, req.query, req.query.format);
      res.setHeader('Content-Type', out.mimeType);
      res.setHeader('Content-Disposition', `attachment; filename="${out.filename}"`);
      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(200).send(out.buffer);
    }));
  }

  return router;
}
