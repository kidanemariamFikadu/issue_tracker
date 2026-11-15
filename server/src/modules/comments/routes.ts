import { Router } from 'express';
import { z } from 'zod';
import { prisma, notDeleted } from '../../prisma.js';
import { handler } from '../../lib/http.js';
import { forbidden, notFound, unprocessable } from '../../lib/errors.js';
import { currentUser, requirePermission } from '../../middleware/auth.js';
import { uploadFiles } from '../../middleware/upload.js';
import { canViewIssue } from '../../domain/visibility.js';
import { notify } from '../../domain/notifications.js';
import { deleteStoredFile, storeFile, MAX_FILES, type StoredFile } from '../../domain/uploads.js';
import { can } from '../../domain/permissions.js';

export const commentsRouter = Router();

const commentSchema = z.object({
  comment: z.string().trim().min(3, 'A comment needs at least 3 characters.').max(10_000),
});

const commentSelect = {
  id: true,
  comment: true,
  createdAt: true,
  updatedAt: true,
  editedAt: true,
  deletedAt: true,
  author: { select: { id: true, name: true, profilePhoto: true } },
  attachments: {
    select: {
      id: true,
      originalName: true,
      mimeType: true,
      sizeBytes: true,
      purgedAt: true,
    },
    orderBy: { createdAt: 'asc' as const },
  },
} as const;

/** GET /api/issues/:issueId/comments - FR-3.3, chronological order. */
commentsRouter.get(
  '/:issueId/comments',
  handler(async (req, res) => {
    const user = currentUser(req);

    // FR-8.5 - an admin reviewing a deleted issue can still read its thread.
    // Posting to one is still refused: the POST below uses canViewIssue alone.
    const visible =
      (await canViewIssue(user, req.params.issueId!)) ||
      (can(user.role, 'issue.delete') &&
        (await prisma.issueReport.count({
          where: { id: req.params.issueId!, deletedAt: { not: null } },
        })) > 0);

    if (!visible) throw notFound('That issue does not exist, or you cannot see it.');

    const comments = await prisma.issueComment.findMany({
      where: { issueReportId: req.params.issueId! },
      orderBy: { createdAt: 'asc' },
      select: commentSelect,
    });

    // FR-3.4 - a deleted comment keeps its place in the thread as "Comment removed".
    res.json({
      data: comments.map((c) =>
        c.deletedAt
          ? {
              id: c.id,
              comment: null,
              removed: true,
              createdAt: c.createdAt,
              editedAt: null,
              author: c.author,
              attachments: [],
              canEdit: false,
            }
          : {
              ...c,
              removed: false,
              canEdit: c.author.id === user.id,
            },
      ),
    });
  }),
);

/** POST /api/issues/:issueId/comments - FR-3.1, FR-3.2 */
commentsRouter.post(
  '/:issueId/comments',
  requirePermission('issue.comment'),
  uploadFiles,
  handler(async (req, res) => {
    const user = currentUser(req);
    const body = commentSchema.parse(req.body);
    const files = (req.files as Express.Multer.File[] | undefined) ?? [];

    if (!(await canViewIssue(user, req.params.issueId!))) {
      throw notFound('That issue does not exist, or you cannot see it.');
    }
    if (files.length > MAX_FILES) throw unprocessable(`You can attach at most ${MAX_FILES} files.`);

    const stored: StoredFile[] = [];
    try {
      for (const file of files) stored.push(await storeFile(file, 'comments'));
    } catch (error) {
      await Promise.all(stored.map((s) => deleteStoredFile(s.path).catch(() => undefined)));
      throw error;
    }

    let comment;
    try {
      comment = await prisma.issueComment.create({
        data: {
          issueReportId: req.params.issueId!,
          comment: body.comment,
          createdById: user.id,
          attachments: { createMany: { data: stored } },
        },
        select: commentSelect,
      });
    } catch (error) {
      await Promise.all(stored.map((s) => deleteStoredFile(s.path).catch(() => undefined)));
      throw error;
    }

    // FR-3.2 - creator, assignee, followers and earlier commenters; never the author.
    await notify('comment.added', {
      issueId: req.params.issueId!,
      actorId: user.id,
      actorName: user.name,
      extra: { commentId: comment.id, excerpt: body.comment.slice(0, 140) },
    });

    res.status(201).json({ ...comment, removed: false, canEdit: true });
  }),
);

/** PATCH /api/comments/:id - FR-3.4, an author edits their own comment at any time. */
commentsRouter.patch(
  '/comments/:id',
  requirePermission('issue.comment'),
  handler(async (req, res) => {
    const user = currentUser(req);
    const body = commentSchema.parse(req.body);

    const existing = await prisma.issueComment.findFirst({
      where: { id: req.params.id!, ...notDeleted },
      select: { id: true, createdById: true, comment: true },
    });
    if (!existing) throw notFound('That comment no longer exists.');
    if (existing.createdById !== user.id) throw forbidden('You can only edit your own comments.');

    const comment = await prisma.issueComment.update({
      where: { id: existing.id },
      data: {
        comment: body.comment,
        // FR-3.4 - an edited comment shows an "edited" label.
        ...(body.comment !== existing.comment ? { editedAt: new Date() } : {}),
      },
      select: commentSelect,
    });

    res.json({ ...comment, removed: false, canEdit: true });
  }),
);

/** DELETE /api/comments/:id - FR-3.4 / NFR-5, soft-deleted. */
commentsRouter.delete(
  '/comments/:id',
  requirePermission('issue.comment'),
  handler(async (req, res) => {
    const user = currentUser(req);
    const existing = await prisma.issueComment.findFirst({
      where: { id: req.params.id!, ...notDeleted },
      select: { id: true, createdById: true },
    });
    if (!existing) throw notFound('That comment no longer exists.');
    if (existing.createdById !== user.id) throw forbidden('You can only delete your own comments.');

    await prisma.issueComment.update({
      where: { id: existing.id },
      data: { deletedAt: new Date() },
    });
    res.status(204).end();
  }),
);
