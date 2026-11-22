import { describe, expect, it } from 'vitest';
import { prisma } from '../../prisma.js';
import {
  attachToApplication,
  ensureCounter,
  makeApplication,
  makeIssue,
  makeUser,
  signIn,
  type Agent,
} from '../../test/factories.js';

/**
 * GAP-7 - the rules that only a database can prove: reporter visibility (Q2),
 * the atomic issue counter (FR-1.3), and the server-side permission checks
 * reached over HTTP (GAP-2).
 */

describe('Q2 - what a reporter can see', () => {
  /**
   * A reporter sees their own issues plus issues on applications they are
   * attached to, and nothing else.
   */
  it('shows own issues, attached applications, and nothing more', async () => {
    const [appA, appB, appC] = await Promise.all([
      makeApplication('App A'),
      makeApplication('App B'),
      makeApplication('App C'),
    ]);

    const reporter = await makeUser({ role: 'user' });
    const other = await makeUser({ role: 'user' });
    await attachToApplication(reporter, appA);

    const own = await makeIssue({ application: appC, creator: reporter, issue: 'Mine on C' });
    const attached = await makeIssue({ application: appA, creator: other, issue: 'Theirs on A' });
    const hidden = await makeIssue({ application: appB, creator: other, issue: 'Theirs on B' });

    const agent = await signIn(reporter);
    const response = await agent.get('/api/issues?perPage=50').expect(200);
    const numbers = response.body.data.map((i: { issueNumber: string }) => i.issueNumber);

    expect(numbers).toContain(own.issueNumber);
    expect(numbers).toContain(attached.issueNumber);
    expect(numbers).not.toContain(hidden.issueNumber);
    expect(response.body.meta.total).toBe(2);
  });

  it('gives 404, not 403, for an issue outside the rule', async () => {
    const [appA, appB] = await Promise.all([makeApplication(), makeApplication()]);
    const reporter = await makeUser({ role: 'user' });
    await attachToApplication(reporter, appA);
    const other = await makeUser({ role: 'user' });
    const hidden = await makeIssue({ application: appB, creator: other });

    const agent = await signIn(reporter);
    await agent.get(`/api/issues/${hidden.id}`).expect(404);
  });

  it('lets a developer see everything', async () => {
    const app = await makeApplication();
    const reporter = await makeUser({ role: 'user' });
    await makeIssue({ application: app, creator: reporter });
    await makeIssue({ application: app, creator: reporter });

    const agent = await signIn(await makeUser({ role: 'dev' }));
    const response = await agent.get('/api/issues?perPage=50').expect(200);
    expect(response.body.meta.total).toBe(2);
  });

  it('counts the dashboard against the same rule', async () => {
    const [visible, invisible] = await Promise.all([makeApplication(), makeApplication()]);
    const reporter = await makeUser({ role: 'user' });
    await attachToApplication(reporter, visible);
    const other = await makeUser({ role: 'user' });

    await makeIssue({ application: visible, creator: other });
    await makeIssue({ application: invisible, creator: other });
    await makeIssue({ application: invisible, creator: other });

    const agent = await signIn(reporter);
    const response = await agent.get('/api/dashboard').expect(200);
    // FR-6.1 - a reporter's counts match the list they can open.
    expect(response.body.created).toBe(1);
    expect(response.body.inApp.created).toBe(0);
    expect(response.body.triage.open).toBe(1);
    expect(response.body.recent).toHaveLength(1);
  });
});

describe('FR-1.3 - the issue counter', () => {
  /** GAP-1 - the old build read the latest row id, which collided under load. */
  it('gives every concurrent create its own number', async () => {
    const app = await makeApplication();
    const reporter = await makeUser({ role: 'user' });
    await attachToApplication(reporter, app);
    await ensureCounter(1);
    const agent = await signIn(reporter);

    const responses = await Promise.all(
      Array.from({ length: 15 }, (_, i) =>
        agent
          .post('/api/issues')
          .field('applicationId', String(app.id))
          .field('issue', `Concurrent probe ${i + 1}`)
          .field('description', 'Checking the counter under load.')
          .field('stepsToReproduce', '1. Fire many creates at once.')
          .field('expectedActual', 'Expected: distinct numbers.'),
      ),
    );

    expect(responses.every((r) => r.status === 201)).toBe(true);
    const numbers = responses.map((r) => r.body.issueNumber as string);
    expect(new Set(numbers).size).toBe(15);
    expect(numbers.every((n) => /^IR-\d{5}$/.test(n))).toBe(true);
  });

  it('never reuses a number after a delete', async () => {
    const app = await makeApplication();
    const reporter = await makeUser({ role: 'user' });
    await attachToApplication(reporter, app);
    await ensureCounter(1);

    const agent = await signIn(reporter);
    const first = await agent
      .post('/api/issues')
      .field('applicationId', String(app.id))
      .field('issue', 'The first one')
      .field('description', 'It will be deleted.')
      .field('stepsToReproduce', '1. Delete it.')
      .field('expectedActual', 'Expected: the number is not reused.')
      .expect(201);

    const admin = await signIn(await makeUser({ role: 'admin' }));
    await admin.delete(`/api/issues/${first.body.id}`).expect(200);

    const second = await agent
      .post('/api/issues')
      .field('applicationId', String(app.id))
      .field('issue', 'The next one')
      .field('description', 'It should get a fresh number.')
      .field('stepsToReproduce', '1. Create it.')
      .field('expectedActual', 'Expected: a new number.')
      .expect(201);

    expect(second.body.issueNumber).not.toBe(first.body.issueNumber);
  });
});

describe('GAP-2 - permissions are enforced on the server', () => {
  async function scenario() {
    const app = await makeApplication();
    const reporter = await makeUser({ role: 'user' });
    await attachToApplication(reporter, app);
    const issue = await makeIssue({ application: app, creator: reporter });
    return { app, reporter, issue };
  }

  it('refuses a reporter every staff action', async () => {
    const { reporter, issue } = await scenario();
    const agent = await signIn(reporter);

    await agent.patch(`/api/issues/${issue.id}/triage`).send({ priority: 'high' }).expect(403);
    await agent.patch(`/api/issues/${issue.id}/assign`).send({ assignedTo: null }).expect(403);
    await agent.post('/api/issues/bulk').send({ issueIds: [issue.id], priority: 'low' }).expect(403);
    await agent.delete(`/api/issues/${issue.id}`).expect(403);
    await agent.get('/api/issues/export').expect(403);
    await agent.get('/api/reports/general').expect(403);
    await agent.get('/api/admin/users').expect(403);
    await agent.get('/api/issues?deleted=true').expect(403);
  });

  it('refuses a developer the admin-only actions', async () => {
    const { issue } = await scenario();
    const agent = await signIn(await makeUser({ role: 'dev' }));

    // A developer triages but does not assign, export, or delete.
    await agent.patch(`/api/issues/${issue.id}/triage`).send({ priority: 'high' }).expect(200);
    await agent.patch(`/api/issues/${issue.id}/assign`).send({ assignedTo: null }).expect(403);
    await agent.get('/api/issues/export').expect(403);
    await agent.delete(`/api/issues/${issue.id}`).expect(403);
    await agent.get('/api/admin/users').expect(403);
  });

  /** NFR-2 - a session alone is not enough for staff without 2FA. */
  it('holds a developer at the door until 2FA is enrolled', async () => {
    const unenrolled = await makeUser({ role: 'dev', twoFactor: false });
    const agent = await signIn(unenrolled);
    const response = await agent.get('/api/issues').expect(403);
    expect(response.body.error.message).toMatch(/two-factor/i);
  });

  it('turns away a request with no session at all', async () => {
    const { issue } = await scenario();
    const { api } = await import('../../test/factories.js');
    await api().get('/api/issues').expect(401);
    await api().get(`/api/issues/${issue.id}`).expect(401);
  });
});

describe('FR-2.5 - the lifecycle over HTTP', () => {
  async function staffAndIssue(status: 'open' | 'in_progress' | 'resolved' = 'open') {
    const app = await makeApplication();
    const reporter = await makeUser({ role: 'user' });
    await attachToApplication(reporter, app);
    const issue = await makeIssue({
      application: app,
      creator: reporter,
      status,
      resolvedAt: status === 'resolved' ? new Date() : null,
    });
    const admin = await signIn(await makeUser({ role: 'admin' }));
    return { issue, reporter, admin };
  }

  it('refuses Open straight to Resolved, even for an admin', async () => {
    const { issue, admin } = await staffAndIssue('open');
    const response = await admin
      .patch(`/api/issues/${issue.id}/status`)
      .send({ status: 'resolved' })
      .expect(422);
    expect(response.body.error.message).toMatch(/cannot move/i);
  });

  it('stamps resolvedAt and resolvedBy, and clears them on reopen', async () => {
    const { issue, admin, reporter } = await staffAndIssue('in_progress');

    const resolved = await admin
      .patch(`/api/issues/${issue.id}/status`)
      .send({ status: 'resolved' })
      .expect(200);
    expect(resolved.body.resolvedAt).not.toBeNull();
    expect(resolved.body.resolver.id).toBe(admin.user.id);

    const reopened = await (await signIn(reporter))
      .patch(`/api/issues/${issue.id}/status`)
      .send({ status: 'open' })
      .expect(200);
    expect(reopened.body.resolvedAt).toBeNull();
  });

  it('stops the reporter reopening once the 14-day window has passed', async () => {
    const app = await makeApplication();
    const reporter = await makeUser({ role: 'user' });
    await attachToApplication(reporter, app);
    const issue = await makeIssue({
      application: app,
      creator: reporter,
      status: 'resolved',
      resolvedAt: new Date(Date.now() - 20 * 86_400_000),
    });

    const agent = await signIn(reporter);
    const response = await agent
      .patch(`/api/issues/${issue.id}/status`)
      .send({ status: 'open' })
      .expect(422);
    expect(response.body.error.message).toMatch(/within 14 days/i);
  });

  it('records every change in the history', async () => {
    const { issue, admin } = await staffAndIssue('open');
    await admin.patch(`/api/issues/${issue.id}/status`).send({ status: 'in_progress' }).expect(200);
    await admin.patch(`/api/issues/${issue.id}/triage`).send({ priority: 'high' }).expect(200);

    const events = await admin.get(`/api/issues/${issue.id}/events`).expect(200);
    const fields = events.body.data.map((e: { field: string }) => e.field);
    expect(fields).toContain('status');
    expect(fields).toContain('priority');
  });
});

describe('FR-2.9 - bulk triage checks each issue on its own', () => {
  it('applies what it can and reports what it cannot', async () => {
    const app = await makeApplication();
    const reporter = await makeUser({ role: 'user' });
    await attachToApplication(reporter, app);

    const open = await makeIssue({ application: app, creator: reporter, status: 'open' });
    const alsoOpen = await makeIssue({ application: app, creator: reporter, status: 'open' });
    const closed = await makeIssue({ application: app, creator: reporter, status: 'closed' });

    const admin = await signIn(await makeUser({ role: 'admin' }));
    const response = await admin
      .post('/api/issues/bulk')
      .send({ issueIds: [open.id, alsoOpen.id, closed.id], status: 'in_progress' })
      .expect(200);

    expect(response.body.summary).toEqual({ requested: 3, applied: 2, skipped: 1 });
    expect(response.body.skipped[0].issueNumber).toBe(closed.issueNumber);
    expect(response.body.skipped[0].reason).toMatch(/cannot move/i);

    const after = await prisma.issueReport.findUniqueOrThrow({ where: { id: closed.id } });
    expect(after.status).toBe('closed');
  });
});

describe('GAP-4 / FR-8.5 - soft deletes stay out of sight', () => {
  it('removes a deleted issue from lists, search and reports', async () => {
    const app = await makeApplication();
    const reporter = await makeUser({ role: 'user' });
    await attachToApplication(reporter, app);
    const issue = await makeIssue({
      application: app,
      creator: reporter,
      issue: 'Distinctive haystack title',
    });

    const admin = await signIn(await makeUser({ role: 'admin' }));
    const before = await admin.get('/api/issues?perPage=50').expect(200);
    expect(before.body.meta.total).toBe(1);

    await admin.delete(`/api/issues/${issue.id}`).expect(200);

    expect((await admin.get('/api/issues?perPage=50')).body.meta.total).toBe(0);
    expect((await admin.get('/api/issues?search=haystack')).body.meta.total).toBe(0);
    expect((await admin.get('/api/reports/general?granularity=month')).body.totals.created).toBe(0);

    // The admin can still find it in the deleted view, and put it back.
    const deleted = await admin.get('/api/issues?deleted=true&perPage=50').expect(200);
    expect(deleted.body.meta.total).toBe(1);

    await admin.post(`/api/issues/${issue.id}/restore`).expect(200);
    expect((await admin.get('/api/issues?perPage=50')).body.meta.total).toBe(1);
  });
});

describe('FR-4.5 / GAP-11 - the CSV export', () => {
  it('neutralises a formula in a title or description', async () => {
    const app = await makeApplication();
    const reporter = await makeUser({ role: 'user' });
    await makeIssue({
      application: app,
      creator: reporter,
      issue: '=HYPERLINK("http://evil.test","click")',
      description: '@SUM(A1:A9)',
    });

    const admin = await signIn(await makeUser({ role: 'admin' }));
    const response = await admin.get('/api/issues/export').expect(200);

    expect(response.headers['content-type']).toMatch(/text\/csv/);
    expect(response.text).toContain('"\'=HYPERLINK');
    expect(response.text).toContain('"\'@SUM');
    // No cell may start with an executable character.
    const rows = response.text.split(/\r?\n/).slice(1).filter(Boolean);
    expect(rows.filter((r) => /(^|,)"[=+@\t\r]/.test(r))).toHaveLength(0);
  });
});

/** Chapter 2 - deactivating a user returns their open work to the queue. */
describe('the inactive-user rule', () => {
  it('unassigns their open issues and locks them out', async () => {
    const app = await makeApplication();
    const dev = await makeUser({ role: 'dev' });
    const reporter = await makeUser({ role: 'user' });
    const issue = await makeIssue({
      application: app,
      creator: reporter,
      status: 'in_progress',
      assignee: dev,
    });

    const admin = await signIn(await makeUser({ role: 'admin' }));
    await admin.patch(`/api/admin/users/${dev.id}`).send({ status: 'inactive' }).expect(200);

    const after = await prisma.issueReport.findUniqueOrThrow({ where: { id: issue.id } });
    expect(after.assignedTo).toBeNull();

    // Their existing session stops working on the next request.
    const theirAgent = await signIn(dev);
    await theirAgent.get('/api/issues').expect(403);

    // And they no longer appear as a possible assignee.
    const assignees = await admin.get('/api/admin/assignees').expect(200);
    expect(assignees.body.data.map((u: { id: string }) => u.id)).not.toContain(dev.id);
  });
});
