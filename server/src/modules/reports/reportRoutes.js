import { Router } from 'express';
import { asyncRoute } from '../../middleware/accountAccess.js';

function sendReport(res, result) {
  res.setHeader('Content-Type', result.mimeType);
  res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  return res.status(200).send(result.buffer);
}

export function reportRoutes(reportService, access) {
  const router = Router();
  const signed = [access.session, access.passwordReady];

  router.get('/mentor/reports/student/:teamId/:studentId', ...signed, asyncRoute(async (req, res) => {
    const out = await reportService.exportStudentReport(req.user, req.params.teamId, req.params.studentId, req.query.format);
    return sendReport(res, out);
  }));

  router.get('/mentor/reports/team/:teamId', ...signed, asyncRoute(async (req, res) => {
    const out = await reportService.exportTeamReport(req.user, req.params.teamId, req.query.format);
    return sendReport(res, out);
  }));

  router.get('/mentor/reports/attendance/:teamId', ...signed, asyncRoute(async (req, res) => {
    const out = await reportService.exportAttendanceReport(req.user, req.params.teamId, req.query.studentId, req.query.format);
    return sendReport(res, out);
  }));

  router.get('/mentor/reports/project/:teamId', ...signed, asyncRoute(async (req, res) => {
    const out = await reportService.exportProjectSummaryReport(req.user, req.params.teamId, req.query.format);
    return sendReport(res, out);
  }));

  // Admin Institutional & Academic Reports (6 report types)
  router.get('/admin/reports/institutional', ...signed, asyncRoute(async (req, res) => {
    const out = await reportService.exportInstitutionalSummaryReport(req.user, req.query, req.query.format);
    return sendReport(res, out);
  }));

  router.get('/admin/reports/mentor-workload', ...signed, asyncRoute(async (req, res) => {
    const out = await reportService.exportMentorWorkloadReport(req.user, req.query, req.query.format);
    return sendReport(res, out);
  }));

  router.get('/admin/reports/student/:teamId/:studentId', ...signed, asyncRoute(async (req, res) => {
    const out = await reportService.exportStudentReport(req.user, req.params.teamId, req.params.studentId, req.query.format, { allowAdmin: true });
    return sendReport(res, out);
  }));

  router.get('/admin/reports/team/:teamId', ...signed, asyncRoute(async (req, res) => {
    const out = await reportService.exportTeamReport(req.user, req.params.teamId, req.query.format, { allowAdmin: true });
    return sendReport(res, out);
  }));

  router.get('/admin/reports/attendance/:teamId', ...signed, asyncRoute(async (req, res) => {
    const out = await reportService.exportAttendanceReport(req.user, req.params.teamId, req.query.studentId, req.query.format, { allowAdmin: true });
    return sendReport(res, out);
  }));

  router.get('/admin/reports/project/:teamId', ...signed, asyncRoute(async (req, res) => {
    const out = await reportService.exportProjectSummaryReport(req.user, req.params.teamId, req.query.format, { allowAdmin: true });
    return sendReport(res, out);
  }));

  return router;
}
