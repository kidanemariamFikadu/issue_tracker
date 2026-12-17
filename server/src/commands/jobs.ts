import { prisma, notDeleted } from '../prisma.js';
import { REOPEN_WINDOW_DAYS } from '../domain/lifecycle.js';
import { deleteStoredFile } from '../domain/uploads.js';
import { queueWebhook } from '../domain/webhooks.js';

/**
 * FR-2.5 - a Resolved issue closes automatically 14 days after resolution.
 * The transition is attributed to the system, not to a user.
 */
export async function autoCloseResolvedIssues(now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - REOPEN_WINDOW_DAYS * 86_400_000);

  const due = await prisma.issueReport.findMany({
    where: { ...notDeleted, status: 'resolved', resolvedAt: { lte: cutoff } },
    select: { id: true },
  });
  if (due.length === 0) return 0;

  await prisma.$transaction(async (tx) => {
    await tx.issueReport.updateMany({
      where: { id: { in: due.map((d) => d.id) } },
      data: { status: 'closed', closedAt: now, closeReason: 'resolved_timeout' },
    });
    // NFR-5 - the history records who and when; actorId null means the scheduler.
    await tx.issueEvent.createMany({
      data: due.map((d) => ({
        issueReportId: d.id,
        actorId: null,
        field: 'status',
        oldValue: 'resolved',
        newValue: 'closed',
      })),
    });
  });

  /**
   * FR-12.10 - an auto-close still reaches the app that filed it. FR-5.1 says
   * this status change sends no in-app notification, which is about staff;
   * an end user who reported a problem should still learn it was closed.
   */
  for (const issue of due) {
    await queueWebhook({ issueId: issue.id, event: 'issue.closed' });
  }

  return due.length;
}

/**
 * NFR-7 - attachments on issues closed for more than 2 years are deleted. The
 * issue, its comments and its history are kept indefinitely; the rows stay so
 * the UI can show "File removed after retention period".
 */
export async function purgeExpiredAttachments(now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - 2 * 365 * 86_400_000);

  const issues = await prisma.issueReport.findMany({
    where: {
      status: 'closed',
      closedAt: { lte: cutoff },
      attachmentsPurgedAt: null,
    },
    select: {
      id: true,
      attachments: { where: { purgedAt: null }, select: { id: true, path: true } },
      comments: {
        select: { attachments: { where: { purgedAt: null }, select: { id: true, path: true } } },
      },
    },
  });

  let purged = 0;

  for (const issue of issues) {
    const commentFiles = issue.comments.flatMap((c) => c.attachments);
    const all = [...issue.attachments, ...commentFiles];

    for (const file of all) {
      await deleteStoredFile(file.path).catch((error) => {
        console.warn(`[retention] could not delete ${file.path}:`, error);
      });
    }

    await prisma.$transaction(async (tx) => {
      if (issue.attachments.length) {
        await tx.attachment.updateMany({
          where: { id: { in: issue.attachments.map((a) => a.id) } },
          data: { purgedAt: now },
        });
      }
      if (commentFiles.length) {
        await tx.commentAttachment.updateMany({
          where: { id: { in: commentFiles.map((a) => a.id) } },
          data: { purgedAt: now },
        });
      }
      await tx.issueReport.update({
        where: { id: issue.id },
        data: { attachmentsPurgedAt: now },
      });
    });

    purged += all.length;
  }

  return purged;
}

/**
 * Housekeeping: expired sessions and used invite links need not be kept, nor
 * passkey (WebAuthn) challenges past their five minutes: an expired one is
 * already refused, this only stops the table growing.
 */
export async function pruneExpiredSessions(now = new Date()): Promise<number> {
  const [sessions, invites, challenges] = await Promise.all([
    prisma.session.deleteMany({
      where: { OR: [{ expiresAt: { lt: now } }, { revokedAt: { lt: new Date(now.getTime() - 30 * 86_400_000) } }] },
    }),
    prisma.inviteToken.deleteMany({ where: { expiresAt: { lt: new Date(now.getTime() - 30 * 86_400_000) } } }),
    prisma.webauthnChallenge.deleteMany({ where: { expiresAt: { lt: now } } }),
  ]);
  return sessions.count + invites.count + challenges.count;
}
