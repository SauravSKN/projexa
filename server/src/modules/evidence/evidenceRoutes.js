import express, { Router } from 'express';
import { ApiError } from '../accounts/validation.js';
import { limitRequests } from '../../middleware/accountAccess.js';
import { evidenceFilePolicy, validateEvidenceFile } from './evidenceFilePolicy.js';

export function evidenceRoutes(evidenceService, access, policy = evidenceFilePolicy()) {
  const router = Router();
  const guard = [access.session, access.passwordReady];
  const writeLimit = limitRequests(60_000, 120);
  const uploadLimit = limitRequests(60_000, 30);

  router.get('/evidence', ...guard, async (req, res, next) => {
    try {
      const data = await evidenceService.listEvidence(req.user, req.query ?? {});
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.get('/admin/evidence', ...guard, access.administrator, async (req, res, next) => {
    try {
      const data = await evidenceService.getAdminEvidenceMonitoring(req.user, req.query ?? {});
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.get('/evidence/:evidenceId', ...guard, async (req, res, next) => {
    try {
      const data = await evidenceService.getEvidenceDetail(req.user, req.params.evidenceId);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.post('/tasks/:taskId/evidence', ...guard, writeLimit, async (req, res, next) => {
    try {
      const data = await evidenceService.createDraft(req.user, req.params.taskId, req.body ?? {});
      res.status(201).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.put('/evidence/:evidenceId/draft', ...guard, writeLimit, async (req, res, next) => {
    try {
      const data = await evidenceService.saveDraft(req.user, req.params.evidenceId, req.body ?? {});
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.put(
    '/evidence/:evidenceId/files',
    ...guard,
    uploadLimit,
    express.raw({ type: 'application/octet-stream', limit: policy.bytes, inflate: false }),
    async (req, res, next) => {
      try {
        if (req.user.role !== 'student') {
          throw new ApiError(403, 'FORBIDDEN', 'Only assigned students can upload evidence files.');
        }
        const revision = Number(req.get('X-Draft-Revision'));
        const filename = req.get('X-Document-Name');
        const validated = validateEvidenceFile(req.body, filename, policy);
        const data = await evidenceService.uploadFile(req.user, req.params.evidenceId, revision, validated);
        res.status(201).json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  router.delete('/evidence/:evidenceId/files/:fileId', ...guard, writeLimit, async (req, res, next) => {
    try {
      const revision = Number(req.query.revision ?? req.body?.revision);
      const data = await evidenceService.removeDraftFile(
        req.user,
        req.params.evidenceId,
        req.params.fileId,
        revision,
      );
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.post('/evidence/:evidenceId/submit', ...guard, writeLimit, async (req, res, next) => {
    try {
      const data = await evidenceService.submitEvidence(req.user, req.params.evidenceId, req.body ?? {});
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.post('/evidence/:evidenceId/review', ...guard, writeLimit, async (req, res, next) => {
    try {
      const data = await evidenceService.reviewEvidence(req.user, req.params.evidenceId, req.body ?? {});
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.get('/evidence/:evidenceId/files/:fileId', ...guard, async (req, res, next) => {
    try {
      const inline = req.query.preview === 'true';
      const file = await evidenceService.getFileContent(req.user, req.params.evidenceId, req.params.fileId, {
        inline,
      });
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

  return router;
}
