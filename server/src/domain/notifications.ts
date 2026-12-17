import { prisma, notDeleted, type Tx } from '../prisma.js';
import { usersWhoCanViewIssue } from './visibility.js';

/**
 * FR-5.1 - in-app notification fan-out. One place decides who hears about what,
 * so the "never notified" column cannot drift between call sites.
 *
 *  Issue created    -> all admins                                          (never: the creator)
 *  Issue assigned   -> new assignee, previous assignee, creator, followers  (never: whoever assigned)
 *  Issue updated    -> assignee, creator, followers                         (never: whoever edited)
 *  Comment added    -> creator, assignee, followers, earlier commenters     (never: the author)
 *  Issue resolved   -> creator, followers                                   (never: whoever resolved)
 *  Issue reopened   -> assignee, creator, followers, all admins             (never: whoever reopened)
 *
 * In every row, only active users who can see the issue (domain/visibility.ts).
 */
export type NotificationType =
  | 'issue.created'
  | 'issue.assigned'
  | 'issue.updated'
  | 'comment.added'
  | 'issue.resolved'
  | 'issue.reopened';

export type NotifyContext = {
  issueId: string;
  /**
   * The user who performed the action; never notified of their own action.
   * Null when nobody with a tracker account did it — an external reporter
   * acting through the module (FR-12), or the scheduler.
   */
  actorId: string | null;
  actorName: string;
  /** Required for issue.assigned when the issue was previously assigned to someone else. */
  previousAssigneeId?: string | null;
  /** Free-form payload rendered by the client. */
  extra?: Record<string, unknown>;
};

type Audience = {
  creator?: boolean;
  assignee?: boolean;
  followers?: boolean;
  commenters?: boolean;
  admins?: boolean;
  newAssignee?: boolean;
  previousAssignee?: boolean;
};

const AUDIENCES: Record<NotificationType, Audience> = {
  'issue.created': { admins: true },
  'issue.assigned': { newAssignee: true, previousAssignee: true, creator: true, followers: true },
  'issue.updated': { assignee: true, creator: true, followers: true },
  // GAP-12: the creator is included here; the old build left them out.
  'comment.added': { creator: true, assignee: true, followers: true, commenters: true },
  'issue.resolved': { creator: true, followers: true },
  'issue.reopened': { assignee: true, creator: true, followers: true, admins: true },
};

export async function notify(
  type: NotificationType,
  ctx: NotifyContext,
  client: Tx = prisma,
): Promise<number> {
  const audience = AUDIENCES[type];

  const issue = await client.issueReport.findUnique({
    where: { id: ctx.issueId },
    select: {
      id: true,
      issueNumber: true,
      issue: true,
      status: true,
      priority: true,
      source: true,
      createdById: true,
      assignedTo: true,
      application: { select: { id: true, name: true } },
    },
  });
  if (!issue) return 0;

  const recipients = new Set<string>();
  const add = (id: string | null | undefined) => {
    if (id) recipients.add(id);
  };

  if (audience.creator) add(issue.createdById);
  if (audience.assignee || audience.newAssignee) add(issue.assignedTo);
  if (audience.previousAssignee) add(ctx.previousAssigneeId ?? null);

  if (audience.followers) {
    const followers = await client.issueFollower.findMany({
      where: { issueReportId: issue.id },
      select: { userId: true },
    });
    followers.forEach((f) => add(f.userId));
  }

  if (audience.commenters) {
    const commenters = await client.issueComment.findMany({
      where: { issueReportId: issue.id, ...notDeleted },
      select: { createdById: true },
      distinct: ['createdById'],
    });
    commenters.forEach((c) => add(c.createdById));
  }

  if (audience.admins) {
    const admins = await client.user.findMany({
      where: { role: 'admin', status: 'active', deletedAt: null },
      select: { id: true },
    });
    admins.forEach((a) => add(a.id));
  }

  // "Never notified": whoever performed the action. An external reporter has no
  // tracker account, so there is nobody to exclude and nobody to notify in-app
  // (FR-5.1); their app is told through a webhook instead (FR-12.10).
  if (ctx.actorId) recipients.delete(ctx.actorId);
  if (recipients.size === 0) return 0;

  // Inactive accounts do not accumulate notifications.
  const activeUsers = await client.user.findMany({
    where: { id: { in: [...recipients] }, status: 'active', deletedAt: null },
    select: { id: true, role: true },
  });
  /**
   * FR-2.6 / Q2 - nobody is told about an issue they cannot see: a follower or
   * earlier commenter who has since been detached from the application, or a
   * creator whose issue was moved. The rule is visibility.ts, not a copy of it.
   */
  const active = await usersWhoCanViewIssue(activeUsers, issue.id, client);
  if (active.length === 0) return 0;

  /**
   * FR-3.6 - an internal note on a module-filed issue must not leak its text
   * into a notification, whoever receives it.
   */
  const extra: Record<string, unknown> = { ...ctx.extra };
  if (typeof extra.commentId === 'string' && issue.source === 'embed') {
    const c = await client.issueComment.findUnique({
      where: { id: extra.commentId },
      select: { visibleToReporter: true },
    });
    if (!c?.visibleToReporter) delete extra.excerpt;
  }

  const data = {
    issueId: issue.id,
    issueNumber: issue.issueNumber,
    title: issue.issue,
    application: issue.application.name,
    status: issue.status,
    priority: issue.priority,
    actorId: ctx.actorId,
    actorName: ctx.actorName,
    ...extra,
  };

  await client.notification.createMany({
    data: active.map((u) => ({ type, notifiableId: u.id, data })),
  });

  return active.length;
}
