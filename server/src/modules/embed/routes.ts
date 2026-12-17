import { Router } from 'express';
import fs from 'node:fs';
import { z } from 'zod';
import { prisma, notDeleted } from '../../prisma.js';
import { handler, paginated } from '../../lib/http.js';
import { notFound, unprocessable } from '../../lib/errors.js';
import { uploadFiles } from '../../middleware/upload.js';
import { nextIssueNumber } from '../../domain/issue-number.js';
import { notify } from '../../domain/notifications.js';
import { deleteStoredFile, fileHeaders, resolveStoredPath, storeFile, MAX_FILES, type StoredFile } from '../../domain/uploads.js';
import { canTransition } from '../../domain/lifecycle.js';
import { parseIssueNumber } from '../../domain/issue-number.js';
import {
  authenticateEmbed,
  clientContextSchema,
  embedAppLimiter,
  embedCommentLimiter,
  embedIpLimiter,
  embedContext,
  embedCreateLimiter,
  embedPreflight,
  type EmbedContext,
} from './context.js';
import { renderModulePage, renderUnavailablePage } from './module-page.js';
import { selectLanguage, stringTable } from '../../domain/languages.js';
import { ensureFreshLanguages } from '../admin/language-store.js';

/**
 * FR-12.5 .. FR-12.9 - the module API.
 *
 * Every query is scoped to the calling reporter's own issues on the calling
 * app, and anything outside that returns 404 rather than 403 (NFR-9), so the
 * API never confirms that another user's issue exists.
 */
export const embedRouter = Router();

// FR-12.4 - preflights are answered here, before anything asks who is calling.
embedRouter.options('*', embedIpLimiter, embedPreflight);

/**
 * GET /api/embed/module?key=pk_… - FR-12.4, the hosted module page.
 *
 * Declared before the identity middleware: the page itself carries no user
 * data, and the token only arrives once it is running. What protects it is
 * `frame-ancestors`, built from the app's own allowed-origin list, so a site
 * that is not on that list cannot frame it at all.
 */
embedRouter.get(
  '/module',
  embedIpLimiter,
  handler(async (req, res) => {
    const publicKey = z
      .string()
      .trim()
      .min(1)
      .parse(req.query.key ?? req.header('x-app-key') ?? '');

    const integration = await prisma.appIntegration.findUnique({
      where: { publicKey },
      include: { application: { select: { active: true } } },
    });

    if (!integration || !integration.enabled || !integration.application.active) {
      // FR-12.12 - friendly and translated, in the language the browser asks for.
      await ensureFreshLanguages();
      const language = selectLanguage({
        requested: typeof req.query.lang === 'string' ? req.query.lang : null,
        acceptLanguage: req.header('accept-language'),
        allowUnreviewed: false,
      });
      const table = stringTable(false);
      res
        .status(404)
        .type('html')
        .send(renderUnavailablePage({ language, strings: table.strings, meta: table.meta }));
      return;
    }

    /**
     * FR-12.12 - `?preview=1` lets a reviewer see an unreviewed draft, which is
     * the only way the native-speaker check the PRD asks for can happen on a
     * phone. Real users never reach it: without the flag, production serves
     * only reviewed languages.
     */
    await ensureFreshLanguages(); // admin edits to translations (FR-12.12)
    const allowUnreviewed = req.query.preview === '1';
    const language = selectLanguage({
      requested: typeof req.query.lang === 'string' ? req.query.lang : null,
      acceptLanguage: req.header('accept-language'),
      allowUnreviewed,
    });
    const { strings, meta, ethiopic, gregorian } = stringTable(allowUnreviewed);

    const frameAncestors = integration.allowedOrigins.length
      ? integration.allowedOrigins.join(' ')
      : "'none'";

    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'none'",
        // The page is one document: its script and styles are inline.
        "script-src 'unsafe-inline'",
        "style-src 'unsafe-inline'",
        // Attachments are fetched as blobs and shown through object URLs.
        "img-src 'self' blob: data:",
        // A reporter can view their own video and PDF from a blob (FR-12.7).
        "media-src blob:",
        "frame-src blob:",
        "connect-src 'self'",
        "form-action 'none'",
        "base-uri 'none'",
        `frame-ancestors ${frameAncestors}`,
      ].join('; '),
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');

    res.setHeader('Content-Language', language);
    res.type('html').send(
      renderModulePage({ publicKey, apiBase: '/api/embed', language, strings, meta, ethiopic, gregorian }),
    );
  }),
);

// NFR-9 - the per-app cap follows authentication: only a signed request spends an app's budget.
embedRouter.use(embedIpLimiter, authenticateEmbed, embedAppLimiter);

/** What an external reporter is allowed to see of an issue (FR-12.7). */
const issueView = {
  id: true,
  issueNumber: true,
  issue: true,
  description: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  resolvedAt: true,
  closedAt: true,
} as const;

/** FR-12.5 - the module form: title and description; the rest is optional. */
const createSchema = z.object({
  issue: z
    .string()
    .trim()
    .min(3, 'Please give it a short title, at least 3 characters.')
    .max(255, 'Please keep the title under 255 characters.'),
  description: z.string().trim().min(3, 'Please describe what happened.'),
  stepsToReproduce: z.string().trim().optional(),
  expectedActual: z.string().trim().optional(),
  clientContext: z.union([clientContextSchema, z.string()]).optional(),
});

/** Multipart sends the context as a JSON string; JSON bodies send an object. */
function parseContext(value: unknown) {
  if (value == null || value === '') return undefined;
  const raw = typeof value === 'string' ? (JSON.parse(value) as unknown) : value;
  return clientContextSchema.parse(raw);
}

/** GET /api/embed/issues - FR-12.7, this reporter's own issues only. */
embedRouter.get(
  '/issues',
  handler(async (req, res) => {
    const ctx = embedContext(req);
    const query = z
      .object({
        status: z.enum(['open', 'in_progress', 'resolved', 'closed']).optional(),
        page: z.coerce.number().int().positive().default(1),
        perPage: z.coerce.number().int().min(1).max(50).default(10),
      })
      .parse(req.query);

    const where = {
      ...notDeleted,
      externalReporterId: ctx.reporter.id,
      applicationId: ctx.integration.applicationId,
      ...(query.status ? { status: query.status } : {}),
    };

    const [total, data] = await Promise.all([
      prisma.issueReport.count({ where }),
      prisma.issueReport.findMany({
        where,
        select: issueView,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.perPage,
        take: query.perPage,
      }),
    ]);

    res.json(paginated(data, total, query.page, query.perPage));
  }),
);

/**
 * GET /api/embed/unread - FR-12.10, what the badge is drawn from: the reporter's
 * issues with news for them, and when the latest of it happened. The tracker
 * keeps no record of what a reporter has opened; the module page remembers that
 * on the device and compares it with `activityAt`.
 */
embedRouter.get(
  '/unread',
  handler(async (req, res) => {
    const ctx = embedContext(req);
    const { since } = z.object({ since: z.coerce.date().optional() }).parse(req.query);
    const cutoff = since ?? new Date(0);

    const news = await reporterActivity(ctx, { since: cutoff });
    const issues = news.latest.size
      ? await prisma.issueReport.findMany({
          where: { id: { in: [...news.latest.keys()] } },
          select: issueView,
        })
      : [];

    res.json({
      since: cutoff,
      issuesWithNewComments: news.commented,
      issuesWithStatusChanges: news.moved,
      activity: issues
        .map(({ id, ...issue }) => ({ ...issue, activityAt: news.latest.get(id)! }))
        .sort((a, b) => b.activityAt.getTime() - a.activityAt.getTime()),
    });
  }),
);

/** POST /api/embed/issues - FR-12.5 / FR-12.6 */
embedRouter.post(
  '/issues',
  (req, res, next) => {
    // The create limiter keys on the reporter, so it runs after authentication.
    void embedCreateLimiter(req, res, next);
  },
  uploadFiles,
  handler(async (req, res) => {
    const ctx = embedContext(req);
    const body = createSchema.parse(req.body);
    const clientContext = parseContext(body.clientContext);
    const files = (req.files as Express.Multer.File[] | undefined) ?? [];

    if (files.length > MAX_FILES) {
      throw unprocessable(`You can attach at most ${MAX_FILES} files.`);
    }

    // FR-1.3 - if any attachment is rejected, no issue is created.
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
        const issueNumber = await nextIssueNumber(tx);
        const issue = await tx.issueReport.create({
          data: {
            issueNumber,
            applicationId: ctx.integration.applicationId,
            issue: body.issue,
            description: body.description,
            // FR-12.5 - optional in the module, so they are stored empty rather
            // than forced on an end user who has no idea what they mean.
            stepsToReproduce: body.stepsToReproduce ?? '',
            expectedActual: body.expectedActual ?? '',
            status: 'open',
            priority: 'not_set',
            source: 'embed',
            externalReporterId: ctx.reporter.id,
            clientContext: clientContext ?? undefined,
            attachments: { createMany: { data: stored } },
          },
          select: { id: true, issueNumber: true },
        });
        await tx.issueEvent.createMany({
          data: [{ issueReportId: issue.id, actorId: null, field: 'status', oldValue: null, newValue: 'open' }],
        });
        return issue;
      });
    } catch (error) {
      await Promise.all(stored.map((s) => deleteStoredFile(s.path).catch(() => undefined)));
      throw error;
    }

    // FR-12.5 - all admins are notified, as with any new issue (FR-1.4).
    await notify('issue.created', {
      issueId: created.id,
      // No tracker account performed this, so nobody is excluded as the actor.
      actorId: null,
      actorName: `${ctx.reporter.name} (${ctx.application.name})`,
    });

    const issue = await prisma.issueReport.findUniqueOrThrow({
      where: { id: created.id },
      select: issueView,
    });
    res.status(201).json(issue);
  }),
);

/** GET /api/embed/issues/:number - FR-12.7 / FR-12.8 */
embedRouter.get(
  '/issues/:number',
  handler(async (req, res) => {
    const ctx = embedContext(req);
    const issue = await findOwnIssue(ctx.reporter.id, req.params.number!);

    // FR-12.8 - only comments marked visible, plus the reporter's own replies.
    // Read before the thread, so anything arriving meanwhile still counts as unseen.
    const news = await reporterActivity(ctx, { issueId: issue.id });

    const comments = await prisma.issueComment.findMany({
      where: {
        issueReportId: issue.id,
        ...notDeleted,
        OR: [{ visibleToReporter: true }, { externalReporterId: ctx.reporter.id }],
      },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        comment: true,
        createdAt: true,
        editedAt: true,
        externalReporterId: true,
        author: { select: { name: true } },
        attachments: {
          select: { id: true, originalName: true, mimeType: true, sizeBytes: true, purgedAt: true },
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    const attachments = await prisma.attachment.findMany({
      where: { issueReportId: issue.id },
      select: { id: true, originalName: true, mimeType: true, sizeBytes: true, purgedAt: true },
      orderBy: { createdAt: 'asc' },
    });

    res.json({
      ...issue,
      /** FR-12.10 - the latest news on this issue; the page stores it as seen. */
      activityAt: news.latest.get(issue.id) ?? null,
      attachments,
      comments: comments.map((c) => ({
        id: c.id,
        comment: c.comment,
        createdAt: c.createdAt,
        editedAt: c.editedAt,
        mine: c.externalReporterId === ctx.reporter.id,
        // Staff are shown by name; FR-12.11 keeps everything else internal.
        authorName: c.externalReporterId ? ctx.reporter.name : (c.author?.name ?? 'Support'),
        attachments: c.attachments,
      })),
      // FR-12.9 - whether the reopen window is still open to them.
      canReopen: canTransition({
        from: issue.status,
        to: 'open',
        actor: { kind: 'external', externalReporterId: ctx.reporter.id },
        issue: { externalReporterId: ctx.reporter.id, resolvedAt: issue.resolvedAt },
      }).ok,
    });
  }),
);

/** POST /api/embed/issues/:number/comments - FR-12.8 */
embedRouter.post(
  '/issues/:number/comments',
  (req, res, next) => {
    // Keyed on the reporter, so it runs after authentication.
    void embedCommentLimiter(req, res, next);
  },
  uploadFiles,
  handler(async (req, res) => {
    const ctx = embedContext(req);
    const { comment } = z
      .object({ comment: z.string().trim().min(3, 'Please write at least 3 characters.').max(10_000) })
      .parse(req.body);

    const issue = await findOwnIssue(ctx.reporter.id, req.params.number!);
    const files = (req.files as Express.Multer.File[] | undefined) ?? [];
    if (files.length > MAX_FILES) throw unprocessable(`You can attach at most ${MAX_FILES} files.`);

    const stored: StoredFile[] = [];
    try {
      for (const file of files) stored.push(await storeFile(file, 'comments'));
    } catch (error) {
      await Promise.all(stored.map((s) => deleteStoredFile(s.path).catch(() => undefined)));
      throw error;
    }

    let row;
    try {
      row = await prisma.issueComment.create({
        data: {
          issueReportId: issue.id,
          comment,
          externalReporterId: ctx.reporter.id,
          // FR-3.6 - a reporter's own reply is always visible to them.
          visibleToReporter: true,
          attachments: { createMany: { data: stored } },
        },
        select: { id: true, comment: true, createdAt: true },
      });
    } catch (error) {
      await Promise.all(stored.map((s) => deleteStoredFile(s.path).catch(() => undefined)));
      throw error;
    }

    // FR-12.8 - their reply notifies staff exactly as FR-3.2 describes.
    await notify('comment.added', {
      issueId: issue.id,
      actorId: null,
      actorName: `${ctx.reporter.name} (${ctx.application.name})`,
      extra: { commentId: row.id, excerpt: comment.slice(0, 140), fromExternalReporter: true },
    });

    res.status(201).json({ ...row, mine: true, authorName: ctx.reporter.name });
  }),
);

/** POST /api/embed/issues/:number/reopen - FR-12.9 */
embedRouter.post(
  '/issues/:number/reopen',
  handler(async (req, res) => {
    const ctx = embedContext(req);
    const issue = await findOwnIssue(ctx.reporter.id, req.params.number!);

    // FR-12.9 - the same 14-day rule as any other reporter (FR-2.5).
    const check = canTransition({
      from: issue.status,
      to: 'open',
      actor: { kind: 'external', externalReporterId: ctx.reporter.id },
      issue: { externalReporterId: ctx.reporter.id, resolvedAt: issue.resolvedAt },
    });
    if (!check.ok) throw unprocessable(check.reason);

    await prisma.$transaction(async (tx) => {
      await tx.issueReport.update({
        where: { id: issue.id },
        data: { status: 'open', resolvedAt: null, resolvedBy: null, closedAt: null, closeReason: null },
      });
      await tx.issueEvent.create({
        data: {
          issueReportId: issue.id,
          actorId: null,
          field: 'status',
          oldValue: issue.status,
          newValue: 'open',
        },
      });
    });

    await notify('issue.reopened', {
      issueId: issue.id,
      actorId: null,
      actorName: `${ctx.reporter.name} (${ctx.application.name})`,
    });

    const updated = await prisma.issueReport.findUniqueOrThrow({
      where: { id: issue.id },
      select: issueView,
    });
    res.json(updated);
  }),
);

/** GET /api/embed/attachments/:id - NFR-3, scoped to the reporter's own issues. */
embedRouter.get(
  '/attachments/:id',
  handler(async (req, res) => {
    const ctx = embedContext(req);

    const attachment = await prisma.attachment.findFirst({
      where: {
        id: req.params.id!,
        issue: { externalReporterId: ctx.reporter.id, ...notDeleted },
      },
      select: { path: true, originalName: true, mimeType: true, purgedAt: true },
    });

    const commentAttachment = attachment
      ? null
      : await prisma.commentAttachment.findFirst({
          where: {
            id: req.params.id!,
            comment: {
              ...notDeleted,
              // Only on their own issue, and only on a comment they may read.
              issue: { externalReporterId: ctx.reporter.id, ...notDeleted },
              OR: [{ visibleToReporter: true }, { externalReporterId: ctx.reporter.id }],
            },
          },
          select: { path: true, originalName: true, mimeType: true, purgedAt: true },
        });

    const file = attachment ?? commentAttachment;
    if (!file) throw notFound('That file does not exist.');

    if (file.purgedAt) {
      res.status(410).json({
        error: { code: 'file_purged', message: 'File removed after retention period' },
      });
      return;
    }

    const absolute = resolveStoredPath(file.path);
    if (!fs.existsSync(absolute)) throw notFound('That file is missing.');

    // Same rules as the staff route: PDFs and logs download unless ?view=1 asks to view them.
    for (const [name, value] of Object.entries(fileHeaders(file.mimeType, file.originalName, req.query.view === '1'))) {
      res.setHeader(name, value);
    }
    fs.createReadStream(absolute).pipe(res);
  }),
);

/* ------------------------------------------------------------------------- */

/**
 * FR-12.10 - what counts as news to a reporter on their own issues: a staff
 * comment they may read (by when it was last written, so a note made visible
 * later counts), or a status change that was not theirs. Filing the report is
 * not news, and neither is their own reply or reopen.
 */
async function reporterActivity(
  ctx: EmbedContext,
  options: { since?: Date; issueId?: string },
) {
  const since = options.since ?? new Date(0);
  const issue = {
    ...notDeleted,
    externalReporterId: ctx.reporter.id,
    applicationId: ctx.integration.applicationId,
    ...(options.issueId ? { id: options.issueId } : {}),
  };

  const [comments, moves] = await Promise.all([
    prisma.issueComment.groupBy({
      by: ['issueReportId'],
      where: {
        ...notDeleted,
        visibleToReporter: true,
        externalReporterId: null,
        updatedAt: { gt: since },
        issue,
      },
      _max: { updatedAt: true },
    }),
    prisma.issueEvent.groupBy({
      by: ['issueReportId'],
      where: {
        field: 'status',
        // The creation event has no previous status.
        oldValue: { not: null },
        // The module's own reopen is the only move to Open that records no actor.
        OR: [{ actorId: { not: null } }, { newValue: { not: 'open' } }],
        createdAt: { gt: since },
        issue,
      },
      _max: { createdAt: true },
    }),
  ]);

  const latest = new Map<string, Date>();
  const note = (id: string, at: Date) => {
    const known = latest.get(id);
    if (!known || at > known) latest.set(id, at);
  };
  comments.forEach((c) => note(c.issueReportId, c._max.updatedAt!));
  moves.forEach((m) => note(m.issueReportId, m._max.createdAt!));

  return { latest, commented: comments.length, moved: moves.length };
}

/**
 * NFR-9 - anything that is not this reporter's own issue is a 404, so the API
 * never reveals that someone else's issue number exists.
 */
async function findOwnIssue(externalReporterId: string, rawNumber: string) {
  const parsed = parseIssueNumber(rawNumber);
  const issueNumber =
    parsed != null ? `IR-${String(parsed).padStart(5, '0')}` : rawNumber.trim().toUpperCase();

  const issue = await prisma.issueReport.findFirst({
    where: { issueNumber, externalReporterId, ...notDeleted },
    select: { ...issueView, status: true, resolvedAt: true },
  });
  if (!issue) throw notFound('We cannot find that report.');
  return issue;
}
