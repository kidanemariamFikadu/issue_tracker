import { describe, expect, it } from 'vitest';
import { prisma } from '../../prisma.js';
import { notify } from '../../domain/notifications.js';
import { queueWebhook } from '../../domain/webhooks.js';
import {
  attachToApplication,
  ensureCounter,
  makeApplication,
  makeCategory,
  makeExternalReporter,
  makeIntegration,
  makeIssue,
  makeUser,
  signIn,
} from '../../test/factories.js';

/**
 * FR-2.1 / FR-12.10 - a module-filed issue stays with its app, and its webhooks
 * go to no other app. FR-2.6 / FR-5.1 / Q2 - nobody hears about, or follows, an
 * issue they cannot see, and old notices about such issues are not listed.
 */

async function moduleIssue() {
  await ensureCounter(1);
  const shop = await makeApplication('Shop');
  const farm = await makeApplication('Farm');
  await makeIntegration(shop, { webhookUrl: 'https://hooks.example.com/shop' });
  await makeIntegration(farm, { webhookUrl: 'https://hooks.example.com/farm' });
  const reporter = await makeExternalReporter(shop);
  const issue = await makeIssue({ application: shop, externalReporterId: reporter.id });
  return { shop, farm, reporter, issue };
}

describe('FR-2.1 - a module-filed issue cannot change application', () => {
  it('refuses triage and edit that move it, with 422, and leaves it where it was', async () => {
    const { farm, issue, shop } = await moduleIssue();
    const dev = await signIn(await makeUser({ role: 'dev' }));

    const triage = await dev.patch(`/api/issues/${issue.id}/triage`).send({ applicationId: farm.id }).expect(422);
    expect(triage.body.error.message).toMatch(/stays with that application/);
    // FR-1.5 - and the edit route is only for whoever filed the issue.
    await dev.patch(`/api/issues/${issue.id}`).send({ applicationId: farm.id }).expect(403);

    const after = await prisma.issueReport.findUniqueOrThrow({ where: { id: issue.id } });
    expect(after.applicationId).toBe(shop.id);
    expect(await prisma.issueEvent.count({ where: { issueReportId: issue.id, field: 'application' } })).toBe(0);
  });

  it('accepts the unchanged application and category the triage panel resends, even if deactivated', async () => {
    const { issue, shop } = await moduleIssue();
    const category = await makeCategory('Payments');
    await prisma.issueReport.update({ where: { id: issue.id }, data: { categoryId: category.id } });
    await prisma.application.update({ where: { id: shop.id }, data: { active: false } });
    await prisma.category.update({ where: { id: category.id }, data: { active: false } });
    const dev = await signIn(await makeUser({ role: 'dev' }));

    const res = await dev
      .patch(`/api/issues/${issue.id}/triage`)
      .send({ priority: 'high', categoryId: category.id, applicationId: shop.id })
      .expect(200);
    expect(res.body.priority).toBe('high');
    const after = await prisma.issueReport.findUniqueOrThrow({ where: { id: issue.id } });
    expect(after.applicationId).toBe(shop.id);
    expect(after.categoryId).toBe(category.id);
    // Only the priority changed, so only the priority is in the history.
    const fields = (await prisma.issueEvent.findMany({ where: { issueReportId: issue.id } })).map((e) => e.field);
    expect(fields).toEqual(['priority']);
  });

  it('still refuses a change to a deactivated category', async () => {
    const { issue } = await moduleIssue();
    const retired = await makeCategory('Retired');
    await prisma.category.update({ where: { id: retired.id }, data: { active: false } });
    const dev = await signIn(await makeUser({ role: 'dev' }));
    await dev.patch(`/api/issues/${issue.id}/triage`).send({ categoryId: retired.id }).expect(422);
  });

  it('still lets staff move a staff-filed issue', async () => {
    const shop = await makeApplication('Shop');
    const farm = await makeApplication('Farm');
    await ensureCounter(1);
    const creator = await makeUser({ role: 'dev' });
    const issue = await makeIssue({ application: shop, creator });
    const dev = await signIn(await makeUser({ role: 'dev' }));
    await dev.patch(`/api/issues/${issue.id}/triage`).send({ applicationId: farm.id }).expect(200);
    expect((await prisma.issueReport.findUniqueOrThrow({ where: { id: issue.id } })).applicationId).toBe(farm.id);
  });
});

describe('FR-12.10 - a webhook only ever goes to the reporter\'s own app', () => {
  it('queues nothing for an issue that sits in another application', async () => {
    const { farm, issue, shop } = await moduleIssue();
    expect(await queueWebhook({ issueId: issue.id, event: 'issue.resolved' })).toBe(true);
    expect(await prisma.webhookDelivery.count({ where: { applicationId: shop.id } })).toBe(1);

    // However it got there, a module issue now filed under another app tells nobody.
    await prisma.issueReport.update({ where: { id: issue.id }, data: { applicationId: farm.id } });
    expect(await queueWebhook({ issueId: issue.id, event: 'issue.resolved' })).toBe(false);
    expect(await prisma.webhookDelivery.count({ where: { applicationId: farm.id } })).toBe(0);
  });
});

describe('FR-5.1 / Q2 - notifications follow visibility', () => {
  async function staffIssue() {
    await ensureCounter(1);
    const shop = await makeApplication('Shop');
    const creator = await makeUser({ role: 'dev' });
    const follower = await makeUser({ role: 'user' });
    await attachToApplication(follower, shop);
    const issue = await makeIssue({ application: shop, creator });
    await prisma.issueFollower.create({ data: { issueReportId: issue.id, userId: follower.id } });
    return { shop, creator, follower, issue };
  }

  it('does not notify a follower who can no longer see the issue', async () => {
    const { follower, issue, shop } = await staffIssue();
    expect(await notify('issue.updated', { issueId: issue.id, actorId: null, actorName: 'x' })).toBe(2);

    await prisma.applicationUser.delete({
      where: { applicationId_userId: { applicationId: shop.id, userId: follower.id } },
    });
    const before = await prisma.notification.count({ where: { notifiableId: follower.id } });
    await notify('issue.updated', { issueId: issue.id, actorId: null, actorName: 'x' });
    expect(await prisma.notification.count({ where: { notifiableId: follower.id } })).toBe(before);
  });

  it('hides stored notices about issues the viewer can no longer see, keeping counts consistent', async () => {
    const { follower, issue, shop, creator } = await staffIssue();
    const own = await makeIssue({ application: shop, creator: follower });
    // Seven about the shared issue, three about their own.
    for (let i = 0; i < 7; i++) await notify('issue.updated', { issueId: issue.id, actorId: creator.id, actorName: 'x' });
    for (let i = 0; i < 3; i++) await notify('comment.added', { issueId: own.id, actorId: creator.id, actorName: 'x' });
    const agent = await signIn(follower);

    let list = await agent.get('/api/notifications?perPage=5').expect(200);
    expect(list.body.meta.total).toBe(10);
    expect(list.body.unreadCount).toBe(10);

    await prisma.applicationUser.delete({
      where: { applicationId_userId: { applicationId: shop.id, userId: follower.id } },
    });

    list = await agent.get('/api/notifications?perPage=5').expect(200);
    expect(list.body.meta.total).toBe(3);
    expect(list.body.meta.lastPage).toBe(1);
    expect(list.body.unreadCount).toBe(3);
    expect(list.body.data).toHaveLength(3);
    expect(list.body.data.every((n: { data: { issueId: string } }) => n.data.issueId === own.id)).toBe(true);
    expect(list.body.data[0]).toMatchObject({ type: 'comment.added', readAt: null });

    const unread = await agent.get('/api/notifications?unread=true&perPage=5').expect(200);
    expect(unread.body.meta.total).toBe(3);

    const summary = await agent.get('/api/notifications/summary').expect(200);
    expect(summary.body.unreadCount).toBe(3);
    expect(summary.body.recent).toHaveLength(3);

    // A deleted issue disappears too, even for its own reporter.
    await prisma.issueReport.update({ where: { id: own.id }, data: { deletedAt: new Date() } });
    const none = await agent.get('/api/notifications/summary').expect(200);
    expect(none.body).toEqual({ unreadCount: 0, recent: [] });
  });
});

describe('FR-2.6 - a duplicate\'s reporter follows the original only if they can see it', () => {
  it('adds the follow for a visible original and not for a hidden one', async () => {
    await ensureCounter(1);
    const shop = await makeApplication('Shop');
    const farm = await makeApplication('Farm');
    const reporter = await makeUser({ role: 'user' });
    await attachToApplication(reporter, shop);
    const dev = await makeUser({ role: 'dev' });
    const devAgent = await signIn(dev);

    const visible = await makeIssue({ application: shop, creator: dev });
    const hidden = await makeIssue({ application: farm, creator: dev });
    const dupA = await makeIssue({ application: shop, creator: reporter });
    const dupB = await makeIssue({ application: shop, creator: reporter });

    await devAgent.post(`/api/issues/${dupA.id}/duplicate`).send({ originalIssueNumber: visible.issueNumber }).expect(200);
    await devAgent.post(`/api/issues/${dupB.id}/duplicate`).send({ originalIssueNumber: hidden.issueNumber }).expect(200);

    const follows = await prisma.issueFollower.findMany({ where: { userId: reporter.id } });
    expect(follows.map((f) => f.issueReportId)).toEqual([visible.id]);
    // And the hidden original never reaches their bell.
    await notify('issue.updated', { issueId: hidden.id, actorId: dev.id, actorName: dev.name });
    const theirs = await prisma.notification.findMany({ where: { notifiableId: reporter.id } });
    expect(theirs.some((n) => (n.data as { issueId?: string }).issueId === hidden.id)).toBe(false);
  });
});
