import express from 'express';
import helmet from 'helmet';
import { accountAccess } from './middleware/accountAccess.js';
import { createAccountRepository } from './modules/accounts/accountRepository.js';
import { accountRoutes } from './modules/accounts/accountRoutes.js';
import { createAccountService } from './modules/accounts/accountService.js';
import { ApiError, ROLES } from './modules/accounts/validation.js';
import { adminTeamsRoutes } from './modules/admin/adminTeamsRoutes.js';
import { createAdminGovernanceService } from './modules/admin/adminGovernanceService.js';
import { createAdminOperationsService } from './modules/admin/adminOperationsService.js';
import { createAdminTeamsService } from './modules/admin/adminTeamsService.js';
import { notificationRoutes } from './modules/notifications/notificationRoutes.js';
import { createNotificationService } from './modules/notifications/notificationService.js';
import { createCommunicationService } from './modules/notifications/communicationService.js';
import { createEmailService } from './modules/notifications/emailService.js';
import { projectRoutes } from './modules/projects/projectRoutes.js';
import { createProjectService } from './modules/projects/projectService.js';
import { studentDashboardRoutes } from './modules/studentDashboard/dashboardRoutes.js';
import { createStudentDashboardService } from './modules/studentDashboard/dashboardService.js';
import { createStudentDirectory } from './modules/teams/studentDirectory.js';
import { createMentorMonitoringService } from './modules/teams/mentorMonitoringService.js';
import { teamRoutes } from './modules/teams/teamRoutes.js';
import { createTeamService } from './modules/teams/teamService.js';
import { taskRoutes } from './modules/tasks/taskRoutes.js';
import { createTaskService } from './modules/tasks/taskService.js';
import { evidenceFilePolicy } from './modules/evidence/evidenceFilePolicy.js';
import { evidenceRoutes } from './modules/evidence/evidenceRoutes.js';
import { createEvidenceService } from './modules/evidence/evidenceService.js';
import { milestoneRoutes } from './modules/milestones/milestoneRoutes.js';
import { createMilestoneService } from './modules/milestones/milestoneService.js';
import { meetingRoutes } from './modules/meetings/meetingRoutes.js';
import { createMeetingService } from './modules/meetings/meetingService.js';
import { progressRoutes } from './modules/progress/progressRoutes.js';
import { createProgressService } from './modules/progress/progressService.js';
import { finalSubmissionRoutes } from './modules/finalSubmissions/finalSubmissionRoutes.js';
import { createFinalSubmissionService } from './modules/finalSubmissions/finalSubmissionService.js';
import { finalSubmissionFilePolicy } from './modules/finalSubmissions/finalSubmissionValidation.js';
import { createMentorReportService } from './modules/reports/mentorReportService.js';
import { reportRoutes } from './modules/reports/reportRoutes.js';

export function createApp({ pool, identity, config, storage = null, emailTransport = null }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);

  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        baseUri: ["'self'"],
        frameAncestors: ["'none'"],
        objectSrc: ["'none'"],
      },
    },
    crossOriginEmbedderPolicy: false,
  }));

  app.use(express.json({ limit: '100kb', strict: true }));

  // CSRF & content-type guard on mutating requests
  app.use('/api/v1', (req, _res, next) => {
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
    const origin = req.get('origin');
    if (origin && origin !== config.webOrigin) {
      return next(new ApiError(403, 'ORIGIN_MISMATCH', 'Request origin is not permitted.'));
    }
    if ((req.path === '/me/profile/avatar' || req.path === '/mentor/profile/avatar') && req.method === 'PUT') {
      return next();
    }
    if (/^\/projects\/[^/]+\/documents$/.test(req.path) && req.method === 'POST') {
      return next();
    }
    if (/^\/evidence\/[^/]+\/files$/.test(req.path) && req.method === 'PUT') {
      return next();
    }
    if (/^\/meetings\/[^/]+\/attachments$/.test(req.path) && req.method === 'PUT') {
      return next();
    }
    if (/^\/final-submissions\/[^/]+\/files$/.test(req.path) && req.method === 'PUT') {
      return next();
    }
    if (/^\/communications\/[^/]+\/uploads$/.test(req.path) && req.method === 'POST') {
      return next();
    }
    if (!req.is('application/json') && req.headers['content-length'] && req.headers['content-length'] !== '0') {
      return next(new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Send application/json payloads.'));
    }
    return next();
  });

  app.get('/api/v1/health', async (_req, res, next) => {
    try {
      const dbRes = await pool.query(`
        select enumlabel as role
        from pg_enum e
        join pg_type t on t.oid = e.enumtypid
        join pg_namespace n on n.oid = t.typnamespace
        where n.nspname = 'projexa' and t.typname = 'account_role'
        order by e.enumsortorder
      `);
      return res.json({
        success: true,
        data: {
          status: 'ok',
          database: 'connected',
          roles: dbRes.rows.map((r) => r.role),
          configuredRoles: ROLES,
          timestamp: new Date().toISOString(),
        },
      });
    } catch (err) {
      return next(err);
    }
  });

  const repo = createAccountRepository(pool);
  const accountService = createAccountService(repo, identity);
  const access = accountAccess(accountService, config.cookieName);

  app.use('/api/v1', accountRoutes(accountService, access, config, pool, storage));

  const studentDashboardService = createStudentDashboardService(pool);
  app.use('/api/v1', studentDashboardRoutes(studentDashboardService, access));

  const studentDirectory = createStudentDirectory(pool, storage);
  const teamService = createTeamService(pool);
  const mentorMonitoring = createMentorMonitoringService(pool);
  app.use('/api/v1', teamRoutes(studentDirectory, teamService, access, mentorMonitoring));

  const evPolicy = evidenceFilePolicy(config);
  const emailService = createEmailService(process.env, emailTransport);
  const notificationService = createNotificationService(pool);
  const communicationService = createCommunicationService(pool, storage, evPolicy, emailService);
  app.use('/api/v1', notificationRoutes(notificationService, access, communicationService));

  const adminTeamsService = createAdminTeamsService(pool);
  const adminGovernanceService = createAdminGovernanceService(pool);
  const adminOperationsService = createAdminOperationsService(pool);
  app.use('/api/v1', adminTeamsRoutes(adminTeamsService, access, adminGovernanceService, adminOperationsService));

  const projectService = createProjectService(pool, storage);
  app.use('/api/v1', projectRoutes(projectService, access));

  const taskService = createTaskService(pool);
  app.use('/api/v1', taskRoutes(taskService, access));

  const evidenceService = createEvidenceService(pool, storage, evPolicy);
  app.use('/api/v1', evidenceRoutes(evidenceService, access, evPolicy));

  const milestoneService = createMilestoneService(pool);
  app.use('/api/v1', milestoneRoutes(milestoneService, access));

  const meetingService = createMeetingService(pool, storage);
  app.use('/api/v1', meetingRoutes(meetingService, access, evPolicy));

  const progressService = createProgressService(pool);
  app.use('/api/v1', progressRoutes(progressService, access));

  const finalSubPolicy = finalSubmissionFilePolicy(config);
  const finalSubmissionService = createFinalSubmissionService(pool, storage, finalSubPolicy);
  app.use('/api/v1', finalSubmissionRoutes(finalSubmissionService, access, finalSubPolicy));

  const mentorReportService = createMentorReportService(pool);
  app.use('/api/v1', reportRoutes(mentorReportService, access));

  app.use('/api/v1', (_req, _res, next) => next(new ApiError(404, 'NOT_FOUND', 'Endpoint not found.')));

  app.use((err, _req, res, _next) => {
    if (err instanceof ApiError) {
      return res.status(err.status).json({
        success: false,
        error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) },
      });
    }
    if (err?.type === 'entity.too.large' || err?.status === 413) {
      return res.status(413).json({
        success: false,
        error: { code: 'PAYLOAD_TOO_LARGE', message: 'Uploaded file exceeds the allowed size limit.' },
      });
    }
    if (err?.code === '23505') {
      return res.status(409).json({
        success: false,
        error: { code: 'CONFLICT', message: 'A record with that unique value already exists.' },
      });
    }
    return res.status(500).json({
      success: false,
      error: { code: 'INTERNAL_ERROR', message: 'An unexpected server error occurred.' },
    });
  });

  return app;
}
