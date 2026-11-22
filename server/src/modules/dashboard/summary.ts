/**
 * FR-6.1 - the dashboard's time window and the arithmetic over it. Pure, so the
 * bucketing and medians are unit-tested without a database.
 *
 * Week is the default and is FR-6.1's "last 7 days": today and the six days
 * before it. Month is the last 30 days; year is the last 12 calendar months.
 * Days and months are UTC, as in the database.
 */

export type Period = 'week' | 'month' | 'year';
export type Granularity = 'day' | 'month';

export type Bucket = { start: Date; end: Date };

export type Window = {
  period: Period;
  granularity: Granularity;
  since: Date;
  until: Date;
  /** The window of the same length immediately before this one. */
  previousSince: Date;
  buckets: Bucket[];
};

const DAY = 86_400_000;

function startOfUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

export function windowFor(period: Period, now = new Date()): Window {
  if (period === 'year') {
    const firstOfThisMonth = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
    const buckets: Bucket[] = [];
    for (let i = 11; i >= 0; i -= 1) {
      const start = new Date(firstOfThisMonth);
      start.setUTCMonth(start.getUTCMonth() - i);
      const end = new Date(start);
      end.setUTCMonth(end.getUTCMonth() + 1);
      buckets.push({ start, end });
    }
    const since = buckets[0]!.start;
    const previousSince = new Date(since);
    previousSince.setUTCMonth(previousSince.getUTCMonth() - 12);
    return { period, granularity: 'month', since, until: now, previousSince, buckets };
  }

  const days = period === 'month' ? 30 : 7;
  const today = startOfUtcDay(now).getTime();
  const buckets: Bucket[] = [];
  for (let i = days - 1; i >= 0; i -= 1) {
    const start = new Date(today - i * DAY);
    buckets.push({ start, end: new Date(start.getTime() + DAY) });
  }
  const since = buckets[0]!.start;
  return {
    period,
    granularity: 'day',
    since,
    until: now,
    previousSince: new Date(since.getTime() - days * DAY),
    buckets,
  };
}

/** How many of `dates` fall in each bucket. Dates outside every bucket are ignored. */
export function countByBucket(dates: Date[], buckets: Bucket[]): number[] {
  const counts = buckets.map(() => 0);
  for (const date of dates) {
    const t = date.getTime();
    const index = buckets.findIndex((b) => t >= b.start.getTime() && t < b.end.getTime());
    if (index >= 0) counts[index]! += 1;
  }
  return counts;
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Hours from creation to resolution for each resolved issue. */
export function hoursToResolve(rows: { createdAt: Date; resolvedAt: Date | null }[]): number[] {
  return rows
    .filter((r): r is { createdAt: Date; resolvedAt: Date } => r.resolvedAt !== null)
    .map((r) => (r.resolvedAt.getTime() - r.createdAt.getTime()) / 3_600_000)
    .filter((h) => h >= 0);
}

/** The largest `limit` groups by count, with everything else folded into one "Other" row. */
export function topWithOther<T extends { count: number }>(
  rows: T[],
  limit: number,
  other: (count: number) => T,
): T[] {
  const sorted = [...rows].sort((a, b) => b.count - a.count);
  if (sorted.length <= limit) return sorted;
  const rest = sorted.slice(limit).reduce((sum, r) => sum + r.count, 0);
  return [...sorted.slice(0, limit), other(rest)];
}
