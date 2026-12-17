import { ApiError, ROLES } from './validation.js';

export function requireRole(actor, allowedRoles, message = 'Access is denied.') {
  if (!actor || !ROLES.includes(actor.role) || !allowedRoles.includes(actor.role)) {
    throw new ApiError(403, 'FORBIDDEN', message);
  }
  return actor.role;
}

export function requireAdmin(actor, message = 'Administrator access is required.') {
  return requireRole(actor, ['admin'], message);
}

export function requireMentor(actor, message = 'Mentor access is required.') {
  return requireRole(actor, ['mentor'], message);
}

export function requireStudent(actor, message = 'Student access is required.') {
  return requireRole(actor, ['student'], message);
}
