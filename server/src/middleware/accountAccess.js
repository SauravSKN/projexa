import { rateLimit } from 'express-rate-limit';
import { ApiError } from '../modules/accounts/validation.js';

export const asyncRoute = (handler) => (req, res, next) =>
  Promise.resolve(handler(req, res, next)).catch(next);

export function accountAccess(service, cookieName) {
  const token = (req) => {
    const entry = req.headers.cookie
      ?.split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${cookieName}=`));
    const value = entry?.slice(cookieName.length + 1);
    return value && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
  };

  const session = asyncRoute(async (req, _res, next) => {
    req.sessionToken = token(req);
    req.user = await service.session(req.sessionToken);
    next();
  });

  function passwordReady(req, _res, next) {
    if (req.user.mustChangePassword) {
      return next(new ApiError(403, 'PASSWORD_CHANGE_REQUIRED', 'Change your temporary password to continue.'));
    }
    next();
  }

  function administrator(req, _res, next) {
    if (req.user.role !== 'admin') {
      return next(new ApiError(403, 'FORBIDDEN', 'Administrator access is required.'));
    }
    next();
  }

  return { token, session, passwordReady, administrator };
}

export function limitRequests(windowMs, limit) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_req, _res, next) => next(new ApiError(429, 'RATE_LIMITED', 'Too many requests. Try again later.')),
  });
}
