import { describe, expect, it } from 'vitest';
import { prisma } from '../../prisma.js';
import {
  attachToApplication,
  ensureCounter,
  makeApplication,
  makeExternalReporter,
  makeIntegration,
  makeIssue,
  makeUser,
  signIn,
} from '../../test/factories.js';

/**
 * FR-1.5 (who may rewrite a report), FR-2.6 / FR-2.8 (close reasons), FR-3.1 /
 * FR-3.6 (comments on module-filed issues), FR-12.6, FR-12.10 and GAP-4.
 */

const LOG = Buffer.from('2026-01-01 something failed\n');

async function staffIssue() {
  await ensureCounter(1);
  const shop = await makeApplication('Shop');
  const owner = await makeUser({ role: 'user' });
  await attachToApplication(owner, shop);
  const issue = await makeIssue({ application: shop, creator: owner });
  return { shop, owner, issue };
}

async function moduleIssue() {
  await ensureCounter(1);
  const shop = await makeApplication('Shop');
  await makeIntegration(shop, { webhookUrl: 'https://hooks.example.com/shop' });
  const reporter = await makeExternalReporter(shop);
  const issue = await makeIssue({ application: shop, externalReporterId: reporter.id });
  return { shop, reporter, issue };
}

const events = (issueReportId: string) =>
  prisma.issueEvent.findMany({ where: { issueReportId }, orderBy: { id: 'asc' } });

describe('FR-1.5 - only the person who filed an issue may rewrite it', () => {
  it('lets the owner change the text and files, recording each change', async () => {
    const { owner, issue } = await staffIssue();
    const agent = await signIn(owner);

    const added = await agent
      .patch(`/api/issues/${issue.id}`)
      .field('issue', 'A clearer title')
      .field('description', 'First line\r\nSecond line')
      .attach('attachments', LOG, 'first.log')
      .expect(200);
    expect(added.body).toMatchObject({ issue: 'A clearer title', canEdit: true });
    expect(added.body.description).toBe('First line\nSecond line');
    expect(added.body.attachments).toHaveLength(1);

    // One file to remove arrives from a multipart form as a single string.
    const removed = await agent
      .patch(`/api/issues/${issue.id}`)
      .field('removeAttachmentIds', added.body.attachments[0].id)
      .field('description', 'First line\r\nSecond line')
      .expect(200);
    expect(removed.body.attachments).toHaveLength(0);

    const history = await events(issue.id);
    expect(history.map((e) => e.field)).toEqual([
      'title',
      'description',
      'attachment_added',
      'attachment_removed',
    ]);
    expect(history[0]).toMatchObject({ newValue: 'A clearer title', actorId: owner.id });
    // Nothing the flow reports read.
    expect(history.some((e) => e.field === 'status' || e.field === 'assignee')).toBe(false);
  });

  it('records and announces nothing when nothing changed', async () => {
    const { owner, issue } = await staffIssue();
    await makeUser({ role: 'admin' });
    const agent = await signIn(owner);
    await agent.patch(`/api/issues/${issue.id}`).send({ issue: issue.issue }).expect(200);
    expect(await events(issue.id)).toHaveLength(0);
    expect(await prisma.notification.count()).toBe(0);
  });

  it('refuses developers and administrators on someone else’s issue, text and files alike', async () => {
    const { issue } = await staffIssue();
    for (const role of ['dev', 'admin'] as const) {
      const staff = await signIn(await makeUser({ role }));
      await staff.patch(`/api/issues/${issue.id}`).send({ issue: 'Rewritten' }).expect(403);
      await staff.patch(`/api/issues/${issue.id}`).attach('attachments', LOG, 'x.log').expect(403);
      const read = await staff.get(`/api/issues/${issue.id}`).expect(200);
      expect(read.body.canEdit).toBe(false);
      // Triage is still theirs.
      await staff.patch(`/api/issues/${issue.id}/triage`).send({ priority: 'high' }).expect(200);
    }
    const after = await prisma.issueReport.findUniqueOrThrow({
      where: { id: issue.id },
      include: { attachments: true },
    });
    expect(after.issue).toBe(issue.issue);
    expect(after.attachments).toHaveLength(0);
  });

  it('lets nobody on staff rewrite a module-filed issue', async () => {
    const { issue } = await moduleIssue();
    const admin = await signIn(await makeUser({ role: 'admin' }));
    await admin.patch(`/api/issues/${issue.id}`).send({ description: 'Rewritten by staff' }).expect(403);
  });

  it('refuses the owner once resolved, and hides the issue from a stranger', async () => {
    const { owner, issue } = await staffIssue();
    const stranger = await signIn(await makeUser({ role: 'user' }));
    await stranger.patch(`/api/issues/${issue.id}`).send({ issue: 'Not mine' }).expect(404);

    await prisma.issueReport.update({ where: { id: issue.id }, data: { status: 'resolved' } });
    const agent = await signIn(owner);
    await agent.patch(`/api/issues/${issue.id}`).send({ issue: 'Too late' }).expect(422);
  });
});

describe('FR-2.8 / FR-2.6 - close reasons', () => {
  it('skips, per issue, a bulk close that gives no reason for an unresolved issue', async () => {
    const { shop, owner, issue } = await staffIssue();
    const resolved = await makeIssue({
      application: shop,
      creator: owner,
      status: 'resolved',
      resolvedAt: new Date(),
    });
    const dev = await signIn(await makeUser({ role: 'dev' }));

    const res = await dev
      .post('/api/issues/bulk')
      .send({ issueIds: [issue.id, resolved.id], status: 'closed' })
      .expect(200);
    expect(res.body.applied.map((r: { id: string }) => r.id)).toEqual([resolved.id]);
    expect(res.body.skipped).toEqual([
      { id: issue.id, issueNumber: issue.issueNumber, reason: 'Say why the issue is being closed.' },
    ]);
    expect((await prisma.issueReport.findUniqueOrThrow({ where: { id: issue.id } })).status).toBe('open');
  });

  it('refuses "duplicate" as an ordinary close, singly and in bulk', async () => {
    const { issue } = await staffIssue();
    const dev = await signIn(await makeUser({ role: 'dev' }));

    const single = await dev
      .patch(`/api/issues/${issue.id}/status`)
      .send({ status: 'closed', closeReason: 'duplicate' })
      .expect(422);
    expect(single.body.error.message).toMatch(/Close as duplicate/);

    const bulk = await dev
      .post('/api/issues/bulk')
      .send({ issueIds: [issue.id], status: 'closed', closeReason: 'duplicate', priority: 'high' })
      .expect(200);
    expect(bulk.body.applied).toEqual([]);
    expect(bulk.body.skipped[0].reason).toMatch(/Close as duplicate/);

    const after = await prisma.issueReport.findUniqueOrThrow({ where: { id: issue.id } });
    expect(after).toMatchObject({ status: 'open', priority: 'not_set', closeReason: null });
  });
});

describe('FR-3.1 / FR-3.6 - comments on a module-filed issue', () => {
  async function watching() {
    const base = await moduleIssue();
    const staffReporter = await makeUser({ role: 'user' });
    await attachToApplication(staffReporter, base.shop);
    return { ...base, staffReporter, agent: await signIn(staffReporter) };
  }

  it('shows an author their own comment, and it stays internal', async () => {
    const { issue, agent } = await watching();
    const other = await makeUser({ role: 'user' });
    await attachToApplication(other, await prisma.application.findFirstOrThrow());

    const posted = await agent
      .post(`/api/issues/${issue.id}/comments`)
      .attach('attachments', LOG, 'mine.log')
      .field('comment', 'I saw this too')
      .expect(201);
    expect(posted.body.visibleToReporter).toBe(false);

    const thread = await agent.get(`/api/issues/${issue.id}/comments`).expect(200);
    expect(thread.body.data.map((c: { comment: string }) => c.comment)).toEqual(['I saw this too']);
    await agent.get(`/api/attachments/comments/${posted.body.attachments[0].id}`).expect(200);
    const read = await agent.get(`/api/issues/${issue.id}`).expect(200);
    expect(read.body._count.comments).toBe(1);

    // Nobody else without the full thread sees it.
    const theirs = await signIn(other);
    const hidden = await theirs.get(`/api/issues/${issue.id}/comments`).expect(200);
    expect(hidden.body.data).toEqual([]);
    await theirs.get(`/api/attachments/comments/${posted.body.attachments[0].id}`).expect(404);
    expect((await theirs.get(`/api/issues/${issue.id}`).expect(200)).body._count.comments).toBe(0);
    expect(await prisma.webhookDelivery.count()).toBe(0);
  });

  it('refuses a reporter-role account that tries to reach the external reporter', async () => {
    const { issue, agent, staffReporter } = await watching();
    await agent
      .post(`/api/issues/${issue.id}/comments`)
      .send({ comment: 'Hello customer', visibleToReporter: true })
      .expect(403);

    const mine = await agent
      .post(`/api/issues/${issue.id}/comments`)
      .send({ comment: 'Internal for now' })
      .expect(201);
    await agent
      .patch(`/api/comments/${mine.body.id}`)
      .send({ comment: 'Internal for now', visibleToReporter: true })
      .expect(403);

    // A comment the reporter already reads cannot have its words changed by them.
    const old = await prisma.issueComment.create({
      data: {
        issueReportId: issue.id,
        createdById: staffReporter.id,
        comment: 'Sent long ago',
        visibleToReporter: true,
      },
    });
    await agent.patch(`/api/comments/${old.id}`).send({ comment: 'Changed words' }).expect(403);
    await agent
      .patch(`/api/comments/${old.id}`)
      .send({ comment: 'Sent long ago', visibleToReporter: false })
      .expect(200);

    expect(await prisma.webhookDelivery.count()).toBe(0);
    expect(await prisma.issueComment.count({ where: { visibleToReporter: true } })).toBe(0);
  });

  it('FR-12.10 - queues one webhook when an internal note is made readable by editing', async () => {
    const { issue } = await moduleIssue();
    const dev = await signIn(await makeUser({ role: 'dev' }));
    const note = await dev
      .post(`/api/issues/${issue.id}/comments`)
      .send({ comment: 'Checking the logs' })
      .expect(201);
    await dev.patch(`/api/comments/${note.body.id}`).send({ comment: 'Still checking' }).expect(200);
    expect(await prisma.webhookDelivery.count()).toBe(0);

    await dev
      .patch(`/api/comments/${note.body.id}`)
      .send({ comment: 'We found the cause', visibleToReporter: true })
      .expect(200);
    await dev
      .patch(`/api/comments/${note.body.id}`)
      .send({ comment: 'We found the cause.', visibleToReporter: true })
      .expect(200);

    const sent = await prisma.webhookDelivery.findMany();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ event: 'comment.visible' });
    expect(sent[0]!.payload).toMatchObject({ comment: { excerpt: 'We found the cause' } });
  });
});

describe('FR-12.6 - the app context reaches staff only', () => {
  it('is on the detail for a developer and absent for a reporter-role account', async () => {
    const { shop, issue } = await moduleIssue();
    const context = { appVersion: '4.2.0', platform: 'android', deviceModel: 'Tecno' };
    await prisma.issueReport.update({ where: { id: issue.id }, data: { clientContext: context } });
    const watcher = await makeUser({ role: 'user' });
    await attachToApplication(watcher, shop);

    const dev = await signIn(await makeUser({ role: 'dev' }));
    expect((await dev.get(`/api/issues/${issue.id}`).expect(200)).body.clientContext).toEqual(context);
    const plain = await signIn(watcher);
    expect((await plain.get(`/api/issues/${issue.id}`).expect(200)).body).not.toHaveProperty(
      'clientContext',
    );
  });
});

describe('GAP-4 - deleted comments and linked issues', () => {
  it('leaves them out of counts and links, except for those who may see deleted issues', async () => {
    const { shop, owner, issue: original } = await staffIssue();
    const duplicate = await makeIssue({ application: shop, creator: owner, status: 'closed' });
    const gone = await makeIssue({ application: shop, creator: owner, status: 'closed' });
    await prisma.issueReport.update({ where: { id: duplicate.id }, data: { duplicateOfId: original.id } });
    await prisma.issueReport.update({
      where: { id: gone.id },
      data: { duplicateOfId: original.id, deletedAt: new Date() },
    });
    await prisma.issueComment.createMany({
      data: [
        { issueReportId: original.id, createdById: owner.id, comment: 'Still here' },
        { issueReportId: original.id, createdById: owner.id, comment: 'Removed', deletedAt: new Date() },
      ],
    });

    const dev = await signIn(await makeUser({ role: 'dev' }));
    const read = (await dev.get(`/api/issues/${original.id}`).expect(200)).body;
    expect(read._count.comments).toBe(1);
    expect(read.duplicates.map((d: { id: string }) => d.id)).toEqual([duplicate.id]);
    const list = (await dev.get('/api/issues?perPage=50').expect(200)).body.data;
    expect(list.find((i: { id: string }) => i.id === original.id)._count.comments).toBe(1);

    const admin = await signIn(await makeUser({ role: 'admin' }));
    const full = (await admin.get(`/api/issues/${original.id}`).expect(200)).body;
    expect(full.duplicates).toHaveLength(2);
    expect(full.duplicates.find((d: { id: string }) => d.id === gone.id).isDeleted).toBe(true);

    // A deleted original is not linked from its duplicate either.
    await prisma.issueReport.update({ where: { id: original.id }, data: { deletedAt: new Date() } });
    expect((await dev.get(`/api/issues/${duplicate.id}`).expect(200)).body.original).toBeNull();
    const asOwner = await signIn(owner);
    expect((await asOwner.get(`/api/issues/${duplicate.id}`).expect(200)).body.original).toBeNull();
    expect((await admin.get(`/api/issues/${duplicate.id}`).expect(200)).body.original).toMatchObject({
      id: original.id,
      isDeleted: true,
    });
  });
});
