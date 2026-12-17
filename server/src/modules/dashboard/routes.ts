import { Router } from 'express';
import { z } from 'zod';
import type { IssueStatus, Priority } from '@prisma/client';
import { prisma, notDeleted } from '../../prisma.js';
import { handler } from '../../lib/http.js';
import { currentUser } from '../../middleware/auth.js';
import { can } from '../../domain/permissions.js';
import { pastWorkingDayDeadline } from '../../domain/holidays.js';
import { buildIssueWhere, issueListSelect, shapeIssue } from '../issues/service.js';
import { countByBucket, hoursToResolve, median, topWithOther, windowFor } from './summary.js';

export const dashboardRouter = Router();

const querySchema = z.object({
  period: z.enum(['week', 'month', 'year']).default('week'),
  applicationId: z.coerce.number().int().positive().optional(),
});

const STATUSES: IssueStatus[] = ['open', 'in_progress', 'resolved', 'closed'];
const PRIORITIES: Priority[] = ['not_set', 'low', 'medium', 'high'];

function countBy<T extends string>(keys: T[], values: T[]): Record<T, number> {
  const counts = Object.fromEntries(keys.map((k) => [k, 0])) as Record<T, number>;
  for (const value of values) counts[value] += 1;
  return counts;
}

/**
 * FR-6.1 to FR-6.7 - the landing dashboard.
 *
 * Every figure starts from `buildIssueWhere`, the same visibility rule the
 * issue list uses (Q2), so a reporter's counts match the list they can open.
 * The window defaults to Week, FR-6.1's last 7 days; `period=month|year` widens it.
 * `applicationId` narrows every figure to one application, within what the
 * viewer may see.
 */
dashboardRouter.get(
  '/',
  handler(async (req, res) => {
    const user = currentUser(req);
    const q = querySchema.parse(req.query);
    const window = windowFor(q.period);

    const scope = await buildIssueWhere(user, { applicationId: q.applicationId });
    const created = { AND: [scope, { createdAt: { gte: window.since } }] };
    const openStatuses: IssueStatus[] = ['open', 'in_progress'];
    const isStaff = can(user.role, 'issue.view.all');

    const [inWindow, resolvedNow, resolvedBefore, open, mine, following, recent] =
      await Promise.all([
        // FR-6.1 - issues created in the window, for the totals, trend and breakdowns.
        prisma.issueReport.findMany({
          where: created,
          select: {
            createdAt: true,
            status: true,
            priority: true,
            source: true,
            assignedTo: true,
            externalReporterId: true,
            application: { select: { id: true, name: true } },
          },
        }),
        // Resolved in this window, and in the one before it for the change.
        prisma.issueReport.findMany({
          where: { AND: [scope, { resolvedAt: { gte: window.since } }] },
          select: { createdAt: true, resolvedAt: true },
        }),
        prisma.issueReport.findMany({
          where: {
            AND: [scope, { resolvedAt: { gte: window.previousSince, lt: window.since } }],
          },
          select: { createdAt: true, resolvedAt: true },
        }),
        // G3 - the open queue, whatever its age.
        prisma.issueReport.findMany({
          where: { AND: [scope, { status: { in: openStatuses } }] },
          select: { createdAt: true, priority: true, assignedTo: true },
        }),
        // FR-6.7 - your own work: assigned to you for staff, filed by you for reporters.
        prisma.issueReport.findMany({
          where: {
            AND: [scope, isStaff ? { assignedTo: user.id } : { createdById: user.id }],
          },
          select: { status: true, priority: true, createdAt: true },
        }),
        prisma.issueFollower.count({
          where: { userId: user.id, issue: { AND: [scope, notDeleted] } },
        }),
        // FR-6.2 - the 5 most recently created issues.
        prisma.issueReport.findMany({
          where: scope,
          select: issueListSelect(user),
          orderBy: { createdAt: 'desc' },
          take: 5,
        }),
      ]);

    const now = new Date();
    const needsTriage = (i: { priority: Priority; assignedTo: string | null }) =>
      i.priority === 'not_set' || i.assignedTo === null;

    // FR-6.4 - breakdowns of the issues created in the window.
    const byApplication = new Map<number, { id: number; name: string; count: number }>();
    for (const issue of inWindow) {
      const row = byApplication.get(issue.application.id) ?? { ...issue.application, count: 0 };
      row.count += 1;
      byApplication.set(issue.application.id, row);
    }

    const embed = inWindow.filter((i) => i.source === 'embed');
    const untriagedInWindow = inWindow.filter(
      (i) => openStatuses.includes(i.status) && needsTriage(i),
    );
    const openMine = mine.filter((i) => openStatuses.includes(i.status));
    const createdSeries = countByBucket(inWindow.map((i) => i.createdAt), window.buckets);
    const resolvedSeries = countByBucket(
      resolvedNow.map((i) => i.resolvedAt!),
      window.buckets,
    );

    res.json({
      period: q.period,
      window: {
        since: window.since,
        until: window.until,
        granularity: window.granularity,
        days: Math.round((window.until.getTime() - window.since.getTime()) / 86_400_000),
      },
      // FR-6.1 - the total, and counts by current status.
      created: inWindow.length,
      byStatus: countBy(STATUSES, inWindow.map((i) => i.status)),
      // FR-6.3 - created and resolved per day, or per month for a year.
      trend: window.buckets.map((bucket, index) => ({
        start: bucket.start,
        created: createdSeries[index],
        resolved: resolvedSeries[index],
      })),
      breakdown: {
        priority: countBy(PRIORITIES, inWindow.map((i) => i.priority)),
        source: countBy(['staff', 'embed'], inWindow.map((i) => i.source)),
        application: topWithOther([...byApplication.values()], 5, (count) => ({
          id: 0,
          name: 'Other',
          count,
        })),
      },
      // FR-6.5 / G3 / FR-7.3 - the open queue; "overdue" counts working days, not hours.
      triage: {
        open: open.length,
        needsTriage: open.filter(needsTriage).length,
        unassigned: open.filter((i) => i.assignedTo === null).length,
        priorityNotSet: open.filter((i) => i.priority === 'not_set').length,
        overdue: open.filter((i) => needsTriage(i) && pastWorkingDayDeadline(i.createdAt, now, 1))
          .length,
        openByPriority: countBy(PRIORITIES, open.map((i) => i.priority)),
        trend: countByBucket(untriagedInWindow.map((i) => i.createdAt), window.buckets),
      },
      resolution: {
        resolved: resolvedNow.length,
        medianHours: median(hoursToResolve(resolvedNow)),
        previousMedianHours: median(hoursToResolve(resolvedBefore)),
      },
      // FR-6.6 / FR-12 - issues filed through the embedded module. Counts only: who the
      // reporters are stays on the issues themselves (FR-12.11).
      inApp: {
        created: embed.length,
        reporters: new Set(embed.map((i) => i.externalReporterId).filter(Boolean)).size,
        applications: new Set(embed.map((i) => i.application.id)).size,
        byStatus: countBy(STATUSES, embed.map((i) => i.status)),
        trend: countByBucket(embed.map((i) => i.createdAt), window.buckets),
      },
      mine: {
        scope: isStaff ? 'assigned' : 'reported',
        total: mine.length,
        byStatus: countBy(STATUSES, mine.map((i) => i.status)),
        highOpen: openMine.filter((i) => i.priority === 'high').length,
        oldestOpenDays: openMine.length
          ? Math.floor(
              (now.getTime() - Math.min(...openMine.map((i) => i.createdAt.getTime()))) /
                86_400_000,
            )
          : null,
        following,
      },
      // FR-12.11 - the dashboard only shows a name, so contact details are dropped here even for staff.
      recent: recent.map((issue) => {
        const shaped = shapeIssue(issue, user.role);
        if (!shaped.externalReporter) return shaped;
        const { email: _e, phone: _p, externalUserId: _x, ...name } = shaped.externalReporter;
        return { ...shaped, externalReporter: name };
      }),
    });
  }),
);
