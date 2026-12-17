import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  DAILY_STEP_MAX_DAYS,
  filterShape,
  ormFilter,
  refineRange,
  reportPeriods,
  resolveWindow,
  sqlFilter,
  windowForRange,
} from './filters.js';

const schema = z.object(filterShape).superRefine(refineRange);

describe('custom date range', () => {
  it('is inclusive of both ends and counted in UTC days', () => {
    const w = windowForRange('2026-11-01', '2026-11-07');
    expect(w.period).toBe('custom');
    expect(w.granularity).toBe('day');
    expect(w.since.toISOString()).toBe('2026-11-01T00:00:00.000Z');
    expect(w.until.toISOString()).toBe('2026-11-08T00:00:00.000Z');
    expect(w.buckets).toHaveLength(7);
    expect(w.buckets[6]!.end.toISOString()).toBe('2026-11-08T00:00:00.000Z');
  });

  it('is one bucket for a single day', () => {
    expect(windowForRange('2026-11-20', '2026-11-20').buckets).toHaveLength(1);
  });

  it('switches to calendar months beyond about three months, clamping the ends', () => {
    const w = windowForRange('2026-01-15', '2026-06-10');
    expect(w.granularity).toBe('month');
    expect(w.buckets).toHaveLength(6);
    expect(w.buckets[0]!.start.toISOString()).toBe('2026-01-15T00:00:00.000Z');
    expect(w.buckets[0]!.end.toISOString()).toBe('2026-02-01T00:00:00.000Z');
    expect(w.buckets[5]!.end.toISOString()).toBe('2026-06-11T00:00:00.000Z');
    // Contiguous, with no gap and no overlap.
    for (let i = 1; i < w.buckets.length; i += 1) {
      expect(w.buckets[i]!.start.getTime()).toBe(w.buckets[i - 1]!.end.getTime());
    }
  });

  it('uses days up to the limit and months just past it', () => {
    const start = Date.UTC(2026, 0, 1);
    const end = (n: number) => new Date(start + (n - 1) * 86_400_000).toISOString().slice(0, 10);
    expect(windowForRange('2026-01-01', end(DAILY_STEP_MAX_DAYS)).granularity).toBe('day');
    expect(windowForRange('2026-01-01', end(DAILY_STEP_MAX_DAYS + 1)).granularity).toBe('month');
  });

  it('prefers a custom range over the period, and falls back to the week', () => {
    expect(resolveWindow({ period: 'year', from: '2026-11-01', to: '2026-11-03' }).period).toBe('custom');
    expect(resolveWindow({}).period).toBe('week');
    expect(resolveWindow({ period: 'month' }).period).toBe('month');
  });
});

describe('filter validation', () => {
  it('accepts a good range and every filter', () => {
    const r = schema.safeParse({
      from: '2026-11-01',
      to: '2026-11-20',
      applicationId: '3',
      categoryId: '2',
      priority: 'high',
      source: 'embed',
      assigneeId: '8f2c5bde-3a3e-4b6e-9b83-2a2f0d2e9c11',
    });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.applicationId).toBe(3);
  });

  it('needs both ends, in order, real, and not absurdly long', () => {
    expect(schema.safeParse({ from: '2026-11-01' }).success).toBe(false);
    expect(schema.safeParse({ to: '2026-11-01' }).success).toBe(false);
    expect(schema.safeParse({ from: '2026-11-10', to: '2026-11-01' }).success).toBe(false);
    expect(schema.safeParse({ from: '2026-02-31', to: '2026-03-02' }).success).toBe(false);
    expect(schema.safeParse({ from: '11/01/2026', to: '11/05/2026' }).success).toBe(false);
    expect(schema.safeParse({ from: '2010-01-01', to: '2026-01-01' }).success).toBe(false);
  });

  it('rejects an unknown priority, source or assignee shape', () => {
    expect(schema.safeParse({ priority: 'urgent' }).success).toBe(false);
    expect(schema.safeParse({ source: 'email' }).success).toBe(false);
    expect(schema.safeParse({ assigneeId: "x'; DROP TABLE users;--" }).success).toBe(false);
  });
});

describe('filters as queries', () => {
  it('builds an ORM filter only from what was given', () => {
    expect(ormFilter({})).toEqual({});
    expect(ormFilter({ applicationId: 2, priority: 'low', source: 'staff', assigneeId: 'u', categoryId: 4 })).toEqual({
      applicationId: 2,
      categoryId: 4,
      priority: 'low',
      source: 'staff',
      assignedTo: 'u',
    });
  });

  it('puts every value in a SQL parameter, never in the statement text', () => {
    const q = sqlFilter({ applicationId: 2, priority: 'high', assigneeId: '8f2c5bde-3a3e-4b6e-9b83-2a2f0d2e9c11' });
    expect(q.values).toEqual([2, 'high', '8f2c5bde-3a3e-4b6e-9b83-2a2f0d2e9c11']);
    expect(q.sql).not.toContain('high');
    expect(sqlFilter({}).values).toEqual([]);
  });
});

describe('real dates only', () => {
  it('rejects a day the month does not have, even when it would roll over', () => {
    expect(schema.safeParse({ from: '2026-02-31', to: '2026-03-31' }).success).toBe(false);
    expect(schema.safeParse({ from: '2026-04-31', to: '2026-05-31' }).success).toBe(false);
    expect(schema.safeParse({ from: '2026-02-28', to: '2026-03-31' }).success).toBe(true);
    expect(schema.safeParse({ from: '2028-02-29', to: '2028-03-01' }).success).toBe(true); // leap year
    expect(schema.safeParse({ from: '2026-02-29', to: '2026-03-02' }).success).toBe(false);
  });
});

describe('the periods of the general and user reports (FR-7.1, FR-7.8)', () => {
  // A Friday.
  const now = new Date('2026-12-04T10:00:00Z');
  const days = (dates: Date[]) => dates.map((d) => d.toISOString().slice(0, 10));

  it.each([
    ['week', '2026-09-14', '2026-11-30'],
    ['month', '2026-01-01', '2026-12-01'],
    ['year', '2015-01-01', '2026-01-01'],
  ] as const)('shows the last twelve %ss', (granularity, first, last) => {
    const r = reportPeriods({ granularity }, now);
    const starts = days(r.periods);
    expect(starts).toHaveLength(12);
    expect(starts[0]).toBe(first);
    expect(starts[11]).toBe(last);
    expect(r.step).toBe(granularity);
    expect(r.from.toISOString().slice(0, 10)).toBe(first);
    expect(r.to).toEqual(now);
  });

  it('draws a custom range of up to about three months day by day, whatever the grouping', () => {
    const r = reportPeriods({ granularity: 'year', from: '2026-08-01', to: '2026-10-31' }, now);
    expect(r.step).toBe('day');
    expect(r.periods).toHaveLength(92);
    expect(r.to.toISOString()).toBe('2026-11-01T00:00:00.000Z');
  });

  it('draws a longer one month by month, labelled by the first of the month', () => {
    const r = reportPeriods({ granularity: 'week', from: '2026-01-15', to: '2026-05-02' }, now);
    expect(r.step).toBe('month');
    expect(days(r.periods)).toEqual(['2026-01-01', '2026-02-01', '2026-03-01', '2026-04-01', '2026-05-01']);
    expect(r.from.toISOString().slice(0, 10)).toBe('2026-01-15');
  });
});
