import { Router } from 'express';
import { asyncRoute } from '../../middleware/accountAccess.js';

const ok = (res, data, status = 200) => res.status(status).json({ success: true, data });

export function teamRoutes(directory, teams, access, monitoring = null) {
  const router = Router();
  const signed = [access.session, access.passwordReady];

  // Mentor Student Directory
  router.get('/mentor/directory', ...signed, asyncRoute(async (req, res) => {
    return ok(res, await directory.list(req.user, req.query));
  }));
  router.get('/mentor/directory/:id', ...signed, asyncRoute(async (req, res) => {
    return ok(res, await directory.detail(req.user, req.params.id));
  }));
  router.get('/mentor/directory/:id/avatar', ...signed, asyncRoute(async (req, res) => {
    const { buffer, mimeType } = await directory.getStudentAvatar(req.user, req.params.id);
    res.setHeader('Content-Type', mimeType);
    res.setHeader('Cache-Control', 'private, no-store');
    return res.status(200).send(buffer);
  }));

  // Mentor Draft Teams, Invitations, Roles, and Finalization
  router.get('/mentor/teams', ...signed, asyncRoute(async (req, res) => {
    return ok(res, await teams.listMentorTeams(req.user));
  }));
  if (monitoring) {
    router.get('/mentor/teams/:id/monitoring', ...signed, asyncRoute(async (req, res) => {
      return ok(res, await monitoring.getMentorTeamMonitoring(req.user, req.params.id));
    }));
  }
  router.post('/mentor/teams', ...signed, asyncRoute(async (req, res) => {
    return ok(res, await teams.createDraftTeam(req.user, req.body), 201);
  }));
  router.patch('/mentor/teams/:id', ...signed, asyncRoute(async (req, res) => {
    return ok(res, await teams.renameTeam(req.user, req.params.id, req.body));
  }));
  router.post('/mentor/teams/:id/requests/:requestId/decide', ...signed, asyncRoute(async (req, res) => {
    return ok(res, await teams.decideTeamRequest(req.user, req.params.id, req.params.requestId, req.body));
  }));
  router.post('/mentor/teams/:id/invitations', ...signed, asyncRoute(async (req, res) => {
    return ok(res, await teams.inviteStudent(req.user, req.params.id, req.body?.studentId), 201);
  }));
  router.post('/mentor/teams/:id/invitations/:studentId', ...signed, asyncRoute(async (req, res) => {
    return ok(res, await teams.manageInvitation(req.user, req.params.id, req.params.studentId, req.body));
  }));
  router.post('/mentor/teams/:id/leader', ...signed, asyncRoute(async (req, res) => {
    return ok(res, await teams.appointLeader(req.user, req.params.id, req.body));
  }));
  router.post('/mentor/teams/:id/members/:studentId/remove', ...signed, asyncRoute(async (req, res) => {
    return ok(res, await teams.removeMember(req.user, req.params.id, req.params.studentId, req.body));
  }));
  router.put('/mentor/teams/:id/members/:studentId/responsibilities', ...signed, asyncRoute(async (req, res) => {
    return ok(res, await teams.assignResponsibilities(req.user, req.params.id, req.params.studentId, req.body));
  }));
  router.post('/mentor/teams/:id/finalize', ...signed, asyncRoute(async (req, res) => {
    return ok(res, await teams.finalizeTeam(req.user, req.params.id, req.body));
  }));
  router.post('/mentor/teams/:id/disband', ...signed, asyncRoute(async (req, res) => {
    return ok(res, await teams.disbandTeam(req.user, req.params.id, req.body));
  }));

  // Student Team Workspace & Invitation Responses
  router.get('/student/team', ...signed, asyncRoute(async (req, res) => {
    return ok(res, await teams.getStudentTeamWorkspace(req.user));
  }));
  router.post('/student/invitations/:id/respond', ...signed, asyncRoute(async (req, res) => {
    return ok(res, await teams.respondToInvitation(req.user, req.params.id, req.body));
  }));
  router.post('/student/team/requests', ...signed, asyncRoute(async (req, res) => {
    return ok(res, await teams.submitStudentRequest(req.user, req.body), 201);
  }));
  router.get('/student/team/members/:studentId/profile', ...signed, asyncRoute(async (req, res) => {
    return ok(res, await teams.getTeammateProfile(req.user, req.params.studentId));
  }));
  router.get('/student/team/members/:studentId/avatar', ...signed, asyncRoute(async (req, res) => {
    await teams.getTeammateProfile(req.user, req.params.studentId);
    const { buffer, mimeType } = await directory.getStudentAvatar({ ...req.user, role: 'mentor' }, req.params.studentId);
    res.setHeader('Content-Type', mimeType);
    res.setHeader('Cache-Control', 'private, no-store');
    return res.status(200).send(buffer);
  }));

  return router;
}
