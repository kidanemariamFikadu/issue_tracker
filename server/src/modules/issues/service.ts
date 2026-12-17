import type { Prisma, Role } from '@prisma/client';
import { prisma, notDeleted } from '../../prisma.js';
import type { AuthUser } from '../../middleware/auth.js';
import { can } from '../../domain/permissions.js';
import { commentVisibilityFilter, issueVisibilityFilter } from '../../domain/visibility.js';
import { parseIssueNumber } from '../../domain/issue-number.js';
import { similarityWords } from '../../domain/similar-words.js';
import { forbidden } from '../../lib/errors.js';
import type { ListIssuesQuery } from './schemas.js';

/**
 * One place builds the issue-list query, so the list, the CSV export and the
 * count cannot drift apart (GAP-5 in the engineering backlog).
 */
export async function buildIssueWhere(
  user: AuthUser,
  q: Partial<ListIssuesQuery>,
): Promise<Prisma.IssueReportWhereInput> {
  const clauses: Prisma.IssueReportWhereInput[] = [
    // FR-8.5 - an admin asking for the deleted list gets exactly that; every
    // other caller and every other view stays on live issues only (NFR-5).
    q.deleted && can(user.role, 'issue.delete')
      ? { deletedAt: { not: null } }
      : await issueVisibilityFilter(user),
  ];

  if (q.applicationId) clauses.push({ applicationId: q.applicationId });
  if (q.categoryId) clauses.push({ categoryId: q.categoryId });
  if (q.priority) clauses.push({ priority: q.priority });
  if (q.status) {
    clauses.push({ status: q.status === 'done' ? { in: ['resolved', 'closed'] } : q.status });
  }
  if (q.createdFrom) clauses.push({ createdAt: { gte: new Date(`${q.createdFrom}T00:00:00Z`) } });
  if (q.createdTo) {
    clauses.push({ createdAt: { lt: new Date(Date.parse(`${q.createdTo}T00:00:00Z`) + 86_400_000) } });
  }
  if (q.assignedTo) clauses.push({ assignedTo: q.assignedTo });

  // FR-4.2 - filter by source, and open one external reporter's whole history.
  if (q.source) clauses.push({ source: q.source });
  if (q.sourceApplicationId) {
    clauses.push({ source: 'embed', applicationId: q.sourceApplicationId });
  }
  if (q.externalReporterId) {
    // FR-4.2 / FR-12.11 - one reporter's history is for developers and admins;
    // the filter would otherwise let anyone probe for who has filed what.
    if (!can(user.role, 'issue.view.all')) throw forbidden('That filter is not available to your role.');
    clauses.push({ externalReporterId: q.externalReporterId });
  }

  // FR-4.3 - quick toggles.
  if (q.mine) clauses.push({ createdById: user.id });
  if (q.assignedToMe) clauses.push({ assignedTo: user.id });

  // FR-4.1 - free-text search over issue number, title, description and comments.
  if (q.search) {
    const term = q.search;
    const numeric = parseIssueNumber(term);
    const staff = can(user.role, 'issue.view.all');
    clauses.push({
      OR: [
        { issueNumber: { contains: term, mode: 'insensitive' } },
        ...(numeric != null
          ? [{ issueNumber: { equals: `IR-${String(numeric).padStart(5, '0')}` } }]
          : []),
        { issue: { contains: term, mode: 'insensitive' } },
        { description: { contains: term, mode: 'insensitive' } },
        { stepsToReproduce: { contains: term, mode: 'insensitive' } },
        { expectedActual: { contains: term, mode: 'insensitive' } },
        // FR-3.6 - a non-staff viewer can only match text they could read.
        {
          comments: {
            some: {
              comment: { contains: term, mode: 'insensitive' },
              ...notDeleted,
              AND: [commentVisibilityFilter(user)],
            },
          },
        },
        /**
         * FR-4.1 - on a module-filed issue, the external reporter's own details
         * are searchable too, so support can find "every report from this
         * phone number" without knowing the issue number. FR-12.11 - only for
         * staff, otherwise a search would reveal the hidden contact details.
         */
        ...(staff
          ? [
              {
                externalReporter: {
                  OR: [
                    { name: { contains: term, mode: 'insensitive' as const } },
                    { email: { contains: term, mode: 'insensitive' as const } },
                    { phone: { contains: term } },
                    { externalUserId: { contains: term } },
                  ],
                },
              },
            ]
          : []),
      ],
    });
  }

  return { AND: clauses };
}

export function issueOrderBy(
  sort: ListIssuesQuery['sort'],
  direction: ListIssuesQuery['direction'],
): Prisma.IssueReportOrderByWithRelationInput[] {
  const dir = direction;
  switch (sort) {
    case 'application':
      return [{ application: { name: dir } }, { createdAt: 'desc' }];
    case 'assignee':
      return [{ assignee: { name: dir } }, { createdAt: 'desc' }];
    case 'category':
      return [{ category: { name: dir } }, { createdAt: 'desc' }];
    case 'source':
      return [{ source: dir }, { createdAt: 'desc' }];
    case 'issueNumber':
      // The number is zero-padded to a fixed width, so lexical order is numeric order.
      return [{ issueNumber: dir }];
    default:
      return [{ [sort]: dir } as Prisma.IssueReportOrderByWithRelationInput, { id: 'desc' }];
  }
}

/**
 * The shape the list and detail views render, for this viewer. GAP-4 / FR-3.6 -
 * the comment count covers live comments the viewer may read, nothing else.
 */
export function issueListSelect(user: AuthUser) {
  return {
    ...listFields,
    _count: {
      select: {
        comments: { where: { ...notDeleted, AND: [commentVisibilityFilter(user)] } },
        attachments: true,
      },
    },
  } satisfies Prisma.IssueReportSelect;
}

const listFields = {
  id: true,
  issueNumber: true,
  issue: true,
  status: true,
  priority: true,
  createdAt: true,
  updatedAt: true,
  resolvedAt: true,
  duplicateOfId: true,
  closeReason: true,
  application: { select: { id: true, name: true } },
  category: { select: { id: true, name: true } },
  creator: { select: { id: true, name: true } },
  assignee: { select: { id: true, name: true } },
  resolver: { select: { id: true, name: true } },
  // FR-4.2 / FR-12.11 - contact details are stripped for staff reporters by
  // `shapeIssue` below; the query fetches them once for whoever may see them.
  source: true,
  externalReporter: {
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      externalUserId: true,
      application: { select: { id: true, name: true } },
    },
  },
} satisfies Prisma.IssueReportSelect;

export function issueDetailSelect(user: AuthUser) {
  return {
    ...issueListSelect(user),
    ...detailFields,
    // GAP-4 - deleted duplicates are left out for all but those who may see
    // deleted issues (FR-8.5); `shapeIssue` does the same for the original.
    duplicates: {
      ...(can(user.role, 'issue.delete') ? {} : { where: notDeleted }),
      select: { id: true, issueNumber: true, issue: true, deletedAt: true },
    },
  } satisfies Prisma.IssueReportSelect;
}

const detailFields = {
  description: true,
  stepsToReproduce: true,
  expectedActual: true,
  closedAt: true,
  attachmentsPurgedAt: true,
  // FR-12.6 - what the host app sent; staff only, see `shapeIssue`.
  clientContext: true,
  agent: {
    select: { id: true, lershaId: true, firstName: true, middleName: true, lastName: true, phone: true },
  },
  original: { select: { id: true, issueNumber: true, issue: true, status: true, deletedAt: true } },
  attachments: {
    select: {
      id: true,
      originalName: true,
      mimeType: true,
      sizeBytes: true,
      purgedAt: true,
      createdAt: true,
    },
    orderBy: { createdAt: 'asc' },
  },
  followers: { select: { userId: true } },
} satisfies Prisma.IssueReportSelect;

/**
 * FR-1.6 - up to 5 open issues with a similar title for the same application,
 * shown before the reporter submits.
 */
export async function similarIssues(params: {
  user: AuthUser;
  applicationId: number;
  title: string;
  excludeId?: string;
}) {
  const words = similarityWords(params.title);
  if (words.length === 0) return [];

  const visibility = await issueVisibilityFilter(params.user);

  return prisma.issueReport.findMany({
    where: {
      AND: [
        visibility,
        { applicationId: params.applicationId },
        { status: { in: ['open', 'in_progress'] } },
        ...(params.excludeId ? [{ id: { not: params.excludeId } }] : []),
        { OR: words.map((w) => ({ issue: { contains: w, mode: 'insensitive' as const } })) },
      ],
    },
    select: {
      id: true,
      issueNumber: true,
      issue: true,
      status: true,
      createdAt: true,
      creator: { select: { id: true, name: true } },
    },
    orderBy: { createdAt: 'desc' },
    take: 5,
  });
}

/**
 * FR-12.11 - an external reporter's email and phone are shown only to
 * developers and admins. A staff reporter who can see a module-filed issue
 * under Q2 sees the name and source app, and nothing else. The app context
 * (FR-12.6) is likewise for those who work the issue (issue.view.all).
 *
 * GAP-4 - a link to a deleted issue is shown only to those who may see deleted
 * issues (FR-8.5), and marked as such.
 *
 * Applied to every issue leaving the API, so a new endpoint cannot forget it.
 */
export function shapeIssue<
  T extends {
    externalReporter?: ExternalReporterShape | null;
    agent?: { phone?: string | null } | null;
    original?: LinkedIssue | null;
    duplicates?: LinkedIssue[];
    clientContext?: unknown;
  },
>(issue: T, role: Role): T {
  const shaped: T = { ...issue };
  const seesDeleted = can(role, 'issue.delete');
  const marked = ({ deletedAt, ...link }: LinkedIssue) => ({ ...link, isDeleted: Boolean(deletedAt) });
  const readable = (link: LinkedIssue) => seesDeleted || !link.deletedAt;

  if (issue.original) {
    shaped.original = (readable(issue.original) ? marked(issue.original) : null) as T['original'];
  }
  if (issue.duplicates) {
    shaped.duplicates = issue.duplicates.filter(readable).map(marked) as T['duplicates'];
  }

  if (can(role, 'issue.view.all')) return shaped;

  if (issue.externalReporter) {
    const { email: _email, phone: _phone, externalUserId: _id, ...rest } = issue.externalReporter;
    shaped.externalReporter = rest as ExternalReporterShape;
  }
  delete shaped.clientContext;
  // A reporter has no need for the agent's phone number, nor for the titles of
  // issues they may not otherwise be able to see.
  if (issue.agent) {
    const { phone: _p, ...agent } = issue.agent;
    shaped.agent = agent as T['agent'];
  }
  const bare = (link: LinkedIssue) => ({ id: link.id, issueNumber: link.issueNumber });
  if (shaped.original) shaped.original = bare(shaped.original) as T['original'];
  if (shaped.duplicates) shaped.duplicates = shaped.duplicates.map(bare) as T['duplicates'];
  return shaped;
}

type LinkedIssue = { id: string; issueNumber: string; deletedAt?: Date | null };

type ExternalReporterShape = {
  id: string;
  name: string;
  email?: string | null;
  phone?: string | null;
  externalUserId?: string;
  application?: { id: number; name: string };
};

/**
 * NFR-5 - record a change to status, priority, assignee, category or application,
 * and a reporter's edits to the text and attachments (FR-1.5). The flow reports
 * read only the `status` and `assignee` fields.
 */
export async function recordEvents(
  client: Prisma.TransactionClient,
  issueReportId: string,
  actorId: string,
  changes: { field: string; oldValue: string | null; newValue: string | null }[],
) {
  const real = changes.filter((c) => c.oldValue !== c.newValue);
  if (real.length === 0) return;
  await client.issueEvent.createMany({
    data: real.map((c) => ({ issueReportId, actorId, ...c })),
  });
}
