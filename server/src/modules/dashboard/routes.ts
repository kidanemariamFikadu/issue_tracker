import { Router } from 'express';
import { prisma } from '../../prisma.js';
import { handler } from '../../lib/http.js';
import { currentUser } from '../../middleware/auth.js';
import { buildIssueWhere, issueListSelect, shapeIssue } from '../issues/service.js';

export const dashboardRouter = Router();

/**
 * FR-6.1 / FR-6.2 - the landing dashboard. Scoped to what the viewer may see,
 * so a reporter's counts match the list they can actually open.
 */
dashboardRouter.get(
  '/',
  handler(async (req, res) => {
    const user = currentUser(req);
    const visible = await buildIssueWhere(user, {});

    const since = new Date(Date.now() - 7 * 86_400_000);
    const lastSevenDays = { AND: [visible, { createdAt: { gte: since } }] };

    const [total, byStatus, recent] = await Promise.all([
      // FR-6.1 - issues created in the last 7 days.
      prisma.issueReport.count({ where: lastSevenDays }),
      // ...and their counts by current status.
      prisma.issueReport.groupBy({
        by: ['status'],
        where: lastSevenDays,
        _count: { _all: true },
      }),
      // FR-6.2 - the 5 most recently created issues.
      prisma.issueReport.findMany({
        where: visible,
        select: issueListSelect,
        orderBy: { createdAt: 'desc' },
        take: 5,
      }),
    ]);

    const counts = { open: 0, in_progress: 0, resolved: 0, closed: 0 };
    for (const row of byStatus) counts[row.status] = row._count._all;

    res.json({
      window: { days: 7, since },
      createdLastSevenDays: total,
      byStatus: counts,
      // FR-12.11 - the same stripping the issue list does. Without this the
      // dashboard handed a staff reporter an external reporter's email, phone
      // and app user id, which the list beside it correctly withholds.
      recent: recent.map((issue) => shapeIssue(issue, user.role)),
    });
  }),
);
