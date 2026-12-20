import express, { Router } from 'express';
import { asyncRoute } from '../../middleware/accountAccess.js';

const ok = (res, data, status = 200) => res.status(status).json({ success: true, data });

export function projectRoutes(service, access) {
  const router = Router();
  const signed = [access.session, access.passwordReady];

  // Student Project Workspace & Drafts
  router.get('/student/project', ...signed, asyncRoute(async (req, res) => {
    return ok(res, await service.getStudentProjectWorkspace(req.user));
  }));

  router.get('/student/project/similarity', ...signed, asyncRoute(async (req, res) => {
    return ok(res, await service.checkTitleSimilarity(req.user, req.query));
  }));

  router.put('/student/project/draft', ...signed, asyncRoute(async (req, res) => {
    return ok(res, await service.saveStudentDraft(req.user, req.body));
  }));

  router.post('/student/project/:id/submit', ...signed, asyncRoute(async (req, res) => {
    return ok(res, await service.submitProposal(req.user, req.params.id, req.body));
  }));

  // Private Proposal Attachments
  router.post(
    '/projects/:id/documents',
    ...signed,
    express.raw({ type: '*/*', limit: '11mb' }),
    asyncRoute(async (req, res) => {
      const filename = req.get('x-filename') || req.query.filename || '';
      const contentType = req.get('content-type') || '';
      const revision = req.get('x-draft-revision') || req.query.revision || '';
      const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      return ok(
        res,
        await service.uploadDraftDocument(req.user, req.params.id, { buffer, filename, contentType, revision }),
        201,
      );
    }),
  );

  router.delete('/projects/:id/documents/:docId', ...signed, asyncRoute(async (req, res) => {
    return ok(res, await service.detachDraftDocument(req.user, req.params.id, req.params.docId, req.body));
  }));

  router.get('/projects/:id/documents/:docId', ...signed, asyncRoute(async (req, res) => {
    const { buffer, filename, contentType } = await service.downloadDocument(req.user, req.params.id, req.params.docId);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `inline; filename="${filename.replace(/"/g, '')}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    return res.status(200).send(buffer);
  }));

  // Approved Project Modification Workflow
  router.put('/student/project/:id/modifications/draft', ...signed, asyncRoute(async (req, res) => {
    return ok(res, await service.saveModificationDraft(req.user, req.params.id, req.body));
  }));

  router.post('/student/project/:id/modifications/:modId/submit', ...signed, asyncRoute(async (req, res) => {
    return ok(res, await service.submitModification(req.user, req.params.id, req.params.modId, req.body));
  }));

  // Mentor Proposal & Modification Review Queue
  router.get('/mentor/projects', ...signed, asyncRoute(async (req, res) => {
    return ok(res, await service.listMentorProjects(req.user, req.query));
  }));

  router.post('/mentor/projects/:id/review', ...signed, asyncRoute(async (req, res) => {
    return ok(res, await service.reviewProposal(req.user, req.params.id, req.body));
  }));

  router.post('/mentor/projects/:id/modifications/:modId/review', ...signed, asyncRoute(async (req, res) => {
    return ok(res, await service.reviewModification(req.user, req.params.id, req.params.modId, req.body));
  }));

  // Admin Institutional Project Monitoring
  router.get('/admin/projects', ...signed, asyncRoute(async (req, res) => {
    return ok(res, await service.getAdminProjects(req.user, req.query));
  }));

  return router;
}
