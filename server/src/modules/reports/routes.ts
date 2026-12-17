import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma, notDeleted } from '../../prisma.js';
import { handler } from '../../lib/http.js';
import { currentUser, requirePermission } from '../../middleware/auth.js';
import { flowReportsRouter } from './flow.js';
import { filterShape, ormFilter, refineRange, reportPeriods, resolveWindow, sqlFilter } from './filters.js';
import { triagedShare } from './triage-metrics.js';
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

const hoursOrNull = (value: number | null | undefined) => (value == null ? null : Number(value));

/**
 * FR-7.1 - the median time from created to resolved over every resolution in the
 * range, not an average of the periods' medians.
 */
async function overallMedianHours(where: Prisma.Sql): Promise<number | null> {
  const [row] = await prisma.$queryRaw<{ median_hours: number | null }[]>`
    SELECT percentile_cont(0.5) WITHIN GROUP (
             ORDER BY EXTRACT(EPOCH FROM (i.resolved_at - i.created_at)) / 3600.0
           ) AS median_hours
    FROM issue_reports i
    WHERE i.deleted_at IS NULL AND i.resolved_at IS NOT NULL ${where}
  `;
  return hoursOrNull(row?.median_hours);
}

/** FR-7.1 - open issues by age now: under 7 days, 7-30 days, over 30 days. */
async function openByAge(where: Prisma.Sql) {
  const rows = await prisma.$queryRaw<{ bucket: string; count: bigint }[]>`
    SELECT CASE
             WHEN now() - i.created_at < interval '7 days'  THEN 'under_7'
             WHEN now() - i.created_at <= interval '30 days' THEN 'from_7_to_30'
             ELSE 'over_30'
           END AS bucket,
           COUNT(*) AS count
    FROM issue_reports i
    WHERE i.deleted_at IS NULL
      AND i.status IN ('open', 'in_progress')
      ${where}
    GROUP BY 1
  `;
  const buckets = { under_7: 0, from_7_to_30: 0, over_30: 0 };
  for (const row of rows) {
    if (row.bucket in buckets) buckets[row.bucket as keyof typeof buckets] = Number(row.count);
  }
  return buckets;
}

const key = (date: Date) => date.toISOString();

/** GET /api/reports/general - FR-7.1 */
reportsRouter.get(
  '/general',
  handler(async (req, res) => {
    const q = periodSchema.parse(req.query);
    const { from, to, step, periods } = reportPeriods(q);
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
        SELECT date_trunc(${step}, i.created_at) AS period, COUNT(*) AS created
        FROM issue_reports i
        WHERE i.deleted_at IS NULL
          AND i.created_at >= ${from} AND i.created_at < ${to}
          ${appFilter}
        GROUP BY 1
      ),
      resolved AS (
        SELECT date_trunc(${step}, i.resolved_at) AS period,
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

    const [medianResolveHours, byAge] = await Promise.all([
      overallMedianHours(
        Prisma.sql`AND i.resolved_at >= ${from} AND i.resolved_at < ${to} ${appFilter}`,
      ),
      openByAge(appFilter),
    ]);

    const found = new Map(series.map((row) => [key(row.period), row]));
    const filled = periods.map((period) => {
      const row = found.get(key(period));
      return {
        period,
        created: Number(row?.created ?? 0),
        resolved: Number(row?.resolved ?? 0),
        medianResolveHours: hoursOrNull(row?.median_resolve_hours),
      };
    });

    res.json({
      range: { from, to, granularity: step },
      applicationId: q.applicationId ?? null,
      totals: {
        created: filled.reduce((n, row) => n + row.created, 0),
        resolved: filled.reduce((n, row) => n + row.resolved, 0),
        medianResolveHours,
      },
      series: filled,
      resolvedPerPerson: perPerson.map((row) => ({
        userId: row.user_id,
        name: row.name,
        resolved: Number(row.resolved),
        medianResolveHours: hoursOrNull(row.median_resolve_hours),
      })),
      openByAge: byAge,
    });
  }),
);

/**
 * GET /api/reports/users/:id - FR-7.2, the same figures for one user, as
 * reporter and as resolver. Every figure takes the shared filters (FR-7.8);
 * dates apply to what was created or resolved, not to what is open now or was
 * ever assigned.
 */
reportsRouter.get(
  '/users/:id',
  handler(async (req, res) => {
    const q = periodSchema.parse(req.query);
    const { from, to, step, periods } = reportPeriods(q);
    const userId = z.string().uuid().parse(req.params.id);
    const appFilter = sqlFilter(q);

    const user = await prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { id: true, name: true, email: true, role: true, status: true },
    });

    const reportedBy = Prisma.sql`AND i.created_by = ${userId}::uuid`;
    const resolvedByThem = Prisma.sql`AND i.resolved_by = ${userId}::uuid
      AND i.resolved_at >= ${from} AND i.resolved_at < ${to} ${appFilter}`;
    // The assignee filter and "assigned to this user" must both hold.
    const assignedToThem = Prisma.sql`AND i.assigned_to = ${userId}::uuid ${appFilter}`;

    const asReporter = await prisma.$queryRaw<{ period: Date; created: bigint }[]>`
      SELECT date_trunc(${step}, i.created_at) AS period, COUNT(*) AS created
      FROM issue_reports i
      WHERE i.deleted_at IS NULL
        ${reportedBy}
        AND i.created_at >= ${from} AND i.created_at < ${to}
        ${appFilter}
      GROUP BY 1 ORDER BY 1 ASC
    `;

    const asResolver = await prisma.$queryRaw<
      { period: Date; resolved: bigint; median_resolve_hours: number | null }[]
    >`
      SELECT date_trunc(${step}, i.resolved_at) AS period,
             COUNT(*) AS resolved,
             percentile_cont(0.5) WITHIN GROUP (
               ORDER BY EXTRACT(EPOCH FROM (i.resolved_at - i.created_at)) / 3600.0
             ) AS median_resolve_hours
      FROM issue_reports i
      WHERE i.deleted_at IS NULL
        AND i.resolved_at IS NOT NULL
        ${resolvedByThem}
      GROUP BY 1 ORDER BY 1 ASC
    `;

    const [medianResolveHours, reportedByAge, assignedByAge, assignedEver] = await Promise.all([
      overallMedianHours(resolvedByThem),
      openByAge(Prisma.sql`${reportedBy} ${appFilter}`),
      openByAge(assignedToThem),
      // Assigned now, or at any time according to the assignment history.
      prisma.issueReport.count({
        where: {
          AND: [
            notDeleted,
            ormFilter(q),
            {
              OR: [
                { assignedTo: userId },
                { events: { some: { field: 'assignee', newValue: userId } } },
                { events: { some: { field: 'assignee', oldValue: userId } } },
              ],
            },
          ],
        },
      }),
    ]);

    const created = new Map(asReporter.map((row) => [key(row.period), row]));
    const resolved = new Map(asResolver.map((row) => [key(row.period), row]));
    const reporterSeries = periods.map((period) => ({
      period,
      created: Number(created.get(key(period))?.created ?? 0),
    }));
    const resolverSeries = periods.map((period) => {
      const row = resolved.get(key(period));
      return {
        period,
        resolved: Number(row?.resolved ?? 0),
        medianResolveHours: hoursOrNull(row?.median_resolve_hours),
      };
    });

    res.json({
      user,
      range: { from, to, granularity: step },
      asReporter: {
        total: reporterSeries.reduce((n, r) => n + r.created, 0),
        series: reporterSeries,
        openByAge: reportedByAge,
      },
      asResolver: {
        total: resolverSeries.reduce((n, r) => n + r.resolved, 0),
        medianResolveHours,
        series: resolverSeries,
      },
      openAssigned: assignedByAge.under_7 + assignedByAge.from_7_to_30 + assignedByAge.over_30,
      openAssignedByAge: assignedByAge,
      assignedEver,
    });
  }),
);

/**
 * GET /api/reports/triage - FR-7.3 / G3: issues still at Not set priority or
 * unassigned once a whole working day has passed after the day of filing (Q26). Sundays and Ethiopian
 * public holidays do not count towards the day (Q12, Q24), so a Saturday report
 * is not overdue on Sunday, nor a report filed the day before Genna on Genna.
 */
reportsRouter.get(
  '/triage',
  handler(async (req, res) => {
    // The queue is a snapshot as of now: dates never narrow it. They only choose
    // which new issues the G3 share is measured over (default: this week, FR-6.1).
    const q = z.object(filterShape).superRefine(refineRange).parse(req.query);
    const win = resolveWindow(q);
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
               -- Whole working days that have passed since the day of filing, as
               -- pastWorkingDayDeadline in domain/holidays.ts counts them (Q26):
               -- the days strictly between the filing day and today, every day
               -- but Sunday, minus public holidays.
               (
                 SELECT COUNT(*)
                 FROM generate_series(
                        date_trunc('day', i.created_at) + interval '1 day',
                        date_trunc('day', now()) - interval '1 day',
                        interval '1 day'
                      ) AS d
                 WHERE EXTRACT(ISODOW FROM d)::int <> ${NON_WORKING_ISO_WEEKDAY}::int
                   AND NOT EXISTS (SELECT 1 FROM holidays h WHERE h.day = d::date)
               ) AS working_days_open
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

    const totalOpen = await prisma.issueReport.count({
      where: {
        ...notDeleted,
        status: { in: ['open', 'in_progress'] },
        ...ormFilter(q),
      },
    });

    // G3's measure: of the issues created in the period, whatever their status
    // now, the share given a priority and an assignee within one working day.
    const created = await prisma.issueReport.findMany({
      where: { ...notDeleted, createdAt: { gte: win.since, lt: win.until }, ...ormFilter(q) },
      select: {
        createdAt: true,
        priority: true,
        assignedTo: true,
        events: {
          where: { field: { in: ['priority', 'assignee'] } },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: { createdAt: true, field: true, oldValue: true, newValue: true },
        },
      },
    });
    const share = triagedShare(
      created.map((i) => ({
        createdAt: i.createdAt,
        priority: i.priority,
        assignedTo: i.assignedTo,
        events: i.events.map((e) => ({ at: e.createdAt, field: e.field, from: e.oldValue, to: e.newValue })),
      })),
      new Date(),
    );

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
        triagedWithinOneDayPct: share.pct,
        triagedWithin: share.within,
        triagedLate: share.late,
        triagedPending: share.pending,
        newIssues: created.length,
        target: 95,
      },
      period: win.period,
      range: { since: win.since, until: win.until },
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
