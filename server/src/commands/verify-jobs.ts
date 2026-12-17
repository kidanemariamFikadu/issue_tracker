/**
 * A hands-on check of the scheduled jobs against the real database. It ages a
 * couple of records on purpose, so run it against a development database only.
 *
 *   npm --workspace server run verify:jobs
 */
import { prisma } from '../prisma.js';
import {
  autoCloseResolvedIssues,
  purgeExpiredAttachments,
  pruneExpiredSessions,
} from './jobs.js';

const DAY = 86_400_000;

async function main() {
  console.log('--- FR-2.5: a Resolved issue closes automatically after 14 days ---');
  const resolved = await prisma.issueReport.findFirst({
    where: { status: 'resolved', deletedAt: null },
  });

  if (!resolved) {
    console.log('  no resolved issue to work with');
  } else {
    console.log(
      `  ${resolved.issueNumber}, resolved ${resolved.resolvedAt?.toISOString().slice(0, 10)}`,
    );

    // Freshly resolved: the job must leave it alone.
    await prisma.issueReport.update({
      where: { id: resolved.id },
      data: { resolvedAt: new Date(Date.now() - 2 * DAY) },
    });
    console.log('  closed while 2 days old:', await autoCloseResolvedIssues(), '(expected 0)');

    // Past the window: the job must close it.
    await prisma.issueReport.update({
      where: { id: resolved.id },
      data: { resolvedAt: new Date(Date.now() - 15 * DAY) },
    });
    const closed = await autoCloseResolvedIssues();
    const after = await prisma.issueReport.findUniqueOrThrow({ where: { id: resolved.id } });
    console.log(
      `  closed while 15 days old: ${closed} | status: ${after.status} | reason: ${after.closeReason}`,
    );

    const event = await prisma.issueEvent.findFirst({
      where: { issueReportId: resolved.id },
      orderBy: { createdAt: 'desc' },
    });
    console.log(
      `  history: ${event?.oldValue} -> ${event?.newValue}, actor ${
        event?.actorId ?? 'null (the scheduler)'
      }`,
    );
  }

  console.log();
  console.log('--- NFR-7: attachments are deleted 2 years after closing ---');
  const withFiles = await prisma.issueReport.findFirst({
    where: { attachments: { some: { purgedAt: null } } },
    include: { attachments: true },
  });

  if (!withFiles) {
    console.log('  no issue with attachments to work with');
  } else {
    console.log(`  ${withFiles.issueNumber} has ${withFiles.attachments.length} file(s)`);
    console.log('  purged while recently closed:', (await purgeExpiredAttachments()).purged, '(expected 0)');

    await prisma.issueReport.update({
      where: { id: withFiles.id },
      data: {
        status: 'closed',
        closedAt: new Date(Date.now() - 800 * DAY),
        closeReason: 'other',
      },
    });

    const { purged } = await purgeExpiredAttachments();
    const attachment = await prisma.attachment.findFirstOrThrow({
      where: { issueReportId: withFiles.id },
    });
    const kept = await prisma.issueReport.findUniqueOrThrow({
      where: { id: withFiles.id },
      include: { _count: { select: { attachments: true, comments: true, events: true } } },
    });

    console.log(
      `  purged after ageing the close by 800 days: ${purged} | purgedAt stamped: ${
        attachment.purgedAt !== null
      }`,
    );
    console.log(
      `  the record is kept: ${kept.issueNumber} | attachment rows ${kept._count.attachments}, comments ${kept._count.comments}, history ${kept._count.events}`,
    );
  }

  console.log();
  console.log('--- housekeeping ---');
  console.log('  expired sessions and links pruned:', await pruneExpiredSessions());
}

main()
  .catch((error: unknown) => {
    console.error('Job verification failed:', error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
