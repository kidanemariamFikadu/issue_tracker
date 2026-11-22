import type { Prisma } from '@prisma/client';
import { prisma, notDeleted } from '../prisma.js';
import type { AuthUser } from '../middleware/auth.js';
import { can } from './permissions.js';

/**
 * Q2 / Chapter 2 - a reporter sees their own issues plus issues for the
 * applications they are attached to. Developers and admins see all issues.
 *
 * Returned as a Prisma filter so the rule is applied in the database for both
 * the list and the single-record read; there is no second, looser path.
 */
export async function issueVisibilityFilter(user: AuthUser): Promise<Prisma.IssueReportWhereInput> {
  if (user.role === 'admin' || user.role === 'dev') {
    return { ...notDeleted };
  }

  const attached = await prisma.applicationUser.findMany({
    where: { userId: user.id },
    select: { applicationId: true },
  });

  return {
    ...notDeleted,
    OR: [
      { createdById: user.id },
      ...(attached.length
        ? [{ applicationId: { in: attached.map((a) => a.applicationId) } }]
        : []),
    ],
  };
}

/** True when this user is allowed to read the given issue. */
export async function canViewIssue(user: AuthUser, issueId: string): Promise<boolean> {
  const filter = await issueVisibilityFilter(user);
  const found = await prisma.issueReport.findFirst({
    where: { AND: [{ id: issueId }, filter] },
    select: { id: true },
  });
  return found !== null;
}

/**
 * FR-3.6 - which comments a viewer may read. Staff (issue.view.all) read the
 * whole thread. Anyone else is, on a module-filed issue, a stand-in for the
 * reporter and sees only comments marked visible to the reporter; internal
 * staff notes stay hidden. Issues filed by staff have no such split.
 */
export function commentVisibilityFilter(user: AuthUser): Prisma.IssueCommentWhereInput {
  if (can(user.role, 'issue.view.all')) return {};
  return {
    OR: [{ issue: { source: { not: 'embed' } } }, { visibleToReporter: true }],
  };
}
