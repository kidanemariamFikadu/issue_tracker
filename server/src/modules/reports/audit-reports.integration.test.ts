import { describe, expect, it } from 'vitest';
import { prisma } from '../../prisma.js';
import {
  ensureCounter,
  makeApplication,
  makeIssue,
  makeUser,
  signIn,
} from '../../test/factories.js';

/** G3, FR-7.1, FR-7.2, FR-7.3, FR-7.8 and the list behind the dashboard counts (FR-6.1). */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ago = (ms: number) => new Date(Date.now() - ms);
const day = (d: Date) => d.toISOString().slice(0, 10);

async function world() {
  const a = await signIn(await makeUser({ role: 'admin' }));
  const dev = await makeUser({ role: 'dev' });
  const reporter = await makeUser({ role: 'user' });
  const shop = await makeApplication('Shop');
  const farm = await makeApplication('Farm');
  await ensureCounter(1);
  return { a, dev, reporter, shop, farm };
}

const event = (issueReportId: string, field: string, oldValue: string | null, newValue: string | null, createdAt: Date) =>
  prisma.issueEvent.create({ data: { issueReportId, field, oldValue, newValue, createdAt } });

describe('triaged within one working day (G3, FR-7.3)', () => {
  it('is measured over the new issues of the period, from the change history', async () => {
    const { a, dev, reporter, shop, farm } = await world();
    const old = ago(10 * DAY);

    // Triaged today through the API: in time.
    const viaApi = await makeIssue({ application: shop, creator: reporter });
    await a.patch(`/api/issues/${viaApi.id}/triage`).send({ priority: 'high' }).expect(200);
    await a.patch(`/api/issues/${viaApi.id}/assign`).send({ assignedTo: dev.id }).expect(200);
    // Filed already triaged, since closed: in time.
    await makeIssue({ application: shop, creator: reporter, priority: 'low', assignee: dev, status: 'closed', createdAt: old });
    // Triaged days later: late, though nothing is wrong with it now.
    const slow = await makeIssue({ application: shop, creator: reporter, priority: 'low', assignee: dev, status: 'resolved', createdAt: old });
    await event(slow.id, 'priority', 'not_set', 'low', ago(DAY));
    await event(slow.id, 'assignee', null, dev.id, ago(DAY));
    // Never triaged and closed: late.
    await makeIssue({ application: farm, creator: reporter, status: 'closed', createdAt: old });
    // Just filed: pending.
    await makeIssue({ application: shop, creator: reporter });
    // Deleted, and filed before the period: neither counts.
    const gone = await makeIssue({ application: shop, creator: reporter, createdAt: old });
    await prisma.issueReport.update({ where: { id: gone.id }, data: { deletedAt: new Date() } });
    await makeIssue({ application: shop, creator: reporter, createdAt: ago(100 * DAY) });

    const res = await a.get('/api/reports/triage?period=month').expect(200);
    expect(res.body.summary).toMatchObject({
      newIssues: 5,
      triagedWithin: 2,
      triagedLate: 2,
      triagedPending: 1,
      triagedWithinOneDayPct: 50,
    });
    // The queue is live: the 100-day-old issue is on it whatever the period.
    expect(res.body.data).toHaveLength(1);

    const shopOnly = await a.get(`/api/reports/triage?period=month&applicationId=${shop.id}`).expect(200);
    expect(shopOnly.body.summary).toMatchObject({ triagedWithin: 2, triagedLate: 1, triagedWithinOneDayPct: 67 });
  });

  it('has no share when there are no new issues', async () => {
    const { a } = await world();
    const res = await a.get('/api/reports/triage').expect(200);
    expect(res.body.summary.triagedWithinOneDayPct).toBeNull();
    await a.get('/api/reports/triage?from=2026-11-01').expect(422);
  });
});

describe('general report', () => {
  it('gives the true median over the range, and every period of it', async () => {
    const { a, reporter, shop } = await world();
    const resolved = async (resolvedAt: Date, hours: number) => {
      await makeIssue({
        application: shop,
        creator: reporter,
        status: 'resolved',
        createdAt: new Date(resolvedAt.getTime() - hours * HOUR),
        resolvedAt,
      });
    };
    await resolved(ago(50 * DAY), 1);
    await resolved(ago(50 * DAY), 2);
    await resolved(ago(HOUR), 100);

    const month = await a.get('/api/reports/general?granularity=month').expect(200);
    expect(month.body.series).toHaveLength(12);
    expect(month.body.totals.medianResolveHours).toBeCloseTo(2, 5);
    expect(month.body.totals.resolved).toBe(3);

    const year = await a.get('/api/reports/general?granularity=year').expect(200);
    expect(year.body.series).toHaveLength(12);
    const week = await a.get('/api/reports/general?granularity=week').expect(200);
    expect(week.body.series).toHaveLength(12);
    expect(week.body.totals.resolved).toBe(3);

    const short = await a
      .get(`/api/reports/general?granularity=year&from=${day(ago(60 * DAY))}&to=${day(new Date())}`)
      .expect(200);
    expect(short.body.range.granularity).toBe('day');
    expect(short.body.series).toHaveLength(61);
    expect(short.body.totals.created).toBe(3);

    const long = await a
      .get(`/api/reports/general?granularity=week&from=${day(ago(200 * DAY))}&to=${day(new Date())}`)
      .expect(200);
    expect(long.body.range.granularity).toBe('month');
    expect(long.body.totals.resolved).toBe(3);
  });
});

describe('user report (FR-7.2)', () => {
  it('has open-by-age, the overall median and everything ever assigned, all filtered', async () => {
    const { a, dev, reporter, shop, farm } = await world();
    const other = await makeUser({ role: 'dev' });
    await makeIssue({ application: shop, creator: reporter, assignee: dev, createdAt: ago(DAY) });
    await makeIssue({ application: farm, creator: reporter, assignee: dev, createdAt: ago(40 * DAY) });
    // Passed on to someone else, and since closed.
    const moved = await makeIssue({ application: shop, creator: reporter, assignee: other, status: 'closed', createdAt: ago(9 * DAY) });
    await event(moved.id, 'assignee', null, dev.id, ago(8 * DAY));
    await event(moved.id, 'assignee', dev.id, other.id, ago(7 * DAY));
    for (const hours of [1, 2, 30]) {
      const done = await makeIssue({
        application: shop,
        creator: dev,
        assignee: dev,
        status: 'resolved',
        createdAt: ago((hours + 1) * HOUR),
        resolvedAt: ago(HOUR),
      });
      await prisma.issueReport.update({ where: { id: done.id }, data: { resolvedBy: dev.id } });
    }

    const res = await a.get(`/api/reports/users/${dev.id}`).expect(200);
    expect(res.body.openAssigned).toBe(2);
    expect(res.body.openAssignedByAge).toEqual({ under_7: 1, from_7_to_30: 0, over_30: 1 });
    expect(res.body.assignedEver).toBe(6);
    expect(res.body.asResolver.total).toBe(3);
    expect(res.body.asResolver.medianResolveHours).toBeCloseTo(2, 5);
    expect(res.body.asReporter.openByAge).toEqual({ under_7: 0, from_7_to_30: 0, over_30: 0 });
    expect(res.body.asReporter.series).toHaveLength(12);

    const farmOnly = await a.get(`/api/reports/users/${dev.id}?applicationId=${farm.id}`).expect(200);
    expect(farmOnly.body.openAssigned).toBe(1);
    expect(farmOnly.body.assignedEver).toBe(1);
    expect(farmOnly.body.asResolver.medianResolveHours).toBeNull();

    // The assignee filter narrows to issues now with that person, on top of the user.
    const nowWithOther = await a.get(`/api/reports/users/${dev.id}?assigneeId=${other.id}`).expect(200);
    expect(nowWithOther.body.openAssigned).toBe(0);
    expect(nowWithOther.body.assignedEver).toBe(1);

    const asReporter = await a.get(`/api/reports/users/${reporter.id}`).expect(200);
    expect(asReporter.body.asReporter.openByAge).toEqual({ under_7: 1, from_7_to_30: 0, over_30: 1 });
  });
});

describe('the list behind the dashboard counts (FR-6.1)', () => {
  it('matches each count, period and application included', async () => {
    const { a, reporter, shop, farm } = await world();
    for (const status of ['open', 'in_progress', 'resolved', 'closed', 'closed'] as const) {
      await makeIssue({ application: shop, creator: reporter, status, createdAt: ago(2 * DAY) });
    }
    await makeIssue({ application: shop, creator: reporter, status: 'closed', createdAt: ago(20 * DAY) });
    await makeIssue({ application: farm, creator: reporter, status: 'resolved', createdAt: ago(2 * DAY) });

    const board = await a.get(`/api/dashboard?period=week&applicationId=${shop.id}`).expect(200);
    const base = `/api/issues?applicationId=${shop.id}&createdFrom=${board.body.window.since.slice(0, 10)}`;
    const total = async (query: string) => (await a.get(`${base}${query}`).expect(200)).body.meta.total;

    expect(await total('')).toBe(board.body.created);
    expect(await total('&status=open')).toBe(board.body.byStatus.open);
    expect(await total('&status=done')).toBe(board.body.byStatus.resolved + board.body.byStatus.closed);
    expect(await total('&status=done')).toBe(3);
    expect(await total(`&createdTo=${day(ago(3 * DAY))}`)).toBe(0);
    expect(await total(`&createdTo=${day(ago(2 * DAY))}`)).toBe(5);

    const csv = await a.get(`/api/issues/export?status=done&createdFrom=${day(ago(6 * DAY))}`).expect(200);
    expect(csv.text.match(/IR-\d{5}/g)).toHaveLength(4);

    await a.get('/api/issues?createdFrom=2026-02-31').expect(422);
  });
});
