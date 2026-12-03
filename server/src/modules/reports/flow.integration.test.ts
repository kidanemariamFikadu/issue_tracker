import { describe, expect, it } from 'vitest';
import { prisma } from '../../prisma.js';
import {
  api,
  ensureCounter,
  makeApplication,
  makeExternalReporter,
  makeIssue,
  makeUser,
  signIn,
} from '../../test/factories.js';

/**
 * FR-7.4 .. FR-7.7 - response time, reopen rate and backlog trend. Dates are
 * relative to now so the suite does not depend on the weekday it runs on.
 */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ago = (ms: number) => new Date(Date.now() - ms);

async function admin() {
  return signIn(await makeUser({ role: 'admin' }));
}

async function event(
  issueId: string,
  field: string,
  oldValue: string | null,
  newValue: string | null,
  at: Date,
  actorId: string | null = null,
) {
  await prisma.issueEvent.create({
    data: { issueReportId: issueId, field, oldValue, newValue, createdAt: at, actorId },
  });
}

describe('who may read the flow reports', () => {
  it('refuses a developer and a reporter, and an anonymous caller', async () => {
    for (const path of ['response', 'reopens', 'backlog']) {
      for (const role of ['dev', 'user'] as const) {
        const a = await signIn(await makeUser({ role }));
        await a.get(`/api/reports/${path}`).expect(403);
      }
      await api().get(`/api/reports/${path}`).expect(401);
    }
  });

  it('rejects an unknown period', async () => {
    const a = await admin();
    await a.get('/api/reports/response?period=decade').expect(422);
  });
});

describe('GET /reports/response (FR-7.4)', () => {
  it('measures assignment and first response, counting only what the reporter can read', async () => {
    const a = await admin();
    const dev = await makeUser({ role: 'dev' });
    const reporter = await makeUser({ role: 'user' });
    const app = await makeApplication('Shop');
    await ensureCounter(1);

    // A: assigned after 2h, first staff comment after 5h.
    const created = ago(10 * HOUR);
    const issueA = await makeIssue({ application: app, creator: reporter, createdAt: created });
    await event(issueA.id, 'assignee', null, dev.id, new Date(created.getTime() + 2 * HOUR), a.user.id);
    await prisma.issueComment.create({
      data: {
        issueReportId: issueA.id,
        comment: 'Looking at it',
        createdById: dev.id,
        visibleToReporter: true,
        createdAt: new Date(created.getTime() + 5 * HOUR),
      },
    });

    // B: staff-filed, never assigned, only the reporter's own comment.
    const issueB = await makeIssue({ application: app, creator: reporter, createdAt: ago(8 * HOUR) });
    await prisma.issueComment.create({
      data: { issueReportId: issueB.id, comment: 'Any news?', createdById: reporter.id, createdAt: ago(7 * HOUR) },
    });

    // C: module-filed. An internal staff note does not count; the visible reply at +3h does.
    const ext = await makeExternalReporter(app, { externalUserId: 'u-1', name: 'Almaz' });
    const createdC = ago(6 * HOUR);
    const issueC = await makeIssue({ application: app, externalReporterId: ext.id, createdAt: createdC });
    await prisma.issueComment.create({
      data: {
        issueReportId: issueC.id,
        comment: 'internal note',
        createdById: dev.id,
        visibleToReporter: false,
        createdAt: new Date(createdC.getTime() + 1 * HOUR),
      },
    });
    await prisma.issueComment.create({
      data: {
        issueReportId: issueC.id,
        comment: 'We are on it',
        createdById: dev.id,
        visibleToReporter: true,
        createdAt: new Date(createdC.getTime() + 3 * HOUR),
      },
    });

    // D: created already assigned counts as assigned at once.
    await makeIssue({ application: app, creator: reporter, assignee: dev, createdAt: ago(4 * HOUR) });

    // E: deleted, so left out.
    const issueE = await makeIssue({ application: app, creator: reporter, createdAt: ago(3 * HOUR) });
    await prisma.issueReport.update({ where: { id: issueE.id }, data: { deletedAt: new Date() } });

    const res = await a.get('/api/reports/response?period=week').expect(200);
    expect(res.body.issues).toBe(4);
    // Assignment: A 2h, D 0h -> median 1h; B and C never assigned.
    expect(res.body.assignment).toMatchObject({ reached: 2, pending: 2, medianHours: 1 });
    // Response: A 5h, C 3h -> median 4h; B (own comment) and D have none.
    expect(res.body.response).toMatchObject({ reached: 2, pending: 2, medianHours: 4 });
    expect(res.body.byApplication).toHaveLength(1);
    expect(res.body.byPriority[0]).toMatchObject({ priority: 'not_set', issues: 4 });
  });

  it('shows the share answered within the target of each priority (FR-7.4a)', async () => {
    const a = await admin();
    const dev = await makeUser({ role: 'dev' });
    const reporter = await makeUser({ role: 'user' });
    const app = await makeApplication('Shop');
    await ensureCounter(1);
    const file = async (priority: 'high' | 'low' | 'not_set', createdAt: Date, answeredAt?: Date) => {
      const issue = await makeIssue({ application: app, creator: reporter, priority, createdAt });
      if (answeredAt) {
        await prisma.issueComment.create({
          data: { issueReportId: issue.id, comment: 'On it', createdById: dev.id, createdAt: answeredAt },
        });
      }
    };

    // Answered within a minute is always within; three weeks of silence is always late.
    const recent = ago(2 * HOUR);
    await file('high', recent, new Date(recent.getTime() + 60_000));
    await file('high', ago(21 * DAY));
    await file('not_set', ago(21 * DAY), ago(1 * HOUR));
    // Filed this instant and unanswered: pending, in no share.
    await file('low', new Date());

    const res = await a.get('/api/reports/response?period=month').expect(200);
    const of = (priority: string) =>
      res.body.byPriority.find((g: { priority: string }) => g.priority === priority);
    expect(of('high')).toMatchObject({
      target: { unit: 'working_hours', value: 4 },
      withinTarget: { within: 1, late: 1, pending: 0, pct: 50 },
    });
    expect(of('not_set')).toMatchObject({
      target: { unit: 'working_days', value: 1 },
      withinTarget: { within: 0, late: 1, pending: 0, pct: 0 },
    });
    expect(of('low').withinTarget).toEqual({ within: 0, late: 0, pending: 1, pct: null });
    expect(res.body.withinTarget).toEqual({ within: 1, late: 2, pending: 1, pct: 33 });

    // FR-7.8 - the shared filters apply to it too.
    const high = await a.get('/api/reports/response?period=month&priority=high').expect(200);
    expect(high.body.withinTarget).toMatchObject({ within: 1, late: 1, pending: 0 });
  });

  it('narrows to one application and never returns an external reporter contact', async () => {
    const a = await admin();
    const reporter = await makeUser({ role: 'user' });
    const shop = await makeApplication('Shop');
    const farm = await makeApplication('Farm');
    await ensureCounter(1);
    await makeIssue({ application: shop, creator: reporter, createdAt: ago(2 * HOUR) });
    const ext = await makeExternalReporter(farm, {
      externalUserId: 'u-2',
      name: 'Abebe',
      email: 'abebe@example.test',
    });
    await makeIssue({ application: farm, externalReporterId: ext.id, createdAt: ago(2 * HOUR) });

    const res = await a.get(`/api/reports/response?period=week&applicationId=${farm.id}`).expect(200);
    expect(res.body.issues).toBe(1);
    expect(JSON.stringify(res.body)).not.toContain('abebe@example.test');
  });
});

describe('GET /reports/reopens (FR-7.5)', () => {
  it('counts reopened resolutions, who reopened them, and repeat offenders', async () => {
    const a = await admin();
    const dev = await makeUser({ role: 'dev' });
    const reporter = await makeUser({ role: 'user' });
    const app = await makeApplication('Shop');
    await ensureCounter(1);
    const mk = (n: number) =>
      makeIssue({ application: app, creator: reporter, createdAt: ago(10 * DAY), issue: `R${n}` });

    // R1: resolved and reopened by the reporter, twice.
    const r1 = await mk(1);
    await event(r1.id, 'status', 'open', 'resolved', ago(5 * DAY), dev.id);
    await event(r1.id, 'status', 'resolved', 'open', ago(4 * DAY), reporter.id);
    await event(r1.id, 'status', 'open', 'resolved', ago(3 * DAY), dev.id);
    await event(r1.id, 'status', 'resolved', 'open', ago(2 * DAY), reporter.id);
    // R2: resolved and left alone.
    const r2 = await mk(2);
    await event(r2.id, 'status', 'open', 'resolved', ago(4 * DAY), dev.id);
    // R3: resolved, then reopened by an admin.
    const r3 = await mk(3);
    await event(r3.id, 'status', 'open', 'resolved', ago(4 * DAY), dev.id);
    await event(r3.id, 'status', 'resolved', 'open', ago(3 * DAY), a.user.id);
    // R4: resolved, then closed automatically (no actor): not a reopen.
    const r4 = await mk(4);
    await event(r4.id, 'status', 'open', 'resolved', ago(5 * DAY), dev.id);
    await event(r4.id, 'status', 'resolved', 'closed', ago(1 * DAY), null);

    const res = await a.get('/api/reports/reopens?period=week').expect(200);
    expect(res.body.totals).toEqual({
      resolutions: 5,
      reopened: 3,
      ratePct: 60,
      byReporter: 2,
      byStaff: 1,
    });
    expect(res.body.byApplication).toEqual([{ name: 'Shop', resolutions: 5, reopened: 3, ratePct: 60 }]);
    expect(res.body.byCategory[0].name).toBe('No category');
    expect(res.body.byResolver).toHaveLength(1);
    expect(res.body.repeated).toHaveLength(1);
    expect(res.body.repeated[0]).toMatchObject({ title: 'R1', reopens: 2 });
  });

  it('leaves out deleted issues and resolutions outside the period', async () => {
    const a = await admin();
    const dev = await makeUser({ role: 'dev' });
    const reporter = await makeUser({ role: 'user' });
    const app = await makeApplication('Shop');
    await ensureCounter(1);
    const old = await makeIssue({ application: app, creator: reporter, createdAt: ago(60 * DAY) });
    await event(old.id, 'status', 'open', 'resolved', ago(40 * DAY), dev.id);
    const gone = await makeIssue({ application: app, creator: reporter, createdAt: ago(3 * DAY) });
    await event(gone.id, 'status', 'open', 'resolved', ago(2 * DAY), dev.id);
    await prisma.issueReport.update({ where: { id: gone.id }, data: { deletedAt: new Date() } });

    const res = await a.get('/api/reports/reopens?period=week').expect(200);
    expect(res.body.totals.resolutions).toBe(0);
    expect(res.body.totals.ratePct).toBeNull();
  });
});

describe('GET /reports/backlog (FR-7.6)', () => {
  it('rebuilds the open backlog from history and reconciles the steps', async () => {
    const a = await admin();
    const dev = await makeUser({ role: 'dev' });
    const reporter = await makeUser({ role: 'user' });
    const app = await makeApplication('Shop');
    await ensureCounter(1);

    // Open before the week and still open (no history: counted by current status).
    await makeIssue({ application: app, creator: reporter, createdAt: ago(10 * DAY) });
    // Created three days ago, resolved yesterday.
    const b2 = await makeIssue({ application: app, creator: reporter, status: 'resolved', createdAt: ago(3 * DAY) });
    await event(b2.id, 'status', null, 'open', ago(3 * DAY), reporter.id);
    await event(b2.id, 'status', 'open', 'resolved', ago(1 * DAY), dev.id);
    // Created an hour ago.
    const b3 = await makeIssue({ application: app, creator: reporter, createdAt: ago(1 * HOUR) });
    await event(b3.id, 'status', null, 'open', ago(1 * HOUR), reporter.id);
    // Deleted: never counted.
    const b4 = await makeIssue({ application: app, creator: reporter, createdAt: ago(2 * DAY) });
    await prisma.issueReport.update({ where: { id: b4.id }, data: { deletedAt: new Date() } });

    const res = await a.get('/api/reports/backlog?period=week').expect(200);
    expect(res.body.granularity).toBe('day');
    expect(res.body.steps).toHaveLength(7);
    expect(res.body.summary).toMatchObject({
      startBacklog: 1,
      endBacklog: 2,
      created: 2,
      left: 1,
      returned: 0,
    });
    for (const s of res.body.steps) expect(s.net).toBe(s.created + s.returned - s.left);
  });

  it('uses monthly steps for a year', async () => {
    const a = await admin();
    const res = await a.get('/api/reports/backlog?period=year').expect(200);
    expect(res.body.granularity).toBe('month');
    expect(res.body.steps).toHaveLength(12);
  });
});
