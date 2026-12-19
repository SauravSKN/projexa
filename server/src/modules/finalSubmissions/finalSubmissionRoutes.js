import express, { Router } from 'express';
import { limitRequests } from '../../middleware/accountAccess.js';
import { validateEvidenceFile } from '../evidence/evidenceFilePolicy.js';
import { finalSubmissionFilePolicy } from './finalSubmissionValidation.js';

export function finalSubmissionRoutes(service, access, policy = finalSubmissionFilePolicy()) {
  const router = Router();
  const guard = [access.session, access.passwordReady];
  const writeLimit = limitRequests(60_000, 120);
  const uploadLimit = limitRequests(60_000, 30);

  router.get('/final-submissions', ...guard, async (req, res, next) => {
    try {
      const data = await service.listProjects(req.user);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.get('/mentor/final-submissions', ...guard, async (req, res, next) => {
    try {
      const data = await service.listMentorQueue(req.user, req.query ?? {});
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.get('/admin/final-submissions', ...guard, access.administrator, async (req, res, next) => {
    try {
      const data = await service.adminMonitoring(req.user, req.query ?? {});
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.get('/final-submissions/:projectId', ...guard, async (req, res, next) => {
    try {
      const data = await service.getWorkspace(req.user, req.params.projectId);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.put('/final-submissions/:projectId/draft', ...guard, writeLimit, async (req, res, next) => {
    try {
      const data = await service.saveDraft(req.user, req.params.projectId, req.body ?? {});
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.put(
    '/final-submissions/:projectId/files',
    ...guard,
    uploadLimit,
    express.raw({ type: 'application/octet-stream', limit: policy.bytes, inflate: false }),
    async (req, res, next) => {
      try {
        const filename = req.get('X-Document-Name');
        const requirementId = req.get('X-Requirement-Id') || null;
        const validated = validateEvidenceFile(req.body, filename, policy);
        const data = await service.uploadDraftFile(req.user, req.params.projectId, { requirementId, validated });
        res.status(201).json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  router.delete('/final-submissions/:projectId/files/:fileId', ...guard, writeLimit, async (req, res, next) => {
    try {
      const data = await service.removeDraftFile(req.user, req.params.projectId, req.params.fileId);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.get('/final-submissions/:projectId/files/:fileId', ...guard, async (req, res, next) => {
    try {
      const inline = req.query.preview === 'true';
      const file = await service.getFileContent(req.user, req.params.projectId, req.params.fileId, { inline });
      res.setHeader('Content-Type', file.contentType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader(
        'Content-Disposition',
        `${file.disposition}; filename="${file.filename.replace(/"/g, '')}"`,
      );
      res.send(file.buffer);
    } catch (err) {
      next(err);
    }
  });

  router.post('/final-submissions/:projectId/submit', ...guard, writeLimit, async (req, res, next) => {
    try {
      const data = await service.submit(req.user, req.params.projectId, req.body ?? {});
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.post('/final-submissions/:projectId/review', ...guard, writeLimit, async (req, res, next) => {
    try {
      const data = await service.review(req.user, req.params.projectId, req.body ?? {});
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.post('/final-submissions/:projectId/requirements', ...guard, writeLimit, async (req, res, next) => {
    try {
      const data = await service.addRequirement(req.user, req.params.projectId, req.body ?? {});
      res.status(201).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/final-submissions/:projectId/requirements/:requirementId', ...guard, writeLimit, async (req, res, next) => {
    try {
      const data = await service.updateRequirement(
        req.user,
        req.params.projectId,
        req.params.requirementId,
        req.body ?? {},
      );
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
