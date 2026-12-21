import express, { Router } from 'express';
import { asyncRoute, limitRequests } from '../../middleware/accountAccess.js';
import { SESSION_AGE_MS } from './accountService.js';
import { createImportService } from './importService.js';
import { createMentorProfileService } from './mentorProfileService.js';
import { AVATAR_MAX_BYTES, AVATAR_MIME_TYPES, createStudentProfileService } from './studentProfileService.js';
import {
  accountInput,
  ApiError,
  emailAddress,
  field,
  optionalText,
  passwordValue,
  ROLES,
  STATUSES,
  studentAcademicsInput,
  uuidParam,
} from './validation.js';

const ok = (res, data, status = 200) => res.status(status).json({ success: true, data });

export function accountRoutes(service, access, config, pool, storage = null) {
  const router = Router();
  const imports = createImportService(pool, service);
  const studentProfiles = createStudentProfileService(pool, storage);
  const mentorProfiles = createMentorProfileService(pool, storage);
  const sensitive = limitRequests(15 * 60 * 1000, 20);
  const recovery = limitRequests(60 * 60 * 1000, 10);
  const admin = [access.session, access.passwordReady, access.administrator];

  const cookieOptions = (maxAge) => ({
    httpOnly: true,
    sameSite: 'lax',
    secure: config.production,
    path: '/',
    ...(maxAge === undefined ? {} : { maxAge }),
  });

  const setCookie = (res, token, maxAge = SESSION_AGE_MS) => res.cookie(config.cookieName, token, cookieOptions(maxAge));
  const clearCookie = (res) => res.clearCookie(config.cookieName, cookieOptions());

  router.post('/auth/login', sensitive, asyncRoute(async (req, res) => {
    const result = await service.login(
      emailAddress(req.body?.email),
      passwordValue(req.body?.password, false),
    );
    setCookie(res, result.token);
    return ok(res, result.user);
  }));

  router.get('/auth/session', access.session, (req, res) => ok(res, req.user));

  router.post('/auth/logout', asyncRoute(async (req, res) => {
    await service.logout(access.token(req));
    clearCookie(res);
    return ok(res, { signedOut: true });
  }));

  router.post('/auth/password/change', sensitive, access.session, asyncRoute(async (req, res) => {
    const result = await service.changePassword(
      req.user,
      passwordValue(req.body?.currentPassword, false),
      passwordValue(req.body?.password, true),
      req.sessionToken,
    );
    setCookie(res, result.token);
    return ok(res, result.user);
  }));

  router.post('/auth/password/forgot', recovery, asyncRoute(async (req, res) => {
    const data = await service.requestRecovery(emailAddress(req.body?.email));
    return ok(res, data);
  }));

  router.post('/auth/password/reset', recovery, asyncRoute(async (req, res) => {
    await service.resetPassword(
      field(req.body?.token, 'Recovery token', 10, 512),
      passwordValue(req.body?.password, true),
    );
    clearCookie(res);
    return ok(res, { reset: true });
  }));

  router.get('/me', access.session, access.passwordReady, (req, res) => ok(res, req.user));

  router.get('/me/profile', access.session, access.passwordReady, asyncRoute(async (req, res) => {
    const data = await studentProfiles.getMyProfile(req.user);
    return ok(res, data);
  }));

  router.patch('/me/profile', access.session, access.passwordReady, asyncRoute(async (req, res) => {
    const data = await studentProfiles.updateMyProfile(req.user, req.body);
    return ok(res, data);
  }));

  router.put(
    '/me/profile/avatar',
    access.session,
    access.passwordReady,
    express.raw({ limit: AVATAR_MAX_BYTES + 1024, type: AVATAR_MIME_TYPES, inflate: false }),
    asyncRoute(async (req, res) => {
      const data = await studentProfiles.uploadAvatar(req.user, req.body, req.get('content-type'));
      return ok(res, data);
    }),
  );

  router.delete('/me/profile/avatar', access.session, access.passwordReady, asyncRoute(async (req, res) => {
    const data = await studentProfiles.removeAvatar(req.user);
    return ok(res, data);
  }));

  router.get('/me/profile/avatar', access.session, access.passwordReady, asyncRoute(async (req, res) => {
    const { buffer, mimeType } = await studentProfiles.getMyAvatar(req.user);
    res.setHeader('Content-Type', mimeType);
    res.setHeader('Cache-Control', 'private, no-store');
    return res.status(200).send(buffer);
  }));

  // Mentor Professional Profile & Authorized Student Access
  router.get('/mentor/profile', access.session, access.passwordReady, asyncRoute(async (req, res) => {
    return ok(res, await mentorProfiles.getMyMentorProfile(req.user));
  }));

  router.patch('/mentor/profile', access.session, access.passwordReady, asyncRoute(async (req, res) => {
    return ok(res, await mentorProfiles.updateMyMentorProfile(req.user, req.body));
  }));

  router.put(
    '/mentor/profile/avatar',
    access.session,
    access.passwordReady,
    express.raw({ limit: AVATAR_MAX_BYTES + 1024, type: AVATAR_MIME_TYPES, inflate: false }),
    asyncRoute(async (req, res) => {
      return ok(res, await mentorProfiles.uploadMentorAvatar(req.user, req.body, req.get('content-type')));
    }),
  );

  router.delete('/mentor/profile/avatar', access.session, access.passwordReady, asyncRoute(async (req, res) => {
    return ok(res, await mentorProfiles.removeMentorAvatar(req.user));
  }));

  router.get('/mentor/profile/avatar', access.session, access.passwordReady, asyncRoute(async (req, res) => {
    const { buffer, mimeType } = await mentorProfiles.getMentorAvatar(req.user);
    res.setHeader('Content-Type', mimeType);
    res.setHeader('Cache-Control', 'private, no-store');
    return res.status(200).send(buffer);
  }));

  router.get('/student/team/mentor/profile', access.session, access.passwordReady, asyncRoute(async (req, res) => {
    return ok(res, await mentorProfiles.getAssignedMentorProfileForStudent(req.user));
  }));

  router.get('/student/team/mentor/avatar', access.session, access.passwordReady, asyncRoute(async (req, res) => {
    const { buffer, mimeType } = await mentorProfiles.getMentorAvatar(req.user);
    res.setHeader('Content-Type', mimeType);
    res.setHeader('Cache-Control', 'private, no-store');
    return res.status(200).send(buffer);
  }));

  router.get('/mentors/:id/profile', access.session, access.passwordReady, asyncRoute(async (req, res) => {
    return ok(res, await mentorProfiles.getAuthorizedMentorPublicProfile(req.user, req.params.id));
  }));

  router.get('/mentors/:id/avatar', access.session, access.passwordReady, asyncRoute(async (req, res) => {
    const { buffer, mimeType } = await mentorProfiles.getMentorAvatar(req.user, req.params.id);
    res.setHeader('Content-Type', mimeType);
    res.setHeader('Cache-Control', 'private, no-store');
    return res.status(200).send(buffer);
  }));

  router.get('/admin/sessions', ...admin, asyncRoute(async (req, res) => {
    const data = await service.listSessions(req.user);
    return ok(res, data);
  }));

  router.get('/admin/users', ...admin, asyncRoute(async (req, res) => {
    const role = optionalText(req.query.role, 'Role', 20);
    if (role && !ROLES.includes(role)) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid role filter.');
    }
    const status = optionalText(req.query.status, 'Status', 20);
    if (status && !STATUSES.includes(status)) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid status filter.');
    }
    const sessionId = optionalText(req.query.sessionId, 'Academic session', 64);
    const data = await service.listUsers(req.user, {
      search: optionalText(req.query.search, 'Search', 100),
      role,
      status,
      sessionId: sessionId ? uuidParam(sessionId, 'Academic session') : '',
      department: optionalText(req.query.department, 'Department', 100),
      page: Number(req.query.page) || 1,
    });
    return ok(res, data);
  }));

  router.post('/admin/users', ...admin, limitRequests(15 * 60 * 1000, 60), asyncRoute(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const created = await service.createUser(req.user, accountInput(req.body));
    return ok(res, created, 201);
  }));

  router.patch('/admin/users/:id/academics', ...admin, asyncRoute(async (req, res) => {
    const updated = await service.updateStudentAcademics(
      req.user,
      uuidParam(req.params.id, 'User ID'),
      studentAcademicsInput(req.body),
    );
    return ok(res, updated);
  }));

  router.patch('/admin/users/:id/status', ...admin, asyncRoute(async (req, res) => {
    const status = req.body?.status;
    if (!STATUSES.includes(status)) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid account status.');
    }
    const updated = await service.updateStatus(
      req.user,
      uuidParam(req.params.id, 'User ID'),
      status,
      field(req.body?.reason, 'Reason', 3, 300),
      { confirmMentorDeactivation: Boolean(req.body?.confirmMentorDeactivation) },
    );
    return ok(res, updated);
  }));

  router.post('/admin/users/:id/reset-password', ...admin, limitRequests(15 * 60 * 1000, 30), asyncRoute(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const result = await service.adminResetPassword(req.user, uuidParam(req.params.id, 'User ID'));
    return ok(res, result);
  }));

  router.post('/admin/users/:id/temp-credential/reveal', ...admin, limitRequests(15 * 60 * 1000, 20), asyncRoute(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const result = await service.revealTemporaryCredential(
      req.user,
      uuidParam(req.params.id, 'User ID'),
      req.body?.adminPassword,
    );
    return ok(res, result);
  }));

  router.patch('/admin/users/:id/official', ...admin, asyncRoute(async (req, res) => {
    const updated = await service.updateOfficialUser(req.user, uuidParam(req.params.id, 'User ID'), {
      fullName: req.body?.fullName !== undefined ? field(req.body.fullName, 'Full name', 2, 100) : undefined,
      department: req.body?.department !== undefined ? optionalText(req.body.department, 'Department', 100) || null : undefined,
    });
    return ok(res, updated);
  }));

  router.get('/admin/mentor-import/template', ...admin, (_req, res) => {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="projexa-mentor-import.csv"');
    return res.status(200).send(imports.mentorTemplateCsv());
  });

  router.post('/admin/mentor-import/preview', ...admin, asyncRoute(async (req, res) => {
    return ok(res, await imports.previewMentors(req.user, req.body));
  }));

  router.post('/admin/mentor-import/commit', ...admin, limitRequests(15 * 60 * 1000, 20), asyncRoute(async (req, res) => {
    return ok(res, await imports.commitMentors(req.user, req.body));
  }));

  router.get('/admin/student-import/template', ...admin, (_req, res) => {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="projexa-student-import.csv"');
    return res.status(200).send(imports.templateCsv());
  });

  router.post('/admin/student-import/preview', ...admin, asyncRoute(async (req, res) => {
    const rows = await imports.preview(req.user, req.body);
    return ok(res, rows);
  }));

  router.post('/admin/student-import/commit', ...admin, limitRequests(15 * 60 * 1000, 20), asyncRoute(async (req, res) => {
    const result = await imports.commit(req.user, req.body);
    return ok(res, result);
  }));

  router.get('/admin/audit', ...admin, asyncRoute(async (req, res) => {
    const events = await service.listAudit(req.user);
    return ok(res, events);
  }));

  return router;
}
