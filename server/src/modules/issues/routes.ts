import { Router } from 'express';
import { z } from 'zod';
import { prisma, notDeleted } from '../../prisma.js';
import { handler, paginated, csvRow } from '../../lib/http.js';
import { badRequest, forbidden, notFound, unprocessable } from '../../lib/errors.js';
import { currentUser, requirePermission, type AuthUser } from '../../middleware/auth.js';
import { uploadFiles } from '../../middleware/upload.js';
import { canViewIssue, issueVisibilityFilter } from '../../domain/visibility.js';
import { isReporterEvent } from './history.js';
import { nextIssueNumber } from '../../domain/issue-number.js';
import { notify } from '../../domain/notifications.js';
import { queueWebhook, type WebhookEvent } from '../../domain/webhooks.js';
import { storeFile, deleteStoredFile, MAX_FILES, type StoredFile } from '../../domain/uploads.js';
import { planBulkChange } from '../../domain/bulk-plan.js';
import { ASSIGNABLE_ROLES, can, checkReportEdit } from '../../domain/permissions.js';
import {
  availableTransitions,
  canTransition,
  checkCloseReason,
  REOPEN_WINDOW_DAYS,
  STATUS_LABELS,
} from '../../domain/lifecycle.js';
import {
  assignSchema,
  bulkTriageSchema,
  createIssueSchema,
  duplicateSchema,
  listIssuesSchema,
  statusSchema,
  triageSchema,
  updateIssueSchema,
} from './schemas.js';
import {
  buildIssueWhere,
  issueDetailSelect,
  issueListSelect,
  issueOrderBy,
  recordEvents,
  shapeIssue,
  similarIssues,
} from './service.js';

export const issuesRouter = Router();

const PRIORITY_LABELS = { not_set: 'Not set', low: 'Low', medium: 'Medium', high: 'High' } as const;

/** GET /api/issues - FR-4.1 .. FR-4.4 */
issuesRouter.get(
  '/',
  handler(async (req, res) => {
    const user = currentUser(req);
    const query = listIssuesSchema.parse(req.query);

    // FR-4.3 - "Assigned to me" is a developer toggle.
    if (query.assignedToMe && !can(user.role, 'issue.filter.assigned')) {
      throw forbidden('That filter is not available to your role.');
    }

    // FR-8.5 - only an admin may look at the deleted issues.
    if (query.deleted && !can(user.role, 'issue.delete')) {
      throw forbidden('Only an administrator can view deleted issues.');
    }

    const where = await buildIssueWhere(user, query);
    const [total, data] = await Promise.all([
      prisma.issueReport.count({ where }),
      prisma.issueReport.findMany({
        where,
        select: issueListSelect(user),
        orderBy: issueOrderBy(query.sort, query.direction),
        skip: (query.page - 1) * query.perPage,
        take: query.perPage,
      }),
    ]);

    // FR-12.11 - strip reporter contact details for anyone who may not see them.
    // The board view needs to know where a card may be dropped. This is a hint
    // for the UI only; PATCH /:id/status re-checks every move (FR-2.5).
    const withMoves = data.map((issue) => ({
      ...shapeIssue(issue, user.role),
      availableTransitions: availableTransitions({
        from: issue.status,
        actor: { kind: 'user', role: user.role, userId: user.id },
        issue: {
          createdById: issue.creator?.id ?? null,
          externalReporterId: issue.externalReporter?.id ?? null,
          resolvedAt: issue.resolvedAt,
        },
      }),
    }));
    res.json(paginated(withMoves, total, query.page, query.perPage));
  }),
);

/**
 * GET /api/issues/export - FR-4.5, admin only. Exports the current filtered set
 * with every cell escaped against formula injection (GAP-11).
 */
issuesRouter.get(
  '/export',
  requirePermission('issue.export'),
  handler(async (req, res) => {
    const user = currentUser(req);
    const query = listIssuesSchema.parse(req.query);
    const where = await buildIssueWhere(user, query);

    const issues = await prisma.issueReport.findMany({
      where,
      orderBy: issueOrderBy(query.sort, query.direction),
      select: {
        issueNumber: true,
        issue: true,
        description: true,
        status: true,
        priority: true,
        createdAt: true,
        updatedAt: true,
        resolvedAt: true,
        source: true,
        application: { select: { name: true } },
        category: { select: { name: true } },
        creator: { select: { name: true } },
        externalReporter: { select: { name: true, externalUserId: true } },
        assignee: { select: { name: true } },
        resolver: { select: { name: true } },
      },
    });

    // FR-4.5 names "issue" in the column list; both the shareable number (G1)
    // and the title are carried, since neither alone identifies the record.
    const header = [
      'Issue',
      'Title',
      'Description',
      'Application',
      'Category',
      'Priority',
      'Status',
      'Created at',
      'Updated at',
      'Resolved at',
      // FR-4.5 (v1.3) - where it came from, and who filed it.
      'Source',
      'Created by',
      'Assigned to',
      'Resolved by',
    ];

    const body = issues.map((i) =>
      csvRow([
        i.issueNumber,
        i.issue,
        i.description,
        i.application.name,
        i.category?.name ?? '',
        PRIORITY_LABELS[i.priority],
        STATUS_LABELS[i.status],
        i.createdAt.toISOString(),
        i.updatedAt.toISOString(),
        i.resolvedAt?.toISOString() ?? '',
        i.source === 'embed' ? `App: ${i.application.name}` : 'Staff',
        // FR-4.5 - a module-filed issue carries the reporter's name and the id
        // their app knows them by, so support can trace it back.
        i.source === 'embed'
          ? `${i.externalReporter?.name ?? 'Unknown'} (${i.externalReporter?.externalUserId ?? '?'})`
          : (i.creator?.name ?? ''),
        i.assignee?.name ?? '',
        i.resolver?.name ?? '',
      ]),
    );

    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="issues-${stamp}.csv"`);
    // BOM so Excel reads UTF-8 names correctly.
    res.send(`﻿${[csvRow(header), ...body].join('\r\n')}\r\n`);
  }),
);

/** GET /api/issues/similar - FR-1.6 */
issuesRouter.get(
  '/similar',
  handler(async (req, res) => {
    const user = currentUser(req);
    const query = z
      .object({
        applicationId: z.coerce.number().int().positive(),
        title: z.string().trim().min(1).max(255),
        excludeId: z.string().uuid().optional(),
      })
      .parse(req.query);
    res.json({ data: await similarIssues({ user, ...query }) });
  }),
);

/** POST /api/issues - FR-1.1 .. FR-1.4 */
issuesRouter.post(
  '/',
  requirePermission('issue.create'),
  uploadFiles,
  handler(async (req, res) => {
    const user = currentUser(req);
    const body = createIssueSchema.parse(req.body);
    const files = (req.files as Express.Multer.File[] | undefined) ?? [];

    if (files.length > MAX_FILES) {
      throw unprocessable(`You can attach at most ${MAX_FILES} files.`);
    }

    await assertApplicationUsable(body.applicationId);
    // FR-1.1 - an inactive or unknown category cannot be chosen at intake (422).
    if (body.categoryId) await assertCategoryUsable(body.categoryId);

    // Reporters can only file against applications they are attached to (Q2).
    await assertReporterAttached(user, body.applicationId);

    // Validate and write every file before the transaction, so a rejected
    // upload never leaves a half-created issue behind.
    const stored: StoredFile[] = [];
    try {
      for (const file of files) stored.push(await storeFile(file, 'issues'));
    } catch (error) {
      await Promise.all(stored.map((s) => deleteStoredFile(s.path).catch(() => undefined)));
      throw error;
    }

    let created: { id: string; issueNumber: string };
    try {
      created = await prisma.$transaction(async (tx) => {
        // FR-1.3 - atomic counter inside the create transaction.
        const issueNumber = await nextIssueNumber(tx);
        const issue = await tx.issueReport.create({
          data: {
            issueNumber,
            applicationId: body.applicationId,
            categoryId: body.categoryId ?? null,
            issue: body.issue,
            description: body.description,
            stepsToReproduce: body.stepsToReproduce,
            expectedActual: body.expectedActual,
            status: 'open',
            priority: 'not_set',
            createdById: user.id,
            attachments: { createMany: { data: stored } },
            // The reporter follows their own issue, so later activity reaches them.
            followers: { create: { userId: user.id } },
          },
          select: { id: true, issueNumber: true },
        });
        await recordEvents(tx, issue.id, user.id, [
          { field: 'status', oldValue: null, newValue: 'open' },
        ]);
        return issue;
      });
    } catch (error) {
      await Promise.all(stored.map((s) => deleteStoredFile(s.path).catch(() => undefined)));
      throw error;
    }

    // FR-1.4 - all administrators are notified; the creator is not.
    await notify('issue.created', {
      issueId: created.id,
      actorId: user.id,
      actorName: user.name,
    });

    const issue = await prisma.issueReport.findUniqueOrThrow({
      where: { id: created.id },
      select: issueDetailSelect(user),
    });
    res.status(201).json(decorate(issue, user));
  }),
);

/** GET /api/issues/:id - FR-3.3 */
issuesRouter.get(
  '/:id',
  handler(async (req, res) => {
    const user = currentUser(req);
    const filter = await issueVisibilityFilter(user);
    const issue = await prisma.issueReport.findFirst({
      where: { AND: [{ id: req.params.id! }, filter] },
      select: issueDetailSelect(user),
    });

    if (!issue) {
      // FR-8.5 - an admin can still open a deleted issue, to read it or restore
      // it. Everyone else is told it does not exist, as NFR-5 intends.
      if (can(user.role, 'issue.delete')) {
        const removed = await prisma.issueReport.findFirst({
          where: { id: req.params.id!, deletedAt: { not: null } },
          select: issueDetailSelect(user),
        });
        if (removed) {
          res.json({ ...decorate(removed, user), isDeleted: true });
          return;
        }
      }
      throw notFound('That issue does not exist, or you cannot see it.');
    }

    res.json({ ...decorate(issue, user), isDeleted: false });
  }),
);

/** GET /api/issues/:id/events - NFR-5, the change history. */
issuesRouter.get(
  '/:id/events',
  handler(async (req, res) => {
    const user = currentUser(req);

    // FR-8.5 - an admin reviewing a deleted issue still sees its history,
    // which is where the deletion itself is recorded.
    const visible =
      (await canViewIssue(user, req.params.id!)) ||
      (can(user.role, 'issue.delete') &&
        (await prisma.issueReport.count({
          where: { id: req.params.id!, deletedAt: { not: null } },
        })) > 0);

    if (!visible) throw notFound('That issue does not exist, or you cannot see it.');

    const [events, issue] = await Promise.all([
      prisma.issueEvent.findMany({
        where: { issueReportId: req.params.id! },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          actorId: true,
          field: true,
          oldValue: true,
          newValue: true,
          createdAt: true,
          actor: { select: { id: true, name: true, status: true } },
        },
      }),
      prisma.issueReport.findUnique({
        where: { id: req.params.id! },
        select: {
          source: true,
          externalReporter: { select: { name: true } },
          application: { select: { name: true } },
        },
      }),
    ]);

    // FR-3.3 - an assignee who has since been deactivated is still named, with
    // a note. This lookup is for the history only; the assignee pickers keep
    // offering active users alone. Only people who appear in this history.
    const assigneeIds = new Set<string>();
    for (const e of events) {
      if (e.field !== 'assignee') continue;
      for (const v of [e.oldValue, e.newValue]) if (v) assigneeIds.add(v);
    }
    const named = assigneeIds.size
      ? await prisma.user.findMany({
          where: { id: { in: [...assigneeIds] } },
          select: { id: true, name: true, status: true, deletedAt: true },
        })
      : [];
    const people = Object.fromEntries(
      named.map((u) => [u.id, { name: u.name, deactivated: u.status !== 'active' || u.deletedAt !== null }]),
    );

    res.json({
      data: events.map(({ actorId, actor, ...e }) => ({
        ...e,
        id: String(e.id),
        actor: actor ? { id: actor.id, name: actor.name, deactivated: actor.status !== 'active' } : null,
        // FR-3.3 / C2c - the module's filing and reopen have no actor; name the reporter and app.
        reporter:
          issue && isReporterEvent({ actorId, ...e }, issue.source) && issue.externalReporter
            ? { name: issue.externalReporter.name, app: issue.application.name }
            : null,
      })),
      people,
    });
  }),
);

/**
 * PATCH /api/issues/:id - FR-1.5, the person who filed an Open or In Progress
 * issue corrects it and adds or removes its attachments. This is the only route
 * that does either; who may use it is `checkReportEdit`.
 */
issuesRouter.patch(
  '/:id',
  requirePermission('issue.edit.own'),
  uploadFiles,
  handler(async (req, res) => {
    const user = currentUser(req);
    const body = updateIssueSchema.parse(req.body);
    const files = (req.files as Express.Multer.File[] | undefined) ?? [];

    const issue = await prisma.issueReport.findFirst({
      where: { AND: [{ id: req.params.id! }, await issueVisibilityFilter(user)] },
      include: { attachments: { select: { id: true, path: true, originalName: true } } },
    });
    if (!issue) throw notFound('That issue does not exist, or you cannot see it.');

    const allowed = checkReportEdit(user, issue);
    if (!allowed.ok) {
      throw allowed.why === 'not_yours' ? forbidden(allowed.reason) : unprocessable(allowed.reason);
    }

    const movingApplication =
      body.applicationId !== undefined && body.applicationId !== issue.applicationId;
    if (movingApplication) {
      assertApplicationMovable(issue);
      await assertApplicationUsable(body.applicationId!);
      // Q2 - moving an issue is filing against the new application.
      await assertReporterAttached(user, body.applicationId!);
    }

    // Only real changes are written and recorded. A multipart form sends line
    // breaks as CRLF, which on its own is not an edit.
    const texts = (
      [
        ['issue', 'title'],
        ['description', 'description'],
        ['stepsToReproduce', 'steps_to_reproduce'],
        ['expectedActual', 'expected_actual'],
      ] as const
    ).flatMap(([key, field]) => {
      const next = body[key];
      return next !== undefined && next !== unixLines(issue[key])
        ? [{ key, field, oldValue: issue[key], newValue: next }]
        : [];
    });

    const removeIds = body.removeAttachmentIds ?? [];
    const toRemove = issue.attachments.filter((a) => removeIds.includes(a.id));
    const remaining = issue.attachments.length - toRemove.length;
    if (remaining + files.length > MAX_FILES) {
      throw unprocessable(`An issue can hold at most ${MAX_FILES} attachments.`);
    }

    if (!movingApplication && !texts.length && !toRemove.length && !files.length) {
      res.json(await detail(issue.id, user));
      return;
    }

    const stored: StoredFile[] = [];
    try {
      for (const file of files) stored.push(await storeFile(file, 'issues'));
      await prisma.$transaction(async (tx) => {
        await tx.issueReport.update({
          where: { id: issue.id },
          data: {
            ...(movingApplication ? { applicationId: body.applicationId } : {}),
            ...Object.fromEntries(texts.map((t) => [t.key, t.newValue])),
            updatedById: user.id,
            ...(stored.length ? { attachments: { createMany: { data: stored } } } : {}),
          },
        });

        if (toRemove.length) {
          await tx.attachment.deleteMany({ where: { id: { in: toRemove.map((a) => a.id) } } });
        }

        await recordEvents(tx, issue.id, user.id, [
          ...(movingApplication
            ? [
                {
                  field: 'application',
                  oldValue: String(issue.applicationId),
                  newValue: String(body.applicationId),
                },
              ]
            : []),
          ...texts.map(({ field, oldValue, newValue }) => ({ field, oldValue, newValue })),
          ...toRemove.map((a) => ({ field: 'attachment_removed', oldValue: a.originalName, newValue: null })),
          ...stored.map((f) => ({ field: 'attachment_added', oldValue: null, newValue: f.originalName })),
        ]);
      });
    } catch (error) {
      await Promise.all(stored.map((s) => deleteStoredFile(s.path).catch(() => undefined)));
      throw error;
    }

    await Promise.all(toRemove.map((a) => deleteStoredFile(a.path).catch(() => undefined)));

    // FR-1.5 - notifies the assignee, the creator and followers, not the editor.
    await notify('issue.updated', { issueId: issue.id, actorId: user.id, actorName: user.name });

    res.json(await detail(issue.id, user));
  }),
);

const unixLines = (text: string) => text.replace(/\r\n/g, '\n').trim();

/** PATCH /api/issues/:id/triage - FR-2.1, developers and admins. */
issuesRouter.patch(
  '/:id/triage',
  requirePermission('issue.triage'),
  handler(async (req, res) => {
    const user = currentUser(req);
    const body = triageSchema.parse(req.body);
    const issue = await prisma.issueReport.findFirst({
      where: { id: req.params.id!, ...notDeleted },
    });
    if (!issue) throw notFound('That issue no longer exists.');

    /**
     * The panel resends every field, changed or not. Only a value that actually
     * changes is checked, so an issue whose application or category has since
     * been deactivated can still have its priority set.
     */
    const movingApplication =
      body.applicationId !== undefined && body.applicationId !== issue.applicationId;
    const movingCategory = body.categoryId !== undefined && body.categoryId !== issue.categoryId;

    if (movingApplication) {
      assertApplicationMovable(issue);
      await assertApplicationUsable(body.applicationId!);
    }
    if (movingCategory && body.categoryId) await assertCategoryUsable(body.categoryId);

    await prisma.$transaction(async (tx) => {
      await tx.issueReport.update({
        where: { id: issue.id },
        data: {
          ...(movingCategory ? { categoryId: body.categoryId } : {}),
          ...(movingApplication ? { applicationId: body.applicationId } : {}),
          ...(body.priority ? { priority: body.priority } : {}),
          updatedById: user.id,
        },
      });
      await recordEvents(tx, issue.id, user.id, [
        ...(body.priority
          ? [{ field: 'priority', oldValue: issue.priority, newValue: body.priority }]
          : []),
        ...(body.categoryId !== undefined
          ? [
              {
                field: 'category',
                oldValue: issue.categoryId == null ? null : String(issue.categoryId),
                newValue: body.categoryId == null ? null : String(body.categoryId),
              },
            ]
          : []),
        ...(body.applicationId
          ? [
              {
                field: 'application',
                oldValue: String(issue.applicationId),
                newValue: String(body.applicationId),
              },
            ]
          : []),
      ]);
    });

    await notify('issue.updated', { issueId: issue.id, actorId: user.id, actorName: user.name });
    res.json(await detail(issue.id, user));
  }),
);

/** PATCH /api/issues/:id/assign - FR-2.2, FR-2.3, admin only. */
issuesRouter.patch(
  '/:id/assign',
  requirePermission('issue.assign'),
  handler(async (req, res) => {
    const user = currentUser(req);
    const { assignedTo } = assignSchema.parse(req.body);
    const issue = await prisma.issueReport.findFirst({
      where: { id: req.params.id!, ...notDeleted },
    });
    if (!issue) throw notFound('That issue no longer exists.');

    // FR-2.2 - assignable while Open or In Progress.
    if (issue.status !== 'open' && issue.status !== 'in_progress') {
      throw unprocessable(
        `A ${STATUS_LABELS[issue.status].toLowerCase()} issue cannot be reassigned.`,
      );
    }

    if (assignedTo) {
      // FR-2.2 / Chapter 2 - any active admin or developer; inactive users do
      // not appear in assignee lists and cannot be assigned.
      const assignee = await prisma.user.findFirst({
        where: {
          id: assignedTo,
          status: 'active',
          deletedAt: null,
          role: { in: ASSIGNABLE_ROLES },
        },
        select: { id: true },
      });
      if (!assignee) {
        throw unprocessable('Issues can only be assigned to an active developer or administrator.');
      }
    }

    if (issue.assignedTo === assignedTo) {
      res.json(await detail(issue.id, user));
      return;
    }

    await prisma.$transaction(async (tx) => {
      await tx.issueReport.update({
        where: { id: issue.id },
        data: { assignedTo, updatedById: user.id },
      });
      await recordEvents(tx, issue.id, user.id, [
        { field: 'assignee', oldValue: issue.assignedTo, newValue: assignedTo },
      ]);
    });

    // FR-2.3 - new assignee, creator and followers; reassignment also notifies
    // the previous assignee. Never whoever assigned.
    await notify('issue.assigned', {
      issueId: issue.id,
      actorId: user.id,
      actorName: user.name,
      previousAssigneeId: issue.assignedTo,
    });

    res.json(await detail(issue.id, user));
  }),
);

/** PATCH /api/issues/:id/status - FR-2.4, FR-2.5 */
issuesRouter.patch(
  '/:id/status',
  handler(async (req, res) => {
    const user = currentUser(req);
    const body = statusSchema.parse(req.body);
    const issue = await prisma.issueReport.findFirst({
      where: { id: req.params.id!, ...notDeleted },
    });
    if (!issue) throw notFound('That issue no longer exists.');

    // Reporters can only act on an issue they can see at all.
    if (!(await canViewIssue(user, issue.id))) {
      throw notFound('That issue does not exist, or you cannot see it.');
    }

    // FR-2.5 - the lifecycle is the authority, checked here on the server.
    const check = canTransition({
      from: issue.status,
      to: body.status,
      actor: { kind: 'user', role: user.role, userId: user.id },
      issue: { createdById: issue.createdById, resolvedAt: issue.resolvedAt },
    });
    if (!check.ok) throw unprocessable(check.reason);

    // FR-2.8 / FR-2.6 - a close needs a reason, and "duplicate" needs the original.
    const reason = checkCloseReason({ from: issue.status, to: body.status, closeReason: body.closeReason });
    if (!reason.ok) throw body.closeReason ? unprocessable(reason.reason) : badRequest(reason.reason);

    const now = new Date();
    await prisma.$transaction(async (tx) => {
      await tx.issueReport.update({
        where: { id: issue.id },
        data: {
          status: body.status,
          updatedById: user.id,
          // FR-2.4 - Resolved stamps resolved_at and resolved_by; reopening clears both.
          ...(body.status === 'resolved' ? { resolvedAt: now, resolvedBy: user.id } : {}),
          ...(body.status === 'open' ? { resolvedAt: null, resolvedBy: null, closedAt: null } : {}),
          ...(body.status === 'closed'
            ? { closedAt: now, closeReason: body.closeReason ?? 'other' }
            : {}),
          ...(body.status === 'in_progress' ? { closedAt: null } : {}),
        },
      });
      await recordEvents(tx, issue.id, user.id, [
        { field: 'status', oldValue: issue.status, newValue: body.status },
      ]);
    });

    const type =
      body.status === 'resolved'
        ? 'issue.resolved'
        : body.status === 'open' && issue.status === 'resolved'
          ? 'issue.reopened'
          : 'issue.updated';

    await notify(type, { issueId: issue.id, actorId: user.id, actorName: user.name });

    // FR-12.10 - a module-filed issue tells its app instead of its reporter.
    const webhookEvent = webhookEventForStatus(issue.status, body.status);
    if (webhookEvent) await queueWebhook({ issueId: issue.id, event: webhookEvent });

    res.json(await detail(issue.id, user));
  }),
);

/** POST /api/issues/:id/duplicate - FR-2.6 */
issuesRouter.post(
  '/:id/duplicate',
  requirePermission('issue.close.duplicate'),
  handler(async (req, res) => {
    const user = currentUser(req);
    const { originalIssueNumber } = duplicateSchema.parse(req.body);

    const issue = await prisma.issueReport.findFirst({
      where: { id: req.params.id!, ...notDeleted },
    });
    if (!issue) throw notFound('That issue no longer exists.');
    if (issue.status === 'closed') throw unprocessable('That issue is already closed.');

    const normalised = /^IR-/i.test(originalIssueNumber.trim())
      ? originalIssueNumber.trim().toUpperCase()
      : `IR-${originalIssueNumber.trim().padStart(5, '0')}`;

    const original = await prisma.issueReport.findFirst({
      where: { issueNumber: normalised, ...notDeleted },
      select: { id: true, issueNumber: true },
    });
    if (!original) throw unprocessable(`No issue ${normalised} exists.`);
    if (original.id === issue.id) throw unprocessable('An issue cannot duplicate itself.');

    await prisma.$transaction(async (tx) => {
      await tx.issueReport.update({
        where: { id: issue.id },
        data: {
          status: 'closed',
          closeReason: 'duplicate',
          closedAt: new Date(),
          duplicateOfId: original.id,
          updatedById: user.id,
        },
      });
      /**
       * FR-2.6 / FR-3.5 - the duplicate's reporter follows the original.
       * Followers are tracker accounts, so this applies to a staff-filed
       * duplicate. An external reporter cannot follow another issue: they only
       * ever see their own (FR-12.7), and their app hears about their own
       * issue through a webhook instead (FR-12.10).
       *
       * Q2 - and only if they can see the original: following is reading, so a
       * reporter whose duplicate points at another application's issue does not
       * start hearing about it (FR-5.1 checks visibility too).
       */
      const reporter = issue.createdById
        ? await tx.user.findUnique({
            where: { id: issue.createdById },
            select: { id: true, role: true },
          })
        : null;
      if (reporter && (await canViewIssue(reporter, original.id, tx))) {
        await tx.issueFollower.upsert({
          where: {
            issueReportId_userId: { issueReportId: original.id, userId: reporter.id },
          },
          create: { issueReportId: original.id, userId: reporter.id },
          update: {},
        });
      }
      await recordEvents(tx, issue.id, user.id, [
        { field: 'status', oldValue: issue.status, newValue: 'closed' },
        { field: 'duplicate_of', oldValue: null, newValue: original.issueNumber },
      ]);
    });

    await notify('issue.updated', {
      issueId: issue.id,
      actorId: user.id,
      actorName: user.name,
      extra: { duplicateOf: original.issueNumber },
    });

    // FR-12.10 - closing as a duplicate is still a close.
    await queueWebhook({ issueId: issue.id, event: 'issue.closed' });

    res.json(await detail(issue.id, user));
  }),
);

/**
 * POST /api/issues/bulk - FR-2.9, bulk triage.
 *
 * Every issue is checked on its own against the lifecycle (FR-2.5), the
 * visibility rules and the per-field permissions. Whatever passes is applied;
 * whatever does not is reported back with a reason, so a partial result is
 * never silently partial. Each issue gets its own history entries and its own
 * notifications, exactly as a single change would.
 */
issuesRouter.post(
  '/bulk',
  requirePermission('issue.bulk'),
  handler(async (req, res) => {
    const user = currentUser(req);
    const body = bulkTriageSchema.parse(req.body);

    // FR-2.2 - assignment stays an admin action, even inside a bulk change.
    if (body.assignedTo !== undefined && !can(user.role, 'issue.assign')) {
      throw forbidden('Only an administrator can assign issues.');
    }

    if (body.categoryId) await assertCategoryUsable(body.categoryId);

    if (body.assignedTo) {
      const assignee = await prisma.user.findFirst({
        where: {
          id: body.assignedTo,
          status: 'active',
          deletedAt: null,
          role: { in: ASSIGNABLE_ROLES },
        },
        select: { id: true },
      });
      if (!assignee) {
        throw unprocessable('Issues can only be assigned to an active developer or administrator.');
      }
    }

    const visibility = await issueVisibilityFilter(user);
    const issues = await prisma.issueReport.findMany({
      where: { AND: [{ id: { in: body.issueIds } }, visibility] },
    });
    const found = new Map(issues.map((issue) => [issue.id, issue]));

    const applied: { id: string; issueNumber: string }[] = [];
    const skipped: { id: string; issueNumber: string | null; reason: string }[] = [];

    for (const id of body.issueIds) {
      const issue = found.get(id);
      if (!issue) {
        skipped.push({ id, issueNumber: null, reason: 'It no longer exists, or you cannot see it.' });
        continue;
      }

      // FR-2.9 - setting a value an issue already has is not a change.
      const plan = planBulkChange(issue, body);
      if (plan.noChange) {
        skipped.push({ id, issueNumber: issue.issueNumber, reason: 'No change: it already has these values.' });
        continue;
      }

      // FR-2.5 - the lifecycle decides, per issue, from its own current status.
      if (plan.status) {
        const check = canTransition({
          from: issue.status,
          to: body.status!,
          actor: { kind: 'user', role: user.role, userId: user.id },
          issue: { createdById: issue.createdById, resolvedAt: issue.resolvedAt },
        });
        // FR-2.8 / FR-2.6 - the same close-reason rule as a single change.
        const verdict = check.ok
          ? checkCloseReason({ from: issue.status, to: body.status!, closeReason: body.closeReason })
          : check;
        if (!verdict.ok) {
          skipped.push({ id, issueNumber: issue.issueNumber, reason: verdict.reason });
          continue;
        }
      }

      // FR-2.2 - a resolved or closed issue cannot be reassigned, judged by the status it will have.
      if (plan.assignmentBlocked) {
        skipped.push({
          id,
          issueNumber: issue.issueNumber,
          reason: `A ${STATUS_LABELS[plan.statusAfter].toLowerCase()} issue cannot be reassigned.`,
        });
        continue;
      }

      const now = new Date();
      const movingStatus = plan.status;
      const movingAssignee = plan.assignee;

      await prisma.$transaction(async (tx) => {
        await tx.issueReport.update({
          where: { id: issue.id },
          data: {
            ...(plan.priority ? { priority: body.priority } : {}),
            ...(plan.category ? { categoryId: body.categoryId } : {}),
            ...(movingAssignee ? { assignedTo: body.assignedTo ?? null } : {}),
            ...(movingStatus
              ? {
                  status: body.status!,
                  // FR-2.4 / FR-2.8 - the same stamps a single move would set.
                  ...(body.status === 'resolved' ? { resolvedAt: now, resolvedBy: user.id } : {}),
                  ...(body.status === 'open'
                    ? { resolvedAt: null, resolvedBy: null, closedAt: null, closeReason: null }
                    : {}),
                  ...(body.status === 'closed'
                    ? { closedAt: now, closeReason: body.closeReason ?? 'other' }
                    : {}),
                  ...(body.status === 'in_progress' ? { closedAt: null } : {}),
                }
              : {}),
            updatedById: user.id,
          },
        });

        await recordEvents(tx, issue.id, user.id, [
          ...(plan.priority
            ? [{ field: 'priority', oldValue: issue.priority, newValue: body.priority! }]
            : []),
          ...(plan.category
            ? [
                {
                  field: 'category',
                  oldValue: issue.categoryId == null ? null : String(issue.categoryId),
                  newValue: body.categoryId == null ? null : String(body.categoryId),
                },
              ]
            : []),
          ...(movingAssignee
            ? [{ field: 'assignee', oldValue: issue.assignedTo, newValue: body.assignedTo ?? null }]
            : []),
          ...(movingStatus
            ? [{ field: 'status', oldValue: issue.status, newValue: body.status! }]
            : []),
        ]);
      });

      // FR-5.1 - notify per issue, as a single change would.
      if (movingAssignee) {
        await notify('issue.assigned', {
          issueId: issue.id,
          actorId: user.id,
          actorName: user.name,
          previousAssigneeId: issue.assignedTo,
        });
      }
      if (movingStatus) {
        const type =
          body.status === 'resolved'
            ? 'issue.resolved'
            : body.status === 'open' && issue.status === 'resolved'
              ? 'issue.reopened'
              : 'issue.updated';
        await notify(type, { issueId: issue.id, actorId: user.id, actorName: user.name });
        // FR-12.10 - bulk changes tell the app too, one call per issue.
        const webhookEvent = webhookEventForStatus(issue.status, body.status!);
        if (webhookEvent) await queueWebhook({ issueId: issue.id, event: webhookEvent });
      } else if (!movingAssignee) {
        // Only priority or category changed (a no-change request was skipped above).
        await notify('issue.updated', {
          issueId: issue.id,
          actorId: user.id,
          actorName: user.name,
        });
      }

      applied.push({ id: issue.id, issueNumber: issue.issueNumber });
    }

    res.json({
      applied,
      skipped,
      summary: { requested: body.issueIds.length, applied: applied.length, skipped: skipped.length },
    });
  }),
);

/**
 * DELETE /api/issues/:id - FR-8.5, an admin deletes an issue.
 *
 * NFR-5 - a soft delete: the row stays, carrying who removed it and when, and
 * drops out of lists, counts, search and reports. The number is never reused
 * (FR-1.3), because the counter never goes backwards.
 */
issuesRouter.delete(
  '/:id',
  requirePermission('issue.delete'),
  handler(async (req, res) => {
    const user = currentUser(req);
    const issue = await prisma.issueReport.findFirst({
      where: { id: req.params.id!, ...notDeleted },
      select: { id: true, issueNumber: true },
    });
    if (!issue) throw notFound('That issue no longer exists.');

    await prisma.$transaction(async (tx) => {
      await tx.issueReport.update({
        where: { id: issue.id },
        data: { deletedAt: new Date(), deletedById: user.id },
      });
      await tx.issueEvent.create({
        data: {
          issueReportId: issue.id,
          actorId: user.id,
          field: 'deleted',
          oldValue: null,
          newValue: 'deleted',
        },
      });
    });

    res.json({ id: issue.id, issueNumber: issue.issueNumber, deleted: true });
  }),
);

/** POST /api/issues/:id/restore - FR-8.5, back to every view, unchanged. */
issuesRouter.post(
  '/:id/restore',
  requirePermission('issue.delete'),
  handler(async (req, res) => {
    const user = currentUser(req);
    const issue = await prisma.issueReport.findFirst({
      where: { id: req.params.id!, deletedAt: { not: null } },
      select: { id: true, issueNumber: true },
    });
    if (!issue) throw notFound('That issue is not in the deleted list.');

    await prisma.$transaction(async (tx) => {
      await tx.issueReport.update({
        where: { id: issue.id },
        data: { deletedAt: null, deletedById: null, updatedById: user.id },
      });
      await tx.issueEvent.create({
        data: {
          issueReportId: issue.id,
          actorId: user.id,
          field: 'restored',
          oldValue: 'deleted',
          newValue: null,
        },
      });
    });

    res.json({ ...(await detail(issue.id, user)), isDeleted: false });
  }),
);

/** PUT|DELETE /api/issues/:id/follow - FR-3.5 */
issuesRouter.put(
  '/:id/follow',
  requirePermission('issue.follow'),
  handler(async (req, res) => {
    const user = currentUser(req);
    if (!(await canViewIssue(user, req.params.id!))) {
      throw notFound('That issue does not exist, or you cannot see it.');
    }
    await prisma.issueFollower.upsert({
      where: { issueReportId_userId: { issueReportId: req.params.id!, userId: user.id } },
      create: { issueReportId: req.params.id!, userId: user.id },
      update: {},
    });
    res.json({ following: true });
  }),
);

issuesRouter.delete(
  '/:id/follow',
  requirePermission('issue.follow'),
  handler(async (req, res) => {
    const user = currentUser(req);
    await prisma.issueFollower.deleteMany({
      where: { issueReportId: req.params.id!, userId: user.id },
    });
    res.json({ following: false });
  }),
);

/* ------------------------------------------------------------------------- */

async function detail(id: string, user: ReturnType<typeof currentUser>) {
  const issue = await prisma.issueReport.findUniqueOrThrow({
    where: { id },
    select: issueDetailSelect(user),
  });
  return decorate(issue, user);
}

/**
 * Hands the client the transitions this actor may make and whether they follow
 * the issue. The UI renders from this; the server still re-checks every write.
 */
function decorate(
  issue: {
    id: string;
    status: 'open' | 'in_progress' | 'resolved' | 'closed';
    createdAt?: Date;
    resolvedAt: Date | null;
    /** Null on a module-filed issue, where an external reporter filed it. */
    creator: { id: string; name: string } | null;
    externalReporterId?: string | null;
    followers?: { userId: string }[];
  },
  user: ReturnType<typeof currentUser>,
) {
  const { followers, ...rest } = issue as typeof issue & Record<string, unknown>;
  return {
    // FR-12.11 - contact details only for those allowed to see them.
    ...shapeIssue(rest as Record<string, unknown>, user.role),
    isFollowing: (followers ?? []).some((f) => f.userId === user.id),
    isCreator: issue.creator?.id === user.id,
    // FR-1.5 - a hint for the edit screen; PATCH /:id checks again.
    canEdit: checkReportEdit(user, { createdById: issue.creator?.id ?? null, status: issue.status }).ok,
    availableTransitions: availableTransitions({
      from: issue.status,
      actor: { kind: 'user', role: user.role, userId: user.id },
      issue: {
        createdById: issue.creator?.id ?? null,
        externalReporterId: issue.externalReporterId ?? null,
        resolvedAt: issue.resolvedAt,
      },
    }),
    reopenWindowDays: REOPEN_WINDOW_DAYS,
  };
}

/**
 * FR-12.10 - which of the four webhook events, if any, a status move amounts to.
 * A move that is none of them (say Open to In Progress) tells the app nothing:
 * an end user does not need to hear that triage picked their report up.
 */
function webhookEventForStatus(
  from: 'open' | 'in_progress' | 'resolved' | 'closed',
  to: 'open' | 'in_progress' | 'resolved' | 'closed',
): WebhookEvent | null {
  if (to === 'resolved') return 'issue.resolved';
  if (to === 'closed') return 'issue.closed';
  if (to === 'open' && from === 'resolved') return 'issue.reopened';
  return null;
}

/**
 * FR-2.1 / FR-12.10 - an issue filed through the module stays with the app it
 * came from. Its external reporter belongs to that one application: moved, the
 * issue would be shown to another app's users and its webhooks aimed at the
 * wrong integration. Called only when the application really changes.
 */
function assertApplicationMovable(issue: { source: string }) {
  if (issue.source === 'embed') {
    throw unprocessable(
      'This issue was reported from inside an app, so it stays with that application.',
    );
  }
}

async function assertApplicationUsable(id: number) {
  const app = await prisma.application.findUnique({ where: { id }, select: { active: true } });
  if (!app) throw unprocessable('That application does not exist.');
  if (!app.active) throw unprocessable('That application is no longer accepting issues.');
}

/** Q2 - a reporter (role `user`) may only use applications they are attached to. */
async function assertReporterAttached(user: AuthUser, applicationId: number) {
  if (can(user.role, 'issue.view.all')) return; // staff are not limited to attached applications
  const attached = await prisma.applicationUser.findUnique({
    where: { applicationId_userId: { applicationId, userId: user.id } },
  });
  if (!attached) throw forbidden('You are not attached to that application.');
}

async function assertCategoryUsable(id: number) {
  const category = await prisma.category.findUnique({ where: { id }, select: { active: true } });
  if (!category?.active) throw unprocessable('That category is not available.');
}

