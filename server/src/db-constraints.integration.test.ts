import { describe, expect, it } from 'vitest';
import { prisma } from './prisma.js';
import { ensureCounter, makeApplication, makeExternalReporter, makeIssue, makeUser } from './test/factories.js';

/** The database itself refuses an issue or comment with both authors, or none. */
describe('exactly one author column', () => {
  it('is enforced on issues and comments', async () => {
    await ensureCounter(1);
    const app = await makeApplication();
    const staff = await makeUser({ role: 'user' });
    const ext = await makeExternalReporter(app);
    const issue = await makeIssue({ application: app, creator: staff });

    await expect(prisma.issueReport.update({ where: { id: issue.id }, data: { externalReporterId: ext.id } })).rejects.toThrow();
    await expect(prisma.issueReport.update({ where: { id: issue.id }, data: { createdById: null } })).rejects.toThrow();

    const base = { issueReportId: issue.id, comment: 'x' };
    await expect(prisma.issueComment.create({ data: base })).rejects.toThrow();
    await expect(
      prisma.issueComment.create({ data: { ...base, createdById: staff.id, externalReporterId: ext.id } }),
    ).rejects.toThrow();
    await expect(prisma.issueComment.create({ data: { ...base, createdById: staff.id } })).resolves.toBeTruthy();
    await expect(prisma.issueComment.create({ data: { ...base, externalReporterId: ext.id } })).resolves.toBeTruthy();
  });
});
