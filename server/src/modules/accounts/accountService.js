import { createHash, randomBytes } from 'node:crypto';
import { requireAdmin } from './authorization.js';
import { ApiError } from './validation.js';

const digest = (token) => createHash('sha256').update(token).digest('hex');
export const SESSION_AGE_MS = 8 * 60 * 60 * 1000;
const TEMP_PASSWORD_TTL_MS = 24 * 60 * 60 * 1000;

const hasExpired = (profile) =>
  profile.mustChangePassword &&
  profile.temporaryUntil &&
  new Date(profile.temporaryUntil).getTime() <= Date.now();

const publicProfile = ({ temporaryUntil: _tu, ...profile }) => profile;

const sessionView = (profile) => {
  const safe = publicProfile(profile);
  return safe.mustChangePassword
    ? {
        ...safe,
        enrollment: null,
        rollNumber: null,
        department: null,
        academicSession: null,
        academicSessionId: null,
        academicYear: null,
        semester: null,
        batch: null,
      }
    : safe;
};

const credentialsError = () => new ApiError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');
const expiredError = () => new ApiError(401, 'SESSION_EXPIRED', 'Sign in to continue.');
const disabledError = () => new ApiError(403, 'ACCOUNT_DISABLED', 'This account is disabled. Contact your administrator.');
const invalidRecoveryError = () => new ApiError(400, 'INVALID_RECOVERY', 'This link is invalid or has expired. Request a new link.');

export function createAccountService(store, identity) {
  async function issueSession(tx, profile) {
    const token = randomBytes(32).toString('base64url');
    const deadline =
      profile.mustChangePassword && profile.temporaryUntil
        ? new Date(profile.temporaryUntil).getTime()
        : Infinity;
    await tx.createSession(profile.id, digest(token), new Date(Math.min(Date.now() + SESSION_AGE_MS, deadline)));
    return { token, user: sessionView(profile) };
  }

  function requireUsable(profile) {
    if (!profile) throw expiredError();
    if (profile.status !== 'active') throw disabledError();
    if (hasExpired(profile)) {
      throw new ApiError(403, 'TEMPORARY_PASSWORD_EXPIRED', 'Your temporary password has expired. Contact your administrator.');
    }
    return profile;
  }

  return {
    async login(email, password) {
      const identityId = await identity.login(email, password);
      if (!identityId) throw credentialsError();
      return store.transaction(async (tx) => {
        const profile = await tx.lockBy('email', email);
        if (!profile || identityId !== profile.id) throw credentialsError();
        const usable = requireUsable(profile);
        await tx.recordLogin(usable.id);
        return issueSession(tx, usable);
      });
    },

    async session(token) {
      if (!token) throw expiredError();
      return sessionView(requireUsable(await store.session(digest(token))));
    },

    async logout(token) {
      if (token) {
        await store.removeSession(digest(token));
      }
    },

    async changePassword(user, currentPassword, newPassword, token) {
      if (currentPassword === newPassword) {
        throw new ApiError(400, 'SAME_PASSWORD', 'Choose a different password.');
      }
      const existingSession = await store.session(digest(token));
      if (!existingSession) throw expiredError();
      requireUsable(existingSession);
      if ((await identity.login(existingSession.email, currentPassword)) !== existingSession.id) {
        throw credentialsError();
      }
      await identity.setPassword(existingSession.id, newPassword);
      return store.transaction(async (tx) => {
        const profile = requireUsable(await tx.lockBy('id', user.id));
        await tx.passwordChanged(profile.id);
        await tx.revokeSessions(profile.id);
        await tx.audit(profile.id, profile.id, 'PASSWORD_CHANGED');
        return issueSession(tx, { ...profile, mustChangePassword: false, temporaryUntil: null });
      });
    },

    async requestRecovery(email) {
      await identity.sendRecovery(email);
      return { message: 'If an active account matches that email, recovery instructions have been sent.' };
    },

    async resetPassword(token, newPassword) {
      const userId = await identity.verifyRecovery(token);
      if (!userId) throw invalidRecoveryError();
      await identity.setPassword(userId, newPassword);
      await store.transaction(async (tx) => {
        const profile = await tx.lockBy('id', userId);
        if (!profile || profile.status !== 'active') throw invalidRecoveryError();
        await tx.passwordChanged(profile.id);
        await tx.revokeSessions(profile.id);
        await tx.audit(profile.id, profile.id, 'PASSWORD_RESET');
      });
    },

    async createUser(actor, input) {
      requireAdmin(actor);
      const temporaryPassword = randomBytes(12).toString('base64url') + 'A1!';
      const temporaryUntil = new Date(Date.now() + TEMP_PASSWORD_TTL_MS).toISOString();
      const requestId = crypto.randomUUID();

      const id = await identity.createAccount({
        email: input.email,
        password: temporaryPassword,
        requestId,
      });

      const created = await store.transaction(async (tx) => {
        const user = await tx.createProfile({
          id,
          email: input.email,
          fullName: input.fullName,
          role: input.role,
          enrollment: input.enrollment,
          rollNumber: input.rollNumber,
          department: input.department,
          semester: input.semester,
          batch: input.batch,
          academicSessionId: input.academicSessionId,
          temporaryUntil,
        });
        await tx.audit(actor.id, user.id, 'ACCOUNT_CREATED', null, { role: input.role });
        return publicProfile(user);
      });

      if (typeof identity.commitCredential === 'function') {
        await identity.commitCredential(id);
      }

      return { user: created, temporaryPassword, temporaryUntil };
    },

    async updateStudentAcademics(actor, targetId, input) {
      requireAdmin(actor);
      return store.transaction(async (tx) => {
        const target = await tx.lockBy('id', targetId);
        if (!target) throw new ApiError(404, 'NOT_FOUND', 'Account not found.');
        if (target.role !== 'student') {
          throw new ApiError(400, 'VALIDATION_ERROR', 'Official academic records apply only to student accounts.');
        }
        const updated = await tx.updateStudentAcademics(targetId, input);
        await tx.audit(actor.id, targetId, 'ACADEMICS_UPDATED');
        await tx.notify({
          recipientId: targetId,
          eventType: 'ACADEMICS_UPDATED',
          title: 'Official academic record updated',
          message: 'Your official academic information was updated by your Administrator.',
          entityType: 'account',
          entityId: targetId,
          href: '/student/profile',
        });
        return publicProfile(updated);
      });
    },

    async updateStatus(actor, targetId, nextStatus, reason, options = {}) {
      requireAdmin(actor);
      if (actor.id === targetId && nextStatus === 'disabled') {
        throw new ApiError(400, 'SELF_DEACTIVATION_BLOCKED', 'You cannot deactivate your own administrator account.');
      }
      return store.transaction(async (tx) => {
        const target = await tx.lockBy('id', targetId);
        if (!target) throw new ApiError(404, 'NOT_FOUND', 'Account not found.');
        if (target.role === 'admin' && nextStatus === 'disabled' && target.status === 'active') {
          const activeAdmins = await tx.countActiveAdmins();
          if (activeAdmins <= 1) {
            throw new ApiError(409, 'LAST_ADMIN_BLOCKED', 'Cannot deactivate the last active administrator account.');
          }
        }
        if (target.role === 'mentor' && nextStatus === 'disabled' && target.status === 'active') {
          const assignedTeams = await tx.countMentorAssignedTeams(targetId);
          if (assignedTeams > 0 && !options.confirmMentorDeactivation) {
            throw new ApiError(
              409,
              'MENTOR_HAS_ASSIGNED_TEAMS',
              `This mentor supervises ${assignedTeams} team(s). Reassign teams or confirm deactivation.`,
              { assignedTeams },
            );
          }
        }
        await tx.updateStatus(targetId, nextStatus);
        await tx.revokeSessions(targetId);
        await tx.audit(actor.id, targetId, nextStatus === 'disabled' ? 'ACCOUNT_DEACTIVATED' : 'ACCOUNT_ACTIVATED', reason);
        if (nextStatus === 'active') {
          await tx.notify({
            recipientId: targetId,
            eventType: 'ACCOUNT_ACTIVATED',
            title: 'Account activated',
            message: 'Your institutional PROJEXA account has been activated.',
            entityType: 'account',
            entityId: targetId,
            href: `/${target.role}/home`,
          });
        }
        return { ...publicProfile(target), status: nextStatus };
      });
    },

    async adminResetPassword(actor, targetId) {
      requireAdmin(actor);
      const temporaryPassword = `${randomBytes(9).toString('base64url')}Aa1!`;
      const temporaryUntil = new Date(Date.now() + TEMP_PASSWORD_TTL_MS).toISOString();
      const exists = await store.transaction(async (tx) => tx.lockBy('id', targetId));
      if (!exists) throw new ApiError(404, 'NOT_FOUND', 'Account not found.');
      await identity.setPassword(targetId, temporaryPassword);
      const updated = await store.transaction(async (tx) => {
        const target = await tx.lockBy('id', targetId);
        if (!target) throw new ApiError(404, 'NOT_FOUND', 'Account not found.');
        await tx.resetTemporaryPassword(targetId, temporaryUntil);
        await tx.revokeSessions(targetId);
        await tx.audit(actor.id, targetId, 'ADMIN_PASSWORD_RESET', 'Administrative temporary password issued');
        return publicProfile(target);
      });
      return { user: updated, temporaryPassword, temporaryUntil };
    },

    async updateOfficialUser(actor, targetId, { fullName, department }) {
      requireAdmin(actor);
      return store.transaction(async (tx) => {
        const target = await tx.lockBy('id', targetId);
        if (!target) throw new ApiError(404, 'NOT_FOUND', 'Account not found.');
        const updated = await tx.updateOfficialInfo(targetId, { fullName, department });
        await tx.audit(actor.id, targetId, 'ADMIN_ACCOUNT_UPDATED', 'Official institutional info updated');
        return publicProfile(updated);
      });
    },

    async listUsers(actor, filters) {
      requireAdmin(actor);
      return store.listUsers(filters);
    },

    async listSessions(actor) {
      requireAdmin(actor);
      return store.listSessions();
    },

    async listAudit(actor) {
      requireAdmin(actor);
      return store.listAudit();
    },
  };
}
