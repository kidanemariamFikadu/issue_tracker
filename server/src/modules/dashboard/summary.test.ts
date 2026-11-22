import { describe, expect, it } from 'vitest';
import { countByBucket, hoursToResolve, median, topWithOther, windowFor } from './summary.js';

/** FR-6.1 - the dashboard window. 2026-11-22 is a Sunday. */
const NOW = new Date('2026-11-22T15:30:00Z');

describe('windowFor', () => {
  it('makes the week FR-6.1\'s last 7 days, today included', () => {
    const w = windowFor('week', NOW);
    expect(w.granularity).toBe('day');
    expect(w.buckets).toHaveLength(7);
    expect(w.since.toISOString()).toBe('2026-11-16T00:00:00.000Z');
    expect(w.buckets.at(-1)!.start.toISOString()).toBe('2026-11-22T00:00:00.000Z');
    expect(w.previousSince.toISOString()).toBe('2026-11-09T00:00:00.000Z');
  });

  it('makes the month 30 daily buckets', () => {
    const w = windowFor('month', NOW);
    expect(w.buckets).toHaveLength(30);
    expect(w.since.toISOString()).toBe('2026-10-24T00:00:00.000Z');
  });

  it('makes the year the last 12 calendar months, this one included', () => {
    const w = windowFor('year', NOW);
    expect(w.granularity).toBe('month');
    expect(w.buckets).toHaveLength(12);
    expect(w.since.toISOString()).toBe('2025-12-01T00:00:00.000Z');
    expect(w.buckets.at(-1)!.start.toISOString()).toBe('2026-11-01T00:00:00.000Z');
    expect(w.buckets.at(-1)!.end.toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(w.previousSince.toISOString()).toBe('2024-12-01T00:00:00.000Z');
  });

  it('rolls the year across January correctly', () => {
    const w = windowFor('year', new Date('2027-01-05T00:00:00Z'));
    expect(w.since.toISOString()).toBe('2026-02-01T00:00:00.000Z');
  });
});

describe('countByBucket', () => {
  it('puts each date in its day and ignores dates outside the window', () => {
    const w = windowFor('week', NOW);
    const counts = countByBucket(
      [
        new Date('2026-11-16T00:00:00Z'),
        new Date('2026-11-16T23:59:59Z'),
        new Date('2026-11-22T10:00:00Z'),
        new Date('2026-11-15T23:59:59Z'),
      ],
      w.buckets,
    );
    expect(counts).toEqual([2, 0, 0, 0, 0, 0, 1]);
  });
});

describe('median and hoursToResolve', () => {
  it('takes the middle value, or the mean of the middle two', () => {
    expect(median([])).toBeNull();
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });

  it('measures hours and skips unresolved rows', () => {
    const created = new Date('2026-11-20T00:00:00Z');
    expect(
      hoursToResolve([
        { createdAt: created, resolvedAt: new Date('2026-11-20T06:00:00Z') },
        { createdAt: created, resolvedAt: null },
      ]),
    ).toEqual([6]);
  });
});

describe('topWithOther', () => {
  it('keeps the largest groups and folds the rest', () => {
    const rows = [
      { name: 'a', count: 1 },
      { name: 'b', count: 5 },
      { name: 'c', count: 3 },
    ];
    expect(topWithOther(rows, 2, (count) => ({ name: 'Other', count }))).toEqual([
      { name: 'b', count: 5 },
      { name: 'c', count: 3 },
      { name: 'Other', count: 1 },
    ]);
    expect(topWithOther(rows, 5, (count) => ({ name: 'Other', count }))).toHaveLength(3);
  });
});
