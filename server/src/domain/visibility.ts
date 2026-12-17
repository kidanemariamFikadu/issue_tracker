import type { Prisma } from '@prisma/client';
import { prisma, notDeleted, type Tx } from '../prisma.js';
import type { AuthUser } from '../middleware/auth.js';
import { can } from './permissions.js';

/** Who is looking: a signed-in user, or a notification recipient (FR-5.1). */
type Viewer = Pick<AuthUser, 'id' | 'role'>;

/**
 * Q2 / Chapter 2 - a reporter sees their own issues plus issues for the
 * applications they are attached to. Developers and admins see all issues.
 *
 * Returned as a Prisma filter so the rule is applied in the database for both
 * the list and the single-record read; there is no second, looser path.
 */
export async function issueVisibilityFilter(
  user: Viewer,
  client: Tx = prisma,
): Promise<Prisma.IssueReportWhereInput> {
  if (user.role === 'admin' || user.role === 'dev') {
    return { ...notDeleted };
  }

  const attached = await client.applicationUser.findMany({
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
export async function canViewIssue(
  user: Viewer,
  issueId: string,
  client: Tx = prisma,
): Promise<boolean> {
  const filter = await issueVisibilityFilter(user, client);
  const found = await client.issueReport.findFirst({
    where: { AND: [{ id: issueId }, filter] },
    select: { id: true },
  });
  return found !== null;
}

/**
 * FR-2.6 / FR-5.1 - which of these users may read the issue, by the same rule.
 * Used to keep notifications and follows away from people who cannot see it.
 */
export async function usersWhoCanViewIssue<T extends Viewer>(
  users: T[],
  issueId: string,
  client: Tx = prisma,
): Promise<T[]> {
  const allowed: T[] = [];
  for (const user of users) {
    if (await canViewIssue(user, issueId, client)) allowed.push(user);
  }
  return allowed;
}

/**
 * The subset of `issueIds` this viewer may read. Ids of deleted or missing
 * issues are simply absent.
 */
export async function visibleIssueIds(
  user: Viewer,
  issueIds: string[],
  client: Tx = prisma,
): Promise<Set<string>> {
  if (issueIds.length === 0) return new Set();
  const filter = await issueVisibilityFilter(user, client);
  const rows = await client.issueReport.findMany({
    where: { AND: [{ id: { in: issueIds } }, filter] },
    select: { id: true },
  });
  return new Set(rows.map((r) => r.id));
}

/**
 * FR-3.6 - which comments a viewer may read. Staff (issue.view.all) read the
 * whole thread. Anyone else is, on a module-filed issue, a stand-in for the
 * reporter and sees only comments marked visible to the reporter; internal
 * staff notes stay hidden. Everyone always reads what they wrote themselves
 * (FR-3.1), which does not make it visible to anyone else, the external
 * reporter included. Issues filed by staff have no such split.
 */
export function commentVisibilityFilter(user: AuthUser): Prisma.IssueCommentWhereInput {
  if (can(user.role, 'issue.view.all')) return {};
  return {
    OR: [
      { issue: { source: { not: 'embed' } } },
      { visibleToReporter: true },
      { createdById: user.id },
    ],
  };
}
