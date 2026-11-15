import { Router } from 'express';
import fs from 'node:fs';
import { prisma } from '../../prisma.js';
import { handler } from '../../lib/http.js';
import { notFound } from '../../lib/errors.js';
import { currentUser } from '../../middleware/auth.js';
import { canViewIssue } from '../../domain/visibility.js';
import { isInline, resolveStoredPath } from '../../domain/uploads.js';

export const attachmentsRouter = Router();

/**
 * NFR-3 / GAP-9 - attachments live on a private disk and are served only
 * through this authenticated route, which checks the viewer can see the issue
 * the file belongs to. Nothing under the storage root is statically served.
 */
attachmentsRouter.get(
  '/:id',
  handler(async (req, res) => {
    const user = currentUser(req);

    const attachment = await prisma.attachment.findUnique({
      where: { id: req.params.id! },
      select: {
        path: true,
        originalName: true,
        mimeType: true,
        sizeBytes: true,
        purgedAt: true,
        issueReportId: true,
      },
    });
    if (!attachment) throw notFound('That file does not exist.');
    if (!(await canViewIssue(user, attachment.issueReportId))) {
      throw notFound('That file does not exist.');
    }
    send(res, attachment);
  }),
);

/** The same rule for comment attachments. */
attachmentsRouter.get(
  '/comments/:id',
  handler(async (req, res) => {
    const user = currentUser(req);

    const attachment = await prisma.commentAttachment.findUnique({
      where: { id: req.params.id! },
      select: {
        path: true,
        originalName: true,
        mimeType: true,
        sizeBytes: true,
        purgedAt: true,
        comment: { select: { issueReportId: true } },
      },
    });
    if (!attachment) throw notFound('That file does not exist.');
    if (!(await canViewIssue(user, attachment.comment.issueReportId))) {
      throw notFound('That file does not exist.');
    }
    send(res, attachment);
  }),
);

function send(
  res: import('express').Response,
  attachment: {
    path: string;
    originalName: string;
    mimeType: string;
    purgedAt: Date | null;
  },
) {
  // NFR-7 - deleted attachments show as "File removed after retention period".
  if (attachment.purgedAt) {
    res.status(410).json({
      error: {
        code: 'file_purged',
        message: 'File removed after retention period',
      },
    });
    return;
  }

  const absolute = resolveStoredPath(attachment.path);
  if (!fs.existsSync(absolute)) {
    res.status(404).json({ error: { code: 'not_found', message: 'That file is missing.' } });
    return;
  }

  // NFR-3 - images and videos inline; PDFs and logs as downloads.
  const disposition = isInline(attachment.mimeType) ? 'inline' : 'attachment';
  const safeName = attachment.originalName.replace(/["\\\r\n]/g, '_');

  res.setHeader('Content-Type', attachment.mimeType);
  res.setHeader(
    'Content-Disposition',
    `${disposition}; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(attachment.originalName)}`,
  );
  // Never let a stored file be interpreted as a document in the viewer's origin.
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.setHeader('Cache-Control', 'private, max-age=0, must-revalidate');

  fs.createReadStream(absolute).pipe(res);
}
