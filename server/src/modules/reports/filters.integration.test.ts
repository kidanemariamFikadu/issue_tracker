import { describe, expect, it } from 'vitest';
import { pastWorkingDayDeadline } from '../../domain/holidays.js';
import { prisma } from '../../prisma.js';
import {
  ensureCounter,
  makeApplication,
  makeCategory,
  makeExternalReporter,
  makeIssue,
  makeUser,
  signIn,
} from '../../test/factories.js';

/** FR-7.8 - custom date ranges and the filters every report shares. */

const DAY = 86_400_000;
const ago = (ms: number) => new Date(Date.now() - ms);
const day = (d: Date) => d.toISOString().slice(0, 10);

async function admin() {
  return signIn(await makeUser({ role: 'admin' }));
}

async function world() {
  const a = await admin();
  const dev = await makeUser({ role: 'dev' });
  const reporter = await makeUser({ role: 'user' });
  const shop = await makeApplication('Shop');
  const farm = await makeApplication('Farm');
  const bug = await makeCategory('Bug');
  await ensureCounter(1);
  return { a, dev, reporter, shop, farm, bug };
}

describe('custom date range', () => {
  it('includes the whole last day and leaves out issues outside the range', async () => {
    const { a, reporter, shop } = await world();
    await makeIssue({ application: shop, creator: reporter, createdAt: ago(3 * DAY) });
    await makeIssue({ application: shop, creator: reporter, createdAt: ago(1 * 3_600_000) }); // an hour ago
    await makeIssue({ application: shop, creator: reporter, createdAt: ago(30 * DAY) });

    const recent = await a
      .get(`/api/reports/response?from=${day(ago(5 * DAY))}&to=${day(new Date())}`)
      .expect(200);
    expect(recent.body.issues).toBe(2); // today's issue counts: the end day is inclusive
    expect(recent.body.period).toBe('custom');

    const old = await a
      .get(`/api/reports/response?from=${day(ago(40 * DAY))}&to=${day(ago(20 * DAY))}`)
      .expect(200);
    expect(old.body.issues).toBe(1);
  });

  it('draws a long backlog range month by month and a short one day by day', async () => {
    const { a } = await world();
    const long = await a
      .get(`/api/reports/backlog?from=${day(ago(150 * DAY))}&to=${day(new Date())}`)
      .expect(200);
    expect(long.body.granularity).toBe('month');
    expect(long.body.steps.length).toBeGreaterThanOrEqual(5);

    const short = await a
      .get(`/api/reports/backlog?from=${day(ago(9 * DAY))}&to=${day(new Date())}`)
      .expect(200);
    expect(short.body.granularity).toBe('day');
    expect(short.body.steps).toHaveLength(10);
  });

  it('refuses a half range, a backwards range, a fake date and a huge range', async () => {
    const { a } = await world();
    for (const path of ['response', 'reopens', 'backlog', 'general', 'triage']) {
      const base = `/api/reports/${path}`;
      if (path !== 'triage') {
        await a.get(`${base}?from=2026-11-01`).expect(422);
        await a.get(`${base}?from=2026-11-10&to=2026-11-01`).expect(422);
        await a.get(`${base}?from=2026-02-31&to=2026-03-04`).expect(422);
        await a.get(`${base}?from=2000-01-01&to=2026-01-01`).expect(422);
      }
      await a.get(`${base}?priority=urgent`).expect(422);
      await a.get(`${base}?assigneeId=1%27%3B%20DROP%20TABLE%20users%3B--`).expect(422);
    }
  });
});

describe('shared filters', () => {
  it('narrows the response report by priority, source, category and assignee', async () => {
    const { a, dev, reporter, shop, bug } = await world();
    const high = await makeIssue({ application: shop, creator: reporter, priority: 'high', assignee: dev, createdAt: ago(2 * 3_600_000) });
    await prisma.issueReport.update({ where: { id: high.id }, data: { categoryId: bug.id } });
    await makeIssue({ application: shop, creator: reporter, priority: 'low', createdAt: ago(2 * 3_600_000) });
    const ext = await makeExternalReporter(shop, { externalUserId: 'e1', name: 'Almaz' });
    await makeIssue({ application: shop, externalReporterId: ext.id, createdAt: ago(2 * 3_600_000) });

    const count = async (qs: string) => (await a.get(`/api/reports/response?period=week&${qs}`).expect(200)).body.issues;
    expect(await count('')).toBe(3);
    expect(await count('priority=high')).toBe(1);
    expect(await count('source=embed')).toBe(1);
    expect(await count('source=staff')).toBe(2);
    expect(await count(`categoryId=${bug.id}`)).toBe(1);
    expect(await count(`assigneeId=${dev.id}`)).toBe(1);
    expect(await count(`priority=high&source=embed`)).toBe(0);
  });

  it('echoes the filters it applied', async () => {
    const { a, shop } = await world();
    const res = await a.get(`/api/reports/backlog?period=week&priority=medium&applicationId=${shop.id}`).expect(200);
    expect(res.body.applicationId).toBe(shop.id);
    expect(res.body.filters).toMatchObject({ priority: 'medium', source: null });
  });

  it('filters the reopen report by who resolved the issue', async () => {
    const { a, dev, reporter, shop } = await world();
    const other = await makeUser({ role: 'dev' });
    const mk = async (resolver: string) => {
      const i = await makeIssue({ application: shop, creator: reporter, createdAt: ago(5 * DAY) });
      await prisma.issueEvent.create({
        data: { issueReportId: i.id, field: 'status', oldValue: 'open', newValue: 'resolved', actorId: resolver, createdAt: ago(2 * DAY) },
      });
    };
    await mk(dev.id);
    await mk(dev.id);
    await mk(other.id);

    const all = await a.get('/api/reports/reopens?period=week').expect(200);
    expect(all.body.totals.resolutions).toBe(3);
    const mine = await a.get(`/api/reports/reopens?period=week&resolvedById=${dev.id}`).expect(200);
    expect(mine.body.totals.resolutions).toBe(2);
  });
});

describe('the older reports take the same filters', () => {
  it('general: a custom range and a priority filter', async () => {
    const { a, reporter, shop } = await world();
    await makeIssue({ application: shop, creator: reporter, priority: 'high', createdAt: ago(3 * DAY) });
    await makeIssue({ application: shop, creator: reporter, priority: 'low', createdAt: ago(3 * DAY) });
    await makeIssue({ application: shop, creator: reporter, priority: 'high', createdAt: ago(60 * DAY) });
    const range = `from=${day(ago(10 * DAY))}&to=${day(new Date())}`;

    const all = await a.get(`/api/reports/general?granularity=month&${range}`).expect(200);
    expect(all.body.totals.created).toBe(2);
    const high = await a.get(`/api/reports/general?granularity=month&${range}&priority=high`).expect(200);
    expect(high.body.totals.created).toBe(1);
  });

  it('triage: narrows the queue by source and priority, and ignores dates', async () => {
    const { a, reporter, shop } = await world();
    const old = ago(10 * DAY);
    await makeIssue({ application: shop, creator: reporter, createdAt: old });
    const ext = await makeExternalReporter(shop, { externalUserId: 'e2', name: 'Abebe' });
    await makeIssue({ application: shop, externalReporterId: ext.id, createdAt: old });

    const everything = await a.get('/api/reports/triage').expect(200);
    expect(everything.body.data).toHaveLength(2);
    const inApp = await a.get('/api/reports/triage?source=embed').expect(200);
    expect(inApp.body.data).toHaveLength(1);
    expect(inApp.body.data[0].source).toBe('embed');
    const none = await a.get('/api/reports/triage?priority=high').expect(200);
    expect(none.body.data).toHaveLength(0);
  });

  it('triage: counts working days in SQL as domain/holidays.ts does (FR-7.3)', async () => {
    const { a, reporter, shop } = await world();
    // Three weeks of filing days, so Saturdays and Sundays are among them.
    for (let n = 1; n <= 21; n += 1) {
      await makeIssue({ application: shop, creator: reporter, createdAt: ago(n * DAY) });
    }
    const now = new Date();
    const res = await a.get('/api/reports/triage').expect(200);
    const stored = await prisma.issueReport.findMany({ select: { id: true, createdAt: true } });
    const expected = stored
      .map((i) => {
        // Whole working days passed since the day of filing (Q26): the largest
        // number of days the issue is already past.
        let days = 0;
        while (pastWorkingDayDeadline(i.createdAt, now, days + 1)) days += 1;
        return [i.id, days] as const;
      })
      .filter(([, days]) => days >= 1);
    expect(
      Object.fromEntries(res.body.data.map((r: { id: string; workingDaysOpen: number }) => [r.id, r.workingDaysOpen])),
    ).toEqual(Object.fromEntries(expected));
    expect(res.body.workingDays.excludesSundays).toBe(true);
  });

  it('user report: a custom range', async () => {
    const { a, reporter, shop } = await world();
    await makeIssue({ application: shop, creator: reporter, createdAt: ago(2 * DAY) });
    await makeIssue({ application: shop, creator: reporter, createdAt: ago(80 * DAY) });
    const res = await a
      .get(`/api/reports/users/${reporter.id}?granularity=month&from=${day(ago(10 * DAY))}&to=${day(new Date())}`)
      .expect(200);
    expect(res.status).toBe(200);
  });
});
