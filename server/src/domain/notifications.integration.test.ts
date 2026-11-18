import { describe, expect, it } from 'vitest';
import { prisma } from '../prisma.js';
import {
  attachToApplication,
  makeApplication,
  makeIssue,
  makeUser,
  signIn,
} from '../test/factories.js';

/**
 * FR-5.1 - the notification table, proved against a database.
 *
 * The fan-out reads followers, earlier commenters and the admin list, so there
 * is no way to test it without one. The column that matters most is the second:
 * who is *never* notified.
 */

async function recipientsOf(issueId: string) {
  const rows = await prisma.notification.findMany({
    where: { data: { path: ['issueId'], equals: issueId } },
    include: { user: { select: { email: true } } },
  });
  return rows.map((r) => ({ email: r.user.email, type: r.type }));
}

describe('FR-1.4 - a new issue', () => {
  it('tells every admin, and not the creator', async () => {
    const app = await makeApplication();
    const [adminOne, adminTwo, reporter] = await Promise.all([
      makeUser({ role: 'admin', email: 'admin-one@example.test' }),
      makeUser({ role: 'admin', email: 'admin-two@example.test' }),
      makeUser({ role: 'user', email: 'reporter@example.test' }),
    ]);
    await attachToApplication(reporter, app);

    const agent = await signIn(reporter);
    const created = await agent
      .post('/api/issues')
      .field('applicationId', String(app.id))
      .field('issue', 'A brand new problem')
      .field('description', 'It happened just now.')
      .field('stepsToReproduce', '1. Watch it happen.')
      .field('expectedActual', 'Expected: calm. Actual: not.')
      .expect(201);

    const notified = await recipientsOf(created.body.id);
    const emails = notified.map((n) => n.email).sort();

    expect(emails).toEqual([adminOne.email, adminTwo.email].sort());
    expect(emails).not.toContain(reporter.email);
  });

  it('does not notify an inactive admin', async () => {
    const app = await makeApplication();
    await makeUser({ role: 'admin', email: 'gone@example.test', status: 'inactive' });
    const active = await makeUser({ role: 'admin', email: 'here@example.test' });
    const reporter = await makeUser({ role: 'user' });
    await attachToApplication(reporter, app);

    const agent = await signIn(reporter);
    const created = await agent
      .post('/api/issues')
      .field('applicationId', String(app.id))
      .field('issue', 'Another problem')
      .field('description', 'Describing it properly.')
      .field('stepsToReproduce', '1. Reproduce.')
      .field('expectedActual', 'Expected vs actual.')
      .expect(201);

    const emails = (await recipientsOf(created.body.id)).map((n) => n.email);
    expect(emails).toEqual([active.email]);
  });
});

describe('FR-3.2 - a comment', () => {
  /** GAP-12 - the creator was previously left out of this one. */
  it('reaches the creator, the assignee, followers and earlier commenters', async () => {
    const app = await makeApplication();
    const [creator, assignee, follower, earlier, commenter] = await Promise.all([
      makeUser({ role: 'user', email: 'creator@example.test' }),
      makeUser({ role: 'dev', email: 'assignee@example.test' }),
      makeUser({ role: 'dev', email: 'follower@example.test' }),
      makeUser({ role: 'dev', email: 'earlier@example.test' }),
      makeUser({ role: 'dev', email: 'commenter@example.test' }),
    ]);

    const issue = await makeIssue({ application: app, creator, assignee });
    await prisma.issueFollower.createMany({
      data: [
        { issueReportId: issue.id, userId: creator.id },
        { issueReportId: issue.id, userId: follower.id },
      ],
    });
    await prisma.issueComment.create({
      data: { issueReportId: issue.id, comment: 'An earlier note.', createdById: earlier.id },
    });

    const agent = await signIn(commenter);
    await agent
      .post(`/api/issues/${issue.id}/comments`)
      .send({ comment: 'Adding my thoughts to this thread.' })
      .expect(201);

    const emails = (await recipientsOf(issue.id))
      .filter((n) => n.type === 'comment.added')
      .map((n) => n.email)
      .sort();

    expect(emails).toEqual(
      [creator.email, assignee.email, follower.email, earlier.email].sort(),
    );
    // The author is never told about their own comment.
    expect(emails).not.toContain(commenter.email);
  });
});

describe('FR-2.3 - assignment', () => {
  it('tells the new assignee, the previous one, the creator and followers', async () => {
    const app = await makeApplication();
    const [creator, previous, next, admin] = await Promise.all([
      makeUser({ role: 'user', email: 'creator@example.test' }),
      makeUser({ role: 'dev', email: 'previous@example.test' }),
      makeUser({ role: 'dev', email: 'next@example.test' }),
      makeUser({ role: 'admin', email: 'admin@example.test' }),
    ]);

    const issue = await makeIssue({ application: app, creator, assignee: previous });
    await prisma.issueFollower.create({
      data: { issueReportId: issue.id, userId: creator.id },
    });

    const agent = await signIn(admin);
    await agent
      .patch(`/api/issues/${issue.id}/assign`)
      .send({ assignedTo: next.id })
      .expect(200);

    const emails = (await recipientsOf(issue.id))
      .filter((n) => n.type === 'issue.assigned')
      .map((n) => n.email)
      .sort();

    expect(emails).toEqual([creator.email, previous.email, next.email].sort());
    // Not whoever did the assigning.
    expect(emails).not.toContain(admin.email);
  });
});

describe('FR-5.1 - resolution and reopening', () => {
  it('tells the creator and followers on resolve, and the admins too on reopen', async () => {
    const app = await makeApplication();
    const [creator, admin, dev] = await Promise.all([
      makeUser({ role: 'user', email: 'creator@example.test' }),
      makeUser({ role: 'admin', email: 'admin@example.test' }),
      makeUser({ role: 'dev', email: 'dev@example.test' }),
    ]);
    await attachToApplication(creator, app);

    const issue = await makeIssue({
      application: app,
      creator,
      assignee: dev,
      status: 'in_progress',
    });
    await prisma.issueFollower.create({ data: { issueReportId: issue.id, userId: creator.id } });

    const devAgent = await signIn(dev);
    await devAgent.patch(`/api/issues/${issue.id}/status`).send({ status: 'resolved' }).expect(200);

    const resolved = (await recipientsOf(issue.id))
      .filter((n) => n.type === 'issue.resolved')
      .map((n) => n.email);
    expect(resolved).toEqual([creator.email]);
    expect(resolved).not.toContain(dev.email);

    // FR-2.5 - the reporter may reopen, and that reaches the admins.
    const creatorAgent = await signIn(creator);
    await creatorAgent
      .patch(`/api/issues/${issue.id}/status`)
      .send({ status: 'open' })
      .expect(200);

    const reopened = (await recipientsOf(issue.id))
      .filter((n) => n.type === 'issue.reopened')
      .map((n) => n.email)
      .sort();
    expect(reopened).toEqual([admin.email, dev.email].sort());
    expect(reopened).not.toContain(creator.email);
  });
});

describe('FR-5.2 - reading them', () => {
  it('counts unread and marks them read', async () => {
    const app = await makeApplication();
    const admin = await makeUser({ role: 'admin' });
    const reporter = await makeUser({ role: 'user' });
    await attachToApplication(reporter, app);

    const agent = await signIn(reporter);
    for (const title of ['First problem', 'Second problem']) {
      await agent
        .post('/api/issues')
        .field('applicationId', String(app.id))
        .field('issue', title)
        .field('description', 'A description long enough to pass.')
        .field('stepsToReproduce', '1. Steps.')
        .field('expectedActual', 'Expected vs actual.')
        .expect(201);
    }

    const adminAgent = await signIn(admin);
    const summary = await adminAgent.get('/api/notifications/summary').expect(200);
    expect(summary.body.unreadCount).toBe(2);

    await adminAgent.post('/api/notifications/read-all').expect(200);
    expect((await adminAgent.get('/api/notifications/summary')).body.unreadCount).toBe(0);

    // A reporter sees none of the admin's notifications.
    expect((await agent.get('/api/notifications/summary')).body.unreadCount).toBe(0);
  });
});
