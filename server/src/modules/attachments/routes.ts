import { Router } from 'express';
import fs from 'node:fs';
import { prisma } from '../../prisma.js';
import { handler } from '../../lib/http.js';
import { notFound } from '../../lib/errors.js';
import { currentUser, type AuthUser } from '../../middleware/auth.js';
import { can } from '../../domain/permissions.js';
import { canViewIssue, commentVisibilityFilter } from '../../domain/visibility.js';
import { fileHeaders, resolveStoredPath } from '../../domain/uploads.js';
import { canViewIncident, isRestricted } from '../../domain/incident-visibility.js';

export const attachmentsRouter = Router();

/**
 * FR-8.5 / FR-1.7 - who may open an issue's files: whoever can see the issue, and
 * those who hold issue.delete, who may also see a deleted one (so an admin reviewing
 * it can open its files). Anyone else gets the same 404 as for a file that does not exist.
 */
async function canReachIssueFiles(user: AuthUser, issueId: string): Promise<boolean> {
  if (await canViewIssue(user, issueId)) return true;
  if (!can(user.role, 'issue.delete')) return false;
  return (await prisma.issueReport.count({ where: { id: issueId, deletedAt: { not: null } } })) > 0;
}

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
    if (!(await canReachIssueFiles(user, attachment.issueReportId))) {
      throw notFound('That file does not exist.');
    }
    send(res, req.query.view === '1', attachment);
  }),
);

/** The same rule for comment attachments. */
attachmentsRouter.get(
  '/comments/:id',
  handler(async (req, res) => {
    const user = currentUser(req);

    // A removed comment's files go with it, and a non-staff viewer of a
    // module-filed issue only reaches files on comments the reporter can read.
    const attachment = await prisma.commentAttachment.findFirst({
      where: {
        id: req.params.id!,
        comment: { deletedAt: null, AND: [commentVisibilityFilter(user)] },
      },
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
    if (!(await canReachIssueFiles(user, attachment.comment.issueReportId))) {
      throw notFound('That file does not exist.');
    }
    send(res, req.query.view === '1', attachment);
  }),
);

/**
 * NFR-10 / FR-13.17 - incident files, behind the incident visibility rule. To
 * anyone outside it the file does not exist; a read of a restricted incident's
 * file is recorded in its access log.
 */
attachmentsRouter.get(
  '/incidents/:id',
  handler(async (req, res) => {
    const user = currentUser(req);
    const id = req.params.id!;
    const attachment = /^[0-9a-f-]{36}$/i.test(id)
      ? await prisma.incidentAttachment.findUnique({
          where: { id },
          select: {
            path: true,
            originalName: true,
            mimeType: true,
            incidentId: true,
            incident: { select: { number: true, class: true } },
          },
        })
      : null;
    if (!attachment || !(await canViewIncident(user, attachment.incidentId))) {
      throw notFound('That file does not exist.');
    }
    if (isRestricted(attachment.incident.class)) {
      await prisma.incidentAccessLog.create({
        data: {
          incidentId: attachment.incidentId,
          incidentNumber: attachment.incident.number,
          userId: user.id,
          action: 'attachment_read',
        },
      });
    }
    // Incident files are kept with the record (FR-13.17) and never purged on their own.
    send(res, req.query.view === '1', { ...attachment, purgedAt: null });
  }),
);

function send(
  res: import('express').Response,
  view: boolean,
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

  // NFR-3 - images and videos inline; PDFs and logs download, or open in the viewer with ?view=1.
  for (const [name, value] of Object.entries(fileHeaders(attachment.mimeType, attachment.originalName, view))) {
    res.setHeader(name, value);
  }

  fs.createReadStream(absolute).pipe(res);
}
