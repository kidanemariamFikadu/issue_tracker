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

export type PurgeResult = { purged: number; failed: number };

/**
 * NFR-7 - attachments on issues closed for more than 2 years are deleted. The
 * issue, its comments and its history are kept indefinitely; the rows stay so
 * the UI can show "File removed after retention period".
 *
 * Eligibility is per file, not per issue: a file is removed when its issue was
 * closed more than 2 years ago and the file itself is not yet purged. So a file
 * added to a comment after an earlier purge run is removed by the next run, and
 * nothing on an issue closed less than 2 years ago is ever touched.
 *
 * A file is marked purged only after the disk delete succeeded. A failure is
 * counted and logged WITHOUT the file's name or path (a name can identify a
 * person or a case) and the file is tried again on the next run.
 * `attachmentsPurgedAt` records when the issue was first cleared of files, and is
 * only set once nothing on the issue is left to remove.
 */
export async function purgeExpiredAttachments(
  now = new Date(),
  deleteFile: (path: string) => Promise<void> = deleteStoredFile,
): Promise<PurgeResult> {
  const cutoff = new Date(now.getTime() - 2 * 365 * 86_400_000);
  const unpurged = { purgedAt: null };

  const issues = await prisma.issueReport.findMany({
    where: {
      status: 'closed',
      closedAt: { lte: cutoff },
      OR: [
        { attachments: { some: unpurged } },
        { comments: { some: { attachments: { some: unpurged } } } },
      ],
    },
    select: {
      id: true,
      attachmentsPurgedAt: true,
      attachments: { where: unpurged, select: { id: true, path: true } },
      comments: {
        select: { attachments: { where: unpurged, select: { id: true, path: true } } },
      },
    },
  });

  let purged = 0;
  let failed = 0;

  for (const issue of issues) {
    const commentFiles = issue.comments.flatMap((c) => c.attachments);
    const doneIssueFiles: string[] = [];
    const doneCommentFiles: string[] = [];
    let failedHere = 0;

    for (const file of issue.attachments) {
      try {
        await deleteFile(file.path);
        doneIssueFiles.push(file.id);
      } catch {
        failedHere += 1;
      }
    }
    for (const file of commentFiles) {
      try {
        await deleteFile(file.path);
        doneCommentFiles.push(file.id);
      } catch {
        failedHere += 1;
      }
    }

    await prisma.$transaction(async (tx) => {
      if (doneIssueFiles.length) {
        await tx.attachment.updateMany({
          where: { id: { in: doneIssueFiles } },
          data: { purgedAt: now },
        });
      }
      if (doneCommentFiles.length) {
        await tx.commentAttachment.updateMany({
          where: { id: { in: doneCommentFiles } },
          data: { purgedAt: now },
        });
      }
      if (failedHere === 0 && issue.attachmentsPurgedAt === null) {
        await tx.issueReport.update({
          where: { id: issue.id },
          data: { attachmentsPurgedAt: now },
        });
      }
    });

    purged += doneIssueFiles.length + doneCommentFiles.length;
    failed += failedHere;
  }

  if (failed > 0) {
    console.warn(`[retention] ${failed} file(s) could not be deleted and will be tried again at the next run.`);
  }

  return { purged, failed };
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
