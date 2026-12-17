import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../prisma.js';
import { ensureCounter, makeApplication, makeIssue, makeUser } from '../test/factories.js';
import { purgeExpiredAttachments } from './jobs.js';

/** NFR-7 - attachment retention. */
const DAY = 86_400_000;

async function closedIssue(daysAgo: number) {
  const app = await makeApplication();
  const owner = await makeUser({ role: 'user' });
  const issue = await makeIssue({ application: app, creator: owner, status: 'closed' });
  await prisma.issueReport.update({
    where: { id: issue.id },
    data: { closedAt: new Date(Date.now() - daysAgo * DAY), closeReason: 'other' },
  });
  return { issue, owner };
}

const addFile = (issueReportId: string, name: string) =>
  prisma.attachment.create({
    data: { issueReportId, path: name, originalName: name, mimeType: 'text/plain', sizeBytes: 1 },
  });
const addCommentFile = async (issueReportId: string, authorId: string, name: string) => {
  const comment = await prisma.issueComment.create({ data: { issueReportId, comment: 'later', createdById: authorId } });
  return prisma.commentAttachment.create({
    data: { issueCommentId: comment.id, path: name, originalName: name, mimeType: 'text/plain', sizeBytes: 1 },
  });
};

describe('NFR-7 - purging attachments', () => {
  beforeEach(async () => ensureCounter(1));

  it('removes files after two years and leaves a recently closed issue alone', async () => {
    const old = await closedIssue(800);
    const recent = await closedIssue(400);
    const oldFile = await addFile(old.issue.id, 'old.txt');
    const recentFile = await addFile(recent.issue.id, 'recent.txt');
    const deleted: string[] = [];

    const result = await purgeExpiredAttachments(new Date(), async (p) => void deleted.push(p));
    expect(result).toEqual({ purged: 1, failed: 0 });
    expect(deleted).toEqual(['old.txt']);
    expect((await prisma.attachment.findUniqueOrThrow({ where: { id: oldFile.id } })).purgedAt).not.toBeNull();
    expect((await prisma.attachment.findUniqueOrThrow({ where: { id: recentFile.id } })).purgedAt).toBeNull();
  });

  it('also removes a file added to a comment after an earlier purge', async () => {
    const { issue, owner } = await closedIssue(800);
    await addFile(issue.id, 'first.txt');
    await purgeExpiredAttachments(new Date(), async () => {});
    expect((await prisma.issueReport.findUniqueOrThrow({ where: { id: issue.id } })).attachmentsPurgedAt).not.toBeNull();

    const late = await addCommentFile(issue.id, owner.id, 'late.txt');
    const deleted: string[] = [];
    const result = await purgeExpiredAttachments(new Date(), async (p) => void deleted.push(p));
    expect(result.purged).toBe(1);
    expect(deleted).toEqual(['late.txt']);
    expect((await prisma.commentAttachment.findUniqueOrThrow({ where: { id: late.id } })).purgedAt).not.toBeNull();
  });

  it('does not mark a file purged when the disk delete failed, and retries it', async () => {
    const { issue } = await closedIssue(800);
    const file = await addFile(issue.id, 'secret-name.txt');
    const warnings: string[] = [];
    const warn = console.warn;
    console.warn = (...args: unknown[]) => void warnings.push(args.join(' '));
    try {
      const result = await purgeExpiredAttachments(new Date(), async () => {
        throw new Error('EBUSY secret-name.txt');
      });
      expect(result).toEqual({ purged: 0, failed: 1 });
    } finally {
      console.warn = warn;
    }
    expect(warnings.join(' ')).not.toContain('secret-name');
    expect((await prisma.attachment.findUniqueOrThrow({ where: { id: file.id } })).purgedAt).toBeNull();
    expect((await prisma.issueReport.findUniqueOrThrow({ where: { id: issue.id } })).attachmentsPurgedAt).toBeNull();

    const retry = await purgeExpiredAttachments(new Date(), async () => {});
    expect(retry).toEqual({ purged: 1, failed: 0 });
  });
});
