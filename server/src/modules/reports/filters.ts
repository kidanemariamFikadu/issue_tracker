import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { windowFor, type Bucket, type Granularity, type Window } from '../dashboard/summary.js';

/**
 * FR-7.8 - the filters every report shares: a period or a custom date range,
 * and narrowing by application, category, priority, source and assignee.
 *
 * Kept in one place so a report cannot quietly support a filter its neighbour
 * lacks. Dates are UTC, as everywhere in reporting. A custom range is entered as
 * whole days and both ends are inclusive: 1 Nov to 7 Nov covers all of the 7th.
 */

const DAY = 86_400_000;
const MAX_RANGE_DAYS = 366 * 5;
/** Up to this many days a custom range is drawn day by day; beyond it, month by month. */
export const DAILY_STEP_MAX_DAYS = 92;

export const dateOnly = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-11-30.')
  // Date.parse rolls 31 February over to March, so check the date reads back the same.
  .refine((v) => {
    const t = Date.parse(`${v}T00:00:00Z`);
    return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === v;
  }, 'That is not a real date.');

export const filterShape = {
  period: z.enum(['week', 'month', 'year']).optional(),
  from: dateOnly.optional(),
  to: dateOnly.optional(),
  applicationId: z.coerce.number().int().positive().optional(),
  categoryId: z.coerce.number().int().positive().optional(),
  priority: z.enum(['high', 'medium', 'low', 'not_set']).optional(),
  /** staff = filed in the tracker; embed = filed through the module. */
  source: z.enum(['staff', 'embed']).optional(),
  assigneeId: z.string().uuid().optional(),
};

/** A custom range needs both ends, in order, and not an absurd length. */
export function refineRange<T extends { from?: string; to?: string }>(v: T, ctx: z.RefinementCtx) {
  if ((v.from && !v.to) || (!v.from && v.to)) {
    ctx.addIssue({ code: 'custom', path: [v.from ? 'to' : 'from'], message: 'Give both a start and an end date.' });
    return;
  }
  if (v.from && v.to) {
    const days = (Date.parse(`${v.to}T00:00:00Z`) - Date.parse(`${v.from}T00:00:00Z`)) / DAY + 1;
    if (days < 1) ctx.addIssue({ code: 'custom', path: ['to'], message: 'The end date is before the start date.' });
    else if (days > MAX_RANGE_DAYS) {
      ctx.addIssue({ code: 'custom', path: ['to'], message: 'Choose a range of five years or less.' });
    }
  }
}

export type ReportFilters = {
  applicationId?: number | undefined;
  categoryId?: number | undefined;
  priority?: 'high' | 'medium' | 'low' | 'not_set' | undefined;
  source?: 'staff' | 'embed' | undefined;
  assigneeId?: string | undefined;
};

/** The same filters as a Prisma `where` for the query API. */
export function ormFilter(f: ReportFilters): Prisma.IssueReportWhereInput {
  return {
    ...(f.applicationId ? { applicationId: f.applicationId } : {}),
    ...(f.categoryId ? { categoryId: f.categoryId } : {}),
    ...(f.priority ? { priority: f.priority } : {}),
    ...(f.source ? { source: f.source } : {}),
    ...(f.assigneeId ? { assignedTo: f.assigneeId } : {}),
  };
}

/** The same filters for the raw SQL reports (alias `i`), every value a parameter. */
export function sqlFilter(f: ReportFilters): Prisma.Sql {
  return Prisma.sql`
    ${f.applicationId ? Prisma.sql`AND i.application_id = ${f.applicationId}` : Prisma.empty}
    ${f.categoryId ? Prisma.sql`AND i.category_id = ${f.categoryId}` : Prisma.empty}
    ${f.priority ? Prisma.sql`AND i.priority::text = ${f.priority}` : Prisma.empty}
    ${f.source ? Prisma.sql`AND i.source::text = ${f.source}` : Prisma.empty}
    ${f.assigneeId ? Prisma.sql`AND i.assigned_to = ${f.assigneeId}::uuid` : Prisma.empty}
  `;
}

export type ReportWindow = Omit<Window, 'period'> & { period: Window['period'] | 'custom' };

/**
 * A custom inclusive date range as a window: `since` at the start of the first
 * day, `until` at the start of the day after the last, and steps of a day for a
 * range up to about three months, of a calendar month beyond that.
 */
export function windowForRange(from: string, to: string): ReportWindow {
  const since = new Date(`${from}T00:00:00Z`);
  const until = new Date(Date.parse(`${to}T00:00:00Z`) + DAY);
  const days = Math.round((until.getTime() - since.getTime()) / DAY);
  const buckets: Bucket[] = [];
  let granularity: Granularity;

  if (days <= DAILY_STEP_MAX_DAYS) {
    granularity = 'day';
    for (let t = since.getTime(); t < until.getTime(); t += DAY) {
      buckets.push({ start: new Date(t), end: new Date(t + DAY) });
    }
  } else {
    granularity = 'month';
    let cursor = new Date(Date.UTC(since.getUTCFullYear(), since.getUTCMonth(), 1));
    while (cursor.getTime() < until.getTime()) {
      const next = new Date(cursor);
      next.setUTCMonth(next.getUTCMonth() + 1);
      buckets.push({
        start: new Date(Math.max(cursor.getTime(), since.getTime())),
        end: new Date(Math.min(next.getTime(), until.getTime())),
      });
      cursor = next;
    }
  }

  const length = until.getTime() - since.getTime();
  return {
    period: 'custom',
    granularity,
    since,
    until,
    previousSince: new Date(since.getTime() - length),
    buckets,
  };
}

export type ReportGrain = 'week' | 'month' | 'year';

/** The start of the UTC day, ISO week, month or year `date` falls in, as PostgreSQL's date_trunc. */
function truncate(date: Date, step: Granularity | ReportGrain): Date {
  const y = date.getUTCFullYear();
  if (step === 'year') return new Date(Date.UTC(y, 0, 1));
  if (step === 'month') return new Date(Date.UTC(y, date.getUTCMonth(), 1));
  const day = new Date(Date.UTC(y, date.getUTCMonth(), date.getUTCDate()));
  if (step === 'week') day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day;
}

function shift(date: Date, step: ReportGrain, by: number): Date {
  const moved = new Date(date);
  if (step === 'week') moved.setUTCDate(moved.getUTCDate() + 7 * by);
  else if (step === 'month') moved.setUTCMonth(moved.getUTCMonth() + by);
  else moved.setUTCFullYear(moved.getUTCFullYear() + by);
  return moved;
}

const PERIODS_SHOWN = 12;

/**
 * FR-7.1 / FR-7.2 / FR-7.8 - what the general and user reports cover: the last
 * twelve weeks, months or years (this one included), as `granularity` says, or
 * a custom range drawn day by day or month by month by its length. `periods`
 * are the starts date_trunc(step, ...) yields, so empty ones can be shown.
 */
export function reportPeriods(
  q: { granularity: ReportGrain; from?: string | undefined; to?: string | undefined },
  now = new Date(),
): { step: Granularity | ReportGrain; from: Date; to: Date; periods: Date[] } {
  if (q.from && q.to) {
    const w = windowForRange(q.from, q.to);
    return {
      step: w.granularity,
      from: w.since,
      to: w.until,
      periods: w.buckets.map((b) => truncate(b.start, w.granularity)),
    };
  }
  const current = truncate(now, q.granularity);
  const periods = Array.from({ length: PERIODS_SHOWN }, (_, i) =>
    shift(current, q.granularity, i - (PERIODS_SHOWN - 1)),
  );
  return { step: q.granularity, from: periods[0]!, to: now, periods };
}

/** The window a request asks for: a custom range if given, else the period (default week). */
export function resolveWindow(q: { period?: 'week' | 'month' | 'year' | undefined; from?: string | undefined; to?: string | undefined }, now = new Date()): ReportWindow {
  if (q.from && q.to) return windowForRange(q.from, q.to);
  return windowFor(q.period ?? 'week', now);
}
