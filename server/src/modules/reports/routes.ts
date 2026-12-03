import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma, notDeleted } from '../../prisma.js';
import { handler } from '../../lib/http.js';
import { currentUser, requirePermission } from '../../middleware/auth.js';
import { flowReportsRouter } from './flow.js';
import { filterShape, ormFilter, refineRange, sqlFilter, windowForRange } from './filters.js';
import {
  NON_WORKING_ISO_WEEKDAY,
  holidayDatesBetween,
  holidaysForYear,
  holidayWarnings,
} from '../../domain/holidays.js';

export const reportsRouter = Router();

/**
 * FR-7.1 .. FR-7.3 - admin reporting.
 *
 * GAP-3: the previous build's report SQL was SQLite-only and failed on
 * PostgreSQL in production. Everything here is written against PostgreSQL
 * (date_trunc, percentile_cont, interval arithmetic) per NFR-1, parameterised
 * through Prisma.sql so no value is interpolated into the statement text.
 */

reportsRouter.use(requirePermission('report.view'));

// FR-7.4 .. FR-7.7 - response time, reopen rate, backlog trend.
reportsRouter.use(flowReportsRouter);

/**
 * FR-7.8 - the period (a grain over a window, or a custom inclusive date range)
 * and the filters shared by every report.
 */
const { period: _period, ...sharedFilters } = filterShape;
const periodSchema = z
  .object({
    granularity: z.enum(['week', 'month', 'year']).default('month'),
    ...sharedFilters,
  })
  .superRefine(refineRange);

/** A custom range if given (inclusive days), else the last 12 periods. */
function resolveRange(q: z.infer<typeof periodSchema>) {
  if (q.from && q.to) {
    const w = windowForRange(q.from, q.to);
    return { from: w.since, to: w.until };
  }
  const to = new Date();
  const from = new Date(to);
  if (q.granularity === 'week') from.setDate(from.getDate() - 7 * 12);
  else if (q.granularity === 'month') from.setMonth(from.getMonth() - 12);
  else from.setFullYear(from.getFullYear() - 5);
  return { from, to };
}

/** GET /api/reports/general - FR-7.1 */
reportsRouter.get(
  '/general',
  handler(async (req, res) => {
    const q = periodSchema.parse(req.query);
    const { from, to } = resolveRange(q);
    const appFilter = sqlFilter(q);

    // Issues created and resolved per period, plus the median time to resolve.
    const series = await prisma.$queryRaw<
      {
        period: Date;
        created: bigint;
        resolved: bigint;
        median_resolve_hours: number | null;
      }[]
    >`
      WITH created AS (
        SELECT date_trunc(${q.granularity}, i.created_at) AS period, COUNT(*) AS created
        FROM issue_reports i
        WHERE i.deleted_at IS NULL
          AND i.created_at >= ${from} AND i.created_at < ${to}
          ${appFilter}
        GROUP BY 1
      ),
      resolved AS (
        SELECT date_trunc(${q.granularity}, i.resolved_at) AS period,
               COUNT(*) AS resolved,
               percentile_cont(0.5) WITHIN GROUP (
                 ORDER BY EXTRACT(EPOCH FROM (i.resolved_at - i.created_at)) / 3600.0
               ) AS median_resolve_hours
        FROM issue_reports i
        WHERE i.deleted_at IS NULL
          AND i.resolved_at IS NOT NULL
          AND i.resolved_at >= ${from} AND i.resolved_at < ${to}
          ${appFilter}
        GROUP BY 1
      )
      SELECT COALESCE(c.period, r.period) AS period,
             COALESCE(c.created, 0) AS created,
             COALESCE(r.resolved, 0) AS resolved,
             r.median_resolve_hours
      FROM created c
      FULL OUTER JOIN resolved r ON r.period = c.period
      ORDER BY 1 ASC
    `;

    // Issues resolved per person.
    const perPerson = await prisma.$queryRaw<
      { user_id: string; name: string; resolved: bigint; median_resolve_hours: number | null }[]
    >`
      SELECT u.id AS user_id,
             u.name,
             COUNT(*) AS resolved,
             percentile_cont(0.5) WITHIN GROUP (
               ORDER BY EXTRACT(EPOCH FROM (i.resolved_at - i.created_at)) / 3600.0
             ) AS median_resolve_hours
      FROM issue_reports i
      JOIN users u ON u.id = i.resolved_by
      WHERE i.deleted_at IS NULL
        AND i.resolved_at IS NOT NULL
        AND i.resolved_at >= ${from} AND i.resolved_at < ${to}
        ${appFilter}
      GROUP BY u.id, u.name
      ORDER BY resolved DESC, u.name ASC
    `;

    // Open issues by age: under 7 days, 7-30 days, over 30 days.
    const backlog = await prisma.$queryRaw<
      { bucket: string; count: bigint }[]
    >`
      SELECT CASE
               WHEN now() - i.created_at < interval '7 days'  THEN 'under_7'
               WHEN now() - i.created_at <= interval '30 days' THEN 'from_7_to_30'
               ELSE 'over_30'
             END AS bucket,
             COUNT(*) AS count
      FROM issue_reports i
      WHERE i.deleted_at IS NULL
        AND i.status IN ('open', 'in_progress')
        ${appFilter}
      GROUP BY 1
    `;

    const buckets = { under_7: 0, from_7_to_30: 0, over_30: 0 };
    for (const row of backlog) {
      if (row.bucket in buckets) buckets[row.bucket as keyof typeof buckets] = Number(row.count);
    }

    const totals = series.reduce(
      (acc, row) => ({
        created: acc.created + Number(row.created),
        resolved: acc.resolved + Number(row.resolved),
      }),
      { created: 0, resolved: 0 },
    );

    res.json({
      range: { from, to, granularity: q.granularity },
      applicationId: q.applicationId ?? null,
      totals,
      series: series.map((row) => ({
        period: row.period,
        created: Number(row.created),
        resolved: Number(row.resolved),
        medianResolveHours:
          row.median_resolve_hours == null ? null : Number(row.median_resolve_hours),
      })),
      resolvedPerPerson: perPerson.map((row) => ({
        userId: row.user_id,
        name: row.name,
        resolved: Number(row.resolved),
        medianResolveHours:
          row.median_resolve_hours == null ? null : Number(row.median_resolve_hours),
      })),
      openByAge: buckets,
    });
  }),
);

/** GET /api/reports/users/:id - FR-7.2, the same figures for one user. */
reportsRouter.get(
  '/users/:id',
  handler(async (req, res) => {
    const q = periodSchema.parse(req.query);
    const { from, to } = resolveRange(q);
    const userId = z.string().uuid().parse(req.params.id);
    const appFilter = sqlFilter(q);

    const user = await prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { id: true, name: true, email: true, role: true, status: true },
    });

    const asReporter = await prisma.$queryRaw<{ period: Date; created: bigint }[]>`
      SELECT date_trunc(${q.granularity}, i.created_at) AS period, COUNT(*) AS created
      FROM issue_reports i
      WHERE i.deleted_at IS NULL
        AND i.created_by = ${userId}::uuid
        AND i.created_at >= ${from} AND i.created_at < ${to}
        ${appFilter}
      GROUP BY 1 ORDER BY 1 ASC
    `;

    const asResolver = await prisma.$queryRaw<
      { period: Date; resolved: bigint; median_resolve_hours: number | null }[]
    >`
      SELECT date_trunc(${q.granularity}, i.resolved_at) AS period,
             COUNT(*) AS resolved,
             percentile_cont(0.5) WITHIN GROUP (
               ORDER BY EXTRACT(EPOCH FROM (i.resolved_at - i.created_at)) / 3600.0
             ) AS median_resolve_hours
      FROM issue_reports i
      WHERE i.deleted_at IS NULL
        AND i.resolved_by = ${userId}::uuid
        AND i.resolved_at IS NOT NULL
        AND i.resolved_at >= ${from} AND i.resolved_at < ${to}
        ${appFilter}
      GROUP BY 1 ORDER BY 1 ASC
    `;

    const [openAssigned, currentlyAssigned] = await Promise.all([
      prisma.issueReport.count({
        where: { ...notDeleted, assignedTo: userId, status: { in: ['open', 'in_progress'] } },
      }),
      prisma.issueReport.count({ where: { ...notDeleted, assignedTo: userId } }),
    ]);

    res.json({
      user,
      range: { from, to, granularity: q.granularity },
      asReporter: {
        total: asReporter.reduce((n, r) => n + Number(r.created), 0),
        series: asReporter.map((r) => ({ period: r.period, created: Number(r.created) })),
      },
      asResolver: {
        total: asResolver.reduce((n, r) => n + Number(r.resolved), 0),
        series: asResolver.map((r) => ({
          period: r.period,
          resolved: Number(r.resolved),
          medianResolveHours: r.median_resolve_hours == null ? null : Number(r.median_resolve_hours),
        })),
      },
      openAssigned,
      currentlyAssigned,
    });
  }),
);

/**
 * GET /api/reports/triage - FR-7.3 / G3: issues still at Not set priority or
 * unassigned more than 1 working day after creation. Sundays and Ethiopian
 * public holidays do not count towards the day (Q12, Q24), so a Saturday report
 * is not overdue on Sunday, nor a report filed the day before Genna on Genna.
 */
reportsRouter.get(
  '/triage',
  handler(async (req, res) => {
    // A snapshot of the queue as of now, so dates do not apply; the other filters do.
    const { from: _f, to: _t, ...triageFilters } = sharedFilters;
    const q = z.object(triageFilters).parse(req.query);
    const appFilter = sqlFilter(q);

    // The oldest issue in the queue bounds how far back holidays matter.
    const oldest = await prisma.issueReport.findFirst({
      where: {
        ...notDeleted,
        status: { in: ['open', 'in_progress'] },
        ...ormFilter(q),
      },
      orderBy: { createdAt: 'asc' },
      select: { createdAt: true },
    });

    const holidays = holidayDatesBetween(oldest?.createdAt ?? new Date(), new Date());

    const rows = await prisma.$queryRaw<
      {
        id: string;
        issue_number: string;
        issue: string;
        status: string;
        priority: string;
        created_at: Date;
        source: string;
        application: string;
        creator: string | null;
        assignee: string | null;
        working_days_open: number;
      }[]
    >`
      WITH holidays AS (
        SELECT d::date AS day FROM unnest(${holidays}::date[]) AS d
      ),
      aged AS (
        SELECT i.*,
               -- Working days elapsed, as domain/holidays.ts counts them: every
               -- day but Sunday, minus public holidays.
               (
                 SELECT COUNT(*)
                 FROM generate_series(
                        date_trunc('day', i.created_at),
                        date_trunc('day', now()),
                        interval '1 day'
                      ) AS d
                 WHERE EXTRACT(ISODOW FROM d)::int <> ${NON_WORKING_ISO_WEEKDAY}::int
                   AND NOT EXISTS (SELECT 1 FROM holidays h WHERE h.day = d::date)
               ) - 1 AS working_days_open
        FROM issue_reports i
        WHERE i.deleted_at IS NULL
          AND i.status IN ('open', 'in_progress')
          AND (i.priority = 'not_set' OR i.assigned_to IS NULL)
          ${appFilter}
      )
      SELECT a.id,
             a.issue_number,
             a.issue,
             a.status::text AS status,
             a.priority::text AS priority,
             a.created_at,
             a.source::text AS source,
             app.name AS application,
             -- Exactly one of these is set (Chapter 4), so COALESCE picks the
             -- one that exists.
             COALESCE(creator.name, reporter.name) AS creator,
             assignee.name AS assignee,
             a.working_days_open
      FROM aged a
      JOIN applications app ON app.id = a.application_id
      /**
       * LEFT JOIN, not JOIN: a module-filed issue has no staff creator
       * (created_by is null), and an inner join dropped every one of them from
       * the triage queue. That is the worst place to lose an issue — an end
       * user is waiting on it, and FR-7.3 exists to catch exactly that.
       */
      LEFT JOIN users creator ON creator.id = a.created_by
      LEFT JOIN external_reporters reporter ON reporter.id = a.external_reporter_id
      LEFT JOIN users assignee ON assignee.id = a.assigned_to
      WHERE a.working_days_open >= 1
      ORDER BY a.working_days_open DESC, a.created_at ASC
    `;

    // G3's measure: the share of new issues triaged within one working day.
    const totalOpen = await prisma.issueReport.count({
      where: {
        ...notDeleted,
        status: { in: ['open', 'in_progress'] },
        ...ormFilter(q),
      },
    });

    res.json({
      data: rows.map((r) => ({
        id: r.id,
        issueNumber: r.issue_number,
        issue: r.issue,
        status: r.status,
        priority: r.priority,
        createdAt: r.created_at,
        application: r.application,
        source: r.source,
        creator: r.creator ?? 'Unknown',
        assignee: r.assignee,
        workingDaysOpen: Number(r.working_days_open),
      })),
      summary: {
        overdue: rows.length,
        totalOpen,
        triagedWithinOneDayPct:
          totalOpen === 0 ? 100 : Math.round(((totalOpen - rows.length) / totalOpen) * 100),
        target: 95,
      },
      // FR-7.3 - so the report can explain why a given day did not count.
      workingDays: {
        excludesSundays: true,
        holidaysApplied: holidays.length,
        warnings: holidayWarnings(),
      },
    });
  }),
);

/**
 * GET /api/reports/holidays - the public holidays behind the triage SLA, so an
 * administrator can see what the calculation used rather than taking it on
 * trust (FR-7.3).
 */
reportsRouter.get(
  '/holidays',
  handler(async (req, res) => {
    const { year } = z
      .object({ year: z.coerce.number().int().min(2000).max(2100).optional() })
      .parse(req.query);
    const target = year ?? new Date().getFullYear();

    res.json({
      year: target,
      holidays: holidaysForYear(target),
      warnings: holidayWarnings(),
    });
  }),
);
