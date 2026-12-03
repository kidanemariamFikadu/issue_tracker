import { Router } from 'express';
import { z } from 'zod';
import { prisma, notDeleted } from '../../prisma.js';
import { handler } from '../../lib/http.js';
import { requirePermission } from '../../middleware/auth.js';
import { RESPONSE_TARGETS, answeredWithinTarget } from '../../domain/response-targets.js';
import { filterShape, ormFilter, refineRange, resolveWindow } from './filters.js';
import {
  backlogSeries,
  hoursBetween,
  reopenRate,
  reopenedByReporter,
  respondedInTime,
  summariseTiming,
  wasReopened,
  type BacklogIssue,
  type ResolutionRow,
} from './flow-metrics.js';

/**
 * FR-7.4 .. FR-7.7 - how long reporters wait, how often a fix does not hold,
 * and whether the backlog is growing.
 *
 * Admin only, deleted issues left out, days and months in UTC, and the period
 * and application controls of the dashboard (FR-6.1). Nothing here selects an
 * external reporter's email or phone (FR-12.11).
 */
export const flowReportsRouter = Router();

flowReportsRouter.use(requirePermission('report.view'));

/**
 * FR-7.8 - a period or a custom date range, plus the shared filters. The
 * reopen report also takes the person who resolved the issue.
 */
const querySchema = z
  .object({ ...filterShape, resolvedById: z.string().uuid().optional() })
  .superRefine(refineRange);

const PRIORITY_ORDER = ['high', 'medium', 'low', 'not_set'] as const;

/** What was applied, so a screen can show it and a shared link can be checked. */
function echoFilters(q: z.infer<typeof querySchema>) {
  return {
    categoryId: q.categoryId ?? null,
    priority: q.priority ?? null,
    source: q.source ?? null,
    assigneeId: q.assigneeId ?? null,
    resolvedById: q.resolvedById ?? null,
  };
}

/** GET /api/reports/response - FR-7.4, FR-7.4a */
flowReportsRouter.get(
  '/response',
  handler(async (req, res) => {
    const q = querySchema.parse(req.query);
    const win = resolveWindow(q);
    const now = new Date();

    const issues = await prisma.issueReport.findMany({
      where: {
        ...notDeleted,
        createdAt: { gte: win.since, lt: win.until },
        ...ormFilter(q),
      },
      select: {
        id: true,
        createdAt: true,
        priority: true,
        source: true,
        createdById: true,
        assignedTo: true,
        applicationId: true,
        application: { select: { name: true } },
        events: {
          where: { field: 'assignee', newValue: { not: null } },
          orderBy: { createdAt: 'asc' },
          take: 1,
          select: { createdAt: true },
        },
        comments: {
          // Staff only; the reporter-visibility rule is applied below, where the
          // issue's own creator is known.
          where: {
            deletedAt: null,
            createdById: { not: null },
            author: { role: { in: ['dev', 'admin'] } },
          },
          orderBy: { createdAt: 'asc' },
          select: { createdAt: true, createdById: true, visibleToReporter: true },
        },
      },
    });

    const rows = issues.map((issue) => {
      // Created already assigned counts as assigned at once.
      const assignedAt = issue.events[0]?.createdAt ?? (issue.assignedTo ? issue.createdAt : null);
      // FR-3.6 - on a module-filed issue only a comment the reporter can read
      // counts; on a staff-filed issue every staff comment is readable.
      const response = issue.comments.find(
        (c) =>
          c.createdById !== issue.createdById &&
          (issue.source === 'staff' || c.visibleToReporter),
      );
      return {
        // FR-7.4a - the priority the issue has now decides its target.
        priority: issue.priority,
        applicationId: issue.applicationId,
        application: issue.application.name,
        createdAt: issue.createdAt,
        assignedAt,
        firstResponseAt: response?.createdAt ?? null,
      };
    });

    const timings = (subset: typeof rows) => {
      const assigned = subset.filter((r) => r.assignedAt);
      const answered = subset.filter((r) => r.firstResponseAt);
      return {
        issues: subset.length,
        assignment: summariseTiming(
          assigned.map((r) => hoursBetween(r.createdAt, r.assignedAt!)),
          subset.length - assigned.length,
        ),
        response: summariseTiming(
          answered.map((r) => hoursBetween(r.createdAt, r.firstResponseAt!)),
          subset.length - answered.length,
        ),
        withinOneWorkingDay: respondedInTime(subset, now),
        // FR-7.4a
        withinTarget: answeredWithinTarget(subset, now),
      };
    };

    const byPriority = PRIORITY_ORDER.map((priority) => ({
      priority,
      target: RESPONSE_TARGETS[priority],
      ...timings(rows.filter((r) => r.priority === priority)),
    })).filter((g) => g.issues > 0);

    const apps = new Map<number, string>();
    for (const r of rows) apps.set(r.applicationId, r.application);
    const byApplication = [...apps.entries()]
      .map(([id, name]) => ({
        applicationId: id,
        application: name,
        ...timings(rows.filter((r) => r.applicationId === id)),
      }))
      .sort((a, b) => b.issues - a.issues || a.application.localeCompare(b.application));

    res.json({
      period: win.period,
      applicationId: q.applicationId ?? null,
      filters: echoFilters(q),
      range: { since: win.since, until: win.until },
      ...timings(rows),
      byPriority,
      byApplication,
    });
  }),
);

/** GET /api/reports/reopens - FR-7.5 */
flowReportsRouter.get(
  '/reopens',
  handler(async (req, res) => {
    const q = querySchema.parse(req.query);
    const win = resolveWindow(q);

    const resolutions = await prisma.issueEvent.findMany({
      where: {
        field: 'status',
        newValue: 'resolved',
        createdAt: { gte: win.since, lt: win.until },
        ...(q.resolvedById ? { actorId: q.resolvedById } : {}),
        issue: { ...notDeleted, ...ormFilter(q) },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        createdAt: true,
        actorId: true,
        actor: { select: { name: true } },
        issueReportId: true,
        issue: {
          select: {
            issueNumber: true,
            issue: true,
            createdById: true,
            application: { select: { name: true } },
            category: { select: { name: true } },
          },
        },
      },
    });

    // Every later status change on those issues, to find what came next.
    const changes = await prisma.issueEvent.findMany({
      where: {
        field: 'status',
        issueReportId: { in: [...new Set(resolutions.map((r) => r.issueReportId))] },
        createdAt: { gte: win.since },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, issueReportId: true, createdAt: true, newValue: true, actorId: true },
    });
    const byIssue = new Map<string, typeof changes>();
    for (const c of changes) byIssue.set(c.issueReportId, [...(byIssue.get(c.issueReportId) ?? []), c]);

    const rows = resolutions.map((r) => {
      const later = (byIssue.get(r.issueReportId) ?? []).find(
        (c) =>
          c.createdAt.getTime() > r.createdAt.getTime() ||
          (c.createdAt.getTime() === r.createdAt.getTime() && c.id > r.id),
      );
      const row: ResolutionRow = {
        issueId: r.issueReportId,
        resolvedAt: r.createdAt,
        resolverId: r.actorId,
        next: later?.newValue ? { to: later.newValue, actorId: later.actorId } : null,
        issueCreatorId: r.issue.createdById,
      };
      return {
        row,
        issueNumber: r.issue.issueNumber,
        title: r.issue.issue,
        application: r.issue.application.name,
        category: r.issue.category?.name ?? 'No category',
        resolver: r.actor?.name ?? 'Unknown',
      };
    });

    const group = (key: (r: (typeof rows)[number]) => string) => {
      const map = new Map<string, { resolutions: number; reopened: number }>();
      for (const r of rows) {
        const g = map.get(key(r)) ?? { resolutions: 0, reopened: 0 };
        g.resolutions += 1;
        if (wasReopened(r.row)) g.reopened += 1;
        map.set(key(r), g);
      }
      return [...map.entries()]
        .map(([name, g]) => ({ name, ...g, ratePct: reopenRate(g.resolutions, g.reopened) }))
        .sort((a, b) => b.reopened - a.reopened || b.resolutions - a.resolutions || a.name.localeCompare(b.name));
    };

    const reopened = rows.filter((r) => wasReopened(r.row));
    const perIssue = new Map<string, { issueId: string; issueNumber: string; title: string; application: string; reopens: number }>();
    for (const r of reopened) {
      const e = perIssue.get(r.row.issueId) ?? {
        issueId: r.row.issueId,
        issueNumber: r.issueNumber,
        title: r.title,
        application: r.application,
        reopens: 0,
      };
      e.reopens += 1;
      perIssue.set(r.row.issueId, e);
    }

    res.json({
      period: win.period,
      applicationId: q.applicationId ?? null,
      filters: echoFilters(q),
      range: { since: win.since, until: win.until },
      totals: {
        resolutions: rows.length,
        reopened: reopened.length,
        ratePct: reopenRate(rows.length, reopened.length),
        byReporter: reopened.filter((r) => reopenedByReporter(r.row)).length,
        byStaff: reopened.filter((r) => !reopenedByReporter(r.row)).length,
      },
      byApplication: group((r) => r.application),
      byCategory: group((r) => r.category),
      byResolver: group((r) => r.resolver),
      repeated: [...perIssue.values()].filter((e) => e.reopens >= 2).sort((a, b) => b.reopens - a.reopens),
    });
  }),
);

/** GET /api/reports/backlog - FR-7.6 */
flowReportsRouter.get(
  '/backlog',
  handler(async (req, res) => {
    const q = querySchema.parse(req.query);
    const win = resolveWindow(q);

    const issues = await prisma.issueReport.findMany({
      where: {
        ...notDeleted,
        createdAt: { lt: win.buckets[win.buckets.length - 1]!.end },
        ...ormFilter(q),
        // Skip what was out of the backlog for the whole window: resolved or
        // closed now, and no status change since the window began.
        OR: [
          { status: { in: ['open', 'in_progress'] } },
          { events: { some: { field: 'status', createdAt: { gte: win.since } } } },
          { resolvedAt: { gte: win.since } },
          { closedAt: { gte: win.since } },
        ],
      },
      select: {
        createdAt: true,
        status: true,
        events: {
          where: { field: 'status' },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: { createdAt: true, oldValue: true, newValue: true },
        },
      },
    });

    const history: BacklogIssue[] = issues.map((i) => ({
      createdAt: i.createdAt,
      currentStatus: i.status,
      events: i.events
        .filter((e) => e.newValue)
        .map((e) => ({ at: e.createdAt, from: e.oldValue, to: e.newValue! })),
    }));

    const steps = backlogSeries(history, win.buckets);
    const first = steps[0];
    const last = steps[steps.length - 1];

    res.json({
      period: win.period,
      granularity: win.granularity,
      applicationId: q.applicationId ?? null,
      filters: echoFilters(q),
      range: { since: win.since, until: win.until },
      steps,
      summary: {
        // The backlog just before the period began.
        startBacklog: first ? first.backlog - first.net : 0,
        endBacklog: last?.backlog ?? 0,
        created: steps.reduce((n, s) => n + s.created, 0),
        left: steps.reduce((n, s) => n + s.left, 0),
        returned: steps.reduce((n, s) => n + s.returned, 0),
      },
    });
  }),
);
