import { Router } from 'express';
import { z } from 'zod';
import { booleanParam } from '../../lib/params.js';
import { env } from '../../env.js';
import { assertSafeWebhookUrl } from '../../domain/outbound.js';
import { prisma, notDeleted } from '../../prisma.js';
import { handler, paginated } from '../../lib/http.js';
import { conflict, notFound, unprocessable } from '../../lib/errors.js';
import { currentUser, requirePermission } from '../../middleware/auth.js';
import { can } from '../../domain/permissions.js';
import {
  SECRET_OVERLAP_HOURS,
  encryptSecret,
  generatePublicKey,
  generateSecretKey,
  normaliseOrigin,
} from '../../domain/integrations.js';

/**
 * FR-12.1 - registering an application for the embedded reporting module, and
 * FR-4.2 / FR-12.11 - looking up the external reporters who come through it.
 */
export const integrationsRouter = Router();

const registrationSchema = z.object({
  allowedOrigins: z
    .array(z.string().trim().min(1))
    .min(1, 'Add at least one site that may embed the module.')
    .max(20),
  webhookUrl: z.string().trim().url('Enter a valid webhook URL.').nullable().optional(),
  enabled: z.boolean().optional(),
});

/** Never leaks the secret; that is returned once, at creation or rotation. */
const integrationView = {
  id: true,
  applicationId: true,
  publicKey: true,
  allowedOrigins: true,
  webhookUrl: true,
  enabled: true,
  previousSecretExpiresAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

/** GET /api/admin/applications/:id/integration */
integrationsRouter.get(
  '/applications/:id/integration',
  requirePermission('application.manage'),
  handler(async (req, res) => {
    const applicationId = z.coerce.number().int().positive().parse(req.params.id);
    const integration = await prisma.appIntegration.findUnique({
      where: { applicationId },
      select: integrationView,
    });
    res.json({ integration });
  }),
);

/** POST /api/admin/applications/:id/integration - FR-12.1, shows the secret once. */
integrationsRouter.post(
  '/applications/:id/integration',
  requirePermission('application.manage'),
  handler(async (req, res) => {
    const applicationId = z.coerce.number().int().positive().parse(req.params.id);
    const body = registrationSchema.parse(req.body);
    const user = currentUser(req);

    const application = await prisma.application.findUnique({ where: { id: applicationId } });
    if (!application) throw unprocessable('That application does not exist.');

    // The server will call this from inside the network: refuse internal targets.
    if (body.webhookUrl) await assertSafeWebhookUrl(body.webhookUrl, { allowLocal: !env.isProduction });

    const existing = await prisma.appIntegration.findUnique({ where: { applicationId } });
    if (existing) {
      throw conflict('That application is already registered. Rotate its secret instead.');
    }

    const secret = generateSecretKey();
    const integration = await prisma.appIntegration.create({
      data: {
        applicationId,
        publicKey: generatePublicKey(),
        secretEncrypted: encryptSecret(secret),
        allowedOrigins: body.allowedOrigins.map(normaliseOrigin),
        webhookUrl: body.webhookUrl ?? null,
        enabled: body.enabled ?? true,
        createdById: user.id,
      },
      select: integrationView,
    });

    // FR-12.1 - the secret is shown once and never again.
    res.status(201).json({
      integration,
      secretKey: secret,
      notice:
        'Copy this secret now. It is not shown again. It belongs on the app backend only — never in a web page or a mobile app.',
    });
  }),
);

/** PATCH /api/admin/applications/:id/integration */
integrationsRouter.patch(
  '/applications/:id/integration',
  requirePermission('application.manage'),
  handler(async (req, res) => {
    const applicationId = z.coerce.number().int().positive().parse(req.params.id);
    const body = registrationSchema.partial().parse(req.body);

    const existing = await prisma.appIntegration.findUnique({ where: { applicationId } });
    if (!existing) throw notFound('That application is not registered for the module.');

    if (body.webhookUrl) await assertSafeWebhookUrl(body.webhookUrl, { allowLocal: !env.isProduction });

    const integration = await prisma.appIntegration.update({
      where: { applicationId },
      data: {
        ...(body.allowedOrigins
          ? { allowedOrigins: body.allowedOrigins.map(normaliseOrigin) }
          : {}),
        ...(body.webhookUrl !== undefined ? { webhookUrl: body.webhookUrl } : {}),
        ...(body.enabled !== undefined ? { enabled: body.enabled } : {}),
      },
      select: integrationView,
    });

    res.json({ integration });
  }),
);

/**
 * POST /api/admin/applications/:id/integration/rotate-secret - FR-12.1.
 * The old secret keeps working for 24 hours so the app backend can roll over
 * without dropping its users mid-session.
 */
integrationsRouter.post(
  '/applications/:id/integration/rotate-secret',
  requirePermission('application.manage'),
  handler(async (req, res) => {
    const applicationId = z.coerce.number().int().positive().parse(req.params.id);
    const existing = await prisma.appIntegration.findUnique({ where: { applicationId } });
    if (!existing) throw notFound('That application is not registered for the module.');

    const secret = generateSecretKey();
    const integration = await prisma.appIntegration.update({
      where: { applicationId },
      data: {
        secretEncrypted: encryptSecret(secret),
        previousSecretEncrypted: existing.secretEncrypted,
        previousSecretExpiresAt: new Date(Date.now() + SECRET_OVERLAP_HOURS * 3_600_000),
      },
      select: integrationView,
    });

    res.json({
      integration,
      secretKey: secret,
      notice: `Copy this secret now. The previous one keeps working for ${SECRET_OVERLAP_HOURS} hours, then stops.`,
    });
  }),
);

/** DELETE /api/admin/applications/:id/integration - stops the module for that app. */
integrationsRouter.delete(
  '/applications/:id/integration',
  requirePermission('application.manage'),
  handler(async (req, res) => {
    const applicationId = z.coerce.number().int().positive().parse(req.params.id);
    const existing = await prisma.appIntegration.findUnique({ where: { applicationId } });
    if (!existing) throw notFound('That application is not registered for the module.');

    const reporters = await prisma.externalReporter.count({ where: { applicationId } });
    if (reporters > 0) {
      // External reporters and their issues must survive, so the registration is
      // disabled rather than removed. The next module request is refused.
      const integration = await prisma.appIntegration.update({
        where: { applicationId },
        data: { enabled: false },
        select: integrationView,
      });
      res.json({ integration, disabledInsteadOfDeleted: true, externalReporters: reporters });
      return;
    }

    await prisma.appIntegration.delete({ where: { applicationId } });
    res.status(204).end();
  }),
);

/**
 * GET /api/admin/applications/:id/webhook-deliveries - FR-12.10, the delivery
 * log, so an admin can see what failed. `failedOnly` leaves out what arrived,
 * which includes deliveries still being retried.
 */
integrationsRouter.get(
  '/applications/:id/webhook-deliveries',
  requirePermission('application.manage'),
  handler(async (req, res) => {
    const applicationId = z.coerce.number().int().positive().parse(req.params.id);
    const query = z
      .object({
        page: z.coerce.number().int().positive().default(1),
        perPage: z.coerce.number().int().min(5).max(100).default(25),
        failedOnly: booleanParam().optional(),
      })
      .parse(req.query);

    const where = {
      applicationId,
      ...(query.failedOnly ? { deliveredAt: null } : {}),
    };

    const [total, data] = await Promise.all([
      prisma.webhookDelivery.count({ where }),
      prisma.webhookDelivery.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.perPage,
        take: query.perPage,
      }),
    ]);

    res.json(
      paginated(
        data.map((d) => ({ ...d, id: String(d.id) })),
        total,
        query.page,
        query.perPage,
      ),
    );
  }),
);

/* ---------------------------------------------------------------------------
 * FR-4.2 / FR-12.11 - external reporter lookup, for developers and admins
 * ------------------------------------------------------------------------- */

/**
 * FR-12.11 - contact details are shown only to developers and admins. A staff
 * reporter who can see a module-filed issue sees the name and source app only,
 * which is enforced where issues are shaped, not here: this endpoint is already
 * behind a developer-or-admin permission.
 */
export const externalReportersRouter = Router();

externalReportersRouter.use(requirePermission('issue.view.all'));

externalReportersRouter.get(
  '/',
  handler(async (req, res) => {
    const query = z
      .object({
        search: z.string().trim().max(120).optional(),
        applicationId: z.coerce.number().int().positive().optional(),
        page: z.coerce.number().int().positive().default(1),
        perPage: z.coerce.number().int().min(5).max(100).default(25),
      })
      .parse(req.query);

    const where = {
      ...(query.applicationId ? { applicationId: query.applicationId } : {}),
      ...(query.search
        ? {
            OR: [
              { name: { contains: query.search, mode: 'insensitive' as const } },
              { email: { contains: query.search, mode: 'insensitive' as const } },
              { phone: { contains: query.search } },
              { externalUserId: { contains: query.search } },
            ],
          }
        : {}),
    };

    const [total, data] = await Promise.all([
      prisma.externalReporter.count({ where }),
      prisma.externalReporter.findMany({
        where,
        orderBy: { lastSeenAt: 'desc' },
        skip: (query.page - 1) * query.perPage,
        take: query.perPage,
        include: {
          application: { select: { id: true, name: true } },
          _count: { select: { issues: { where: notDeleted } } },
        },
      }),
    ]);

    res.json(paginated(data, total, query.page, query.perPage));
  }),
);

/** GET /api/external-reporters/:id - every issue this person has filed. */
externalReportersRouter.get(
  '/:id',
  handler(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);

    const reporter = await prisma.externalReporter.findUnique({
      where: { id },
      include: { application: { select: { id: true, name: true } } },
    });
    if (!reporter) throw notFound('No such external reporter.');

    const issues = await prisma.issueReport.findMany({
      where: { externalReporterId: id, ...notDeleted },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        issueNumber: true,
        issue: true,
        status: true,
        priority: true,
        createdAt: true,
        resolvedAt: true,
        application: { select: { id: true, name: true } },
        assignee: { select: { id: true, name: true } },
      },
    });

    res.json({ reporter, issues });
  }),
);

/** Used by the issue shaping code to decide whether to include contact details. */
export function maySeeReporterContact(role: Parameters<typeof can>[0]): boolean {
  return can(role, 'issue.view.all');
}
