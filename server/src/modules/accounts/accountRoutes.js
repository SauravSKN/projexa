import { Router } from 'express';
import { asyncRoute, limitRequests } from '../../middleware/accountAccess.js';
import { SESSION_AGE_MS } from './accountService.js';
import {
  accountInput,
  ApiError,
  emailAddress,
  field,
  optionalText,
  passwordValue,
  ROLES,
  STATUSES,
  uuidParam,
} from './validation.js';

const ok = (res, data, status = 200) => res.status(status).json({ success: true, data });

export function accountRoutes(service, access, config) {
  const router = Router();
  const sensitive = limitRequests(15 * 60 * 1000, 15);
  const recovery = limitRequests(60 * 60 * 1000, 8);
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

  router.get('/admin/users', ...admin, asyncRoute(async (req, res) => {
    const role = optionalText(req.query.role, 'Role', 20);
    if (role && !ROLES.includes(role)) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid role filter.');
    }
    const status = optionalText(req.query.status, 'Status', 20);
    if (status && !STATUSES.includes(status)) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid status filter.');
    }
    const data = await service.listUsers(req.user, {
      search: optionalText(req.query.search, 'Search', 100),
      role,
      status,
      page: Number(req.query.page) || 1,
    });
    return ok(res, data);
  }));

  router.post('/admin/users', ...admin, limitRequests(15 * 60 * 1000, 40), asyncRoute(async (req, res) => {
    const created = await service.createUser(req.user, accountInput(req.body));
    return ok(res, created, 201);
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
      field(req.body?.reason, 'Reason', 5, 300),
    );
    return ok(res, updated);
  }));

  router.get('/admin/audit', ...admin, asyncRoute(async (req, res) => {
    const events = await service.listAudit(req.user);
    return ok(res, events);
  }));

  return router;
}
