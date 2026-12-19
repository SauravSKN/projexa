import express, { Router } from 'express';
import { limitRequests } from '../../middleware/accountAccess.js';
import { evidenceFilePolicy, validateEvidenceFile } from '../evidence/evidenceFilePolicy.js';

export function meetingRoutes(meetingService, access, policy = evidenceFilePolicy()) {
  const router = Router();
  const guard = [access.session, access.passwordReady];
  const writeLimit = limitRequests(60_000, 120);
  const uploadLimit = limitRequests(60_000, 30);

  router.get('/meetings', ...guard, async (req, res, next) => {
    try {
      const data = await meetingService.getWorkspace(req.user, req.query ?? {});
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.post('/meetings/actions', ...guard, writeLimit, async (req, res, next) => {
    try {
      const data = await meetingService.executeAction(req.user, req.body ?? {});
      res.json({ success: true, data: data ?? null });
    } catch (err) {
      next(err);
    }
  });

  router.put(
    '/meetings/:meetingId/attachments',
    ...guard,
    uploadLimit,
    express.raw({ type: 'application/octet-stream', limit: policy.bytes, inflate: false }),
    async (req, res, next) => {
      try {
        const filename = req.get('X-Document-Name');
        const validated = validateEvidenceFile(req.body, filename, policy);
        const data = await meetingService.uploadAttachment(req.user, req.params.meetingId, validated);
        res.status(201).json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get('/meetings/:meetingId/attachments/:attachmentId', ...guard, async (req, res, next) => {
    try {
      const inline = req.query.preview === 'true';
      const file = await meetingService.getAttachmentContent(
        req.user,
        req.params.meetingId,
        req.params.attachmentId,
        { inline },
      );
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

  router.get('/admin/meetings', ...guard, access.administrator, async (req, res, next) => {
    try {
      const data = await meetingService.adminMeetingsMonitoring(req.user, req.query ?? {});
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
