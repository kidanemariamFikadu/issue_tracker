import { Router } from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import { prisma, notDeleted } from '../../prisma.js';
import { handler, paginated } from '../../lib/http.js';
import { conflict, unprocessable } from '../../lib/errors.js';
import { currentUser, hashToken, requirePermission } from '../../middleware/auth.js';
import { ASSIGNABLE_ROLES } from '../../domain/permissions.js';

export const adminRouter = Router();

const INVITE_TTL_HOURS = 72;

/* ---------------------------------------------------------------------------
 * FR-8.1 - manage users. Admins never see or set user passwords.
 * ------------------------------------------------------------------------- */

const userSelect = {
  id: true,
  name: true,
  email: true,
  role: true,
  status: true,
  invitedAt: true,
  emailVerifiedAt: true,
  twoFactorConfirmedAt: true,
  createdAt: true,
  applications: { select: { application: { select: { id: true, name: true } } } },
  _count: { select: { reportedIssues: true, assignedIssues: true } },
} as const;

function shapeUser(u: {
  twoFactorConfirmedAt: Date | null;
  applications: { application: { id: number; name: string } }[];
  [k: string]: unknown;
}) {
  const { twoFactorConfirmedAt, applications, ...rest } = u;
  return {
    ...rest,
    twoFactorEnabled: twoFactorConfirmedAt !== null,
    applications: applications.map((a) => a.application),
    // Chapter 2: set when the invite has not been accepted yet.
    pendingInvite: u.emailVerifiedAt == null,
  };
}

adminRouter.get(
  '/users',
  requirePermission('user.manage'),
  handler(async (req, res) => {
    const q = z
      .object({
        search: z.string().trim().max(120).optional(),
        role: z.enum(['user', 'dev', 'admin']).optional(),
        status: z.enum(['active', 'inactive']).optional(),
        page: z.coerce.number().int().positive().default(1),
        perPage: z.coerce.number().int().min(5).max(100).default(20),
      })
      .parse(req.query);

    const where = {
      ...notDeleted,
      ...(q.role ? { role: q.role } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.search
        ? {
            OR: [
              { name: { contains: q.search, mode: 'insensitive' as const } },
              { email: { contains: q.search, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };

    const [total, users] = await Promise.all([
      prisma.user.count({ where }),
      prisma.user.findMany({
        where,
        select: userSelect,
        orderBy: [{ status: 'asc' }, { name: 'asc' }],
        skip: (q.page - 1) * q.perPage,
        take: q.perPage,
      }),
    ]);

    res.json(paginated(users.map(shapeUser), total, q.page, q.perPage));
  }),
);

/**
 * GET /api/admin/assignees - FR-2.2 / Chapter 2: active admins and developers
 * only. An inactive user does not appear in assignee lists.
 */
adminRouter.get(
  '/assignees',
  requirePermission('issue.assign', 'issue.triage'),
  handler(async (_req, res) => {
    const users = await prisma.user.findMany({
      where: { ...notDeleted, status: 'active', role: { in: ASSIGNABLE_ROLES } },
      select: { id: true, name: true, email: true, role: true },
      orderBy: { name: 'asc' },
    });
    res.json({ data: users });
  }),
);

/** POST /api/admin/users - FR-8.1: invite by name, email and role. */
adminRouter.post(
  '/users',
  requirePermission('user.manage'),
  handler(async (req, res) => {
    const body = z
      .object({
        name: z.string().trim().min(1).max(120),
        email: z.string().email().transform((v) => v.toLowerCase()),
        role: z.enum(['user', 'dev', 'admin']),
        applicationIds: z.array(z.coerce.number().int().positive()).default([]),
      })
      .parse(req.body);

    const existing = await prisma.user.findUnique({ where: { email: body.email } });
    if (existing) throw conflict('Someone already has an account with that address.');

    const raw = crypto.randomBytes(32).toString('hex');
    const user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          name: body.name,
          email: body.email,
          role: body.role,
          status: 'active',
          invitedAt: new Date(),
          // No password is set here; the user sets their own from the invite link.
          applications: {
            createMany: { data: body.applicationIds.map((applicationId) => ({ applicationId })) },
          },
        },
        select: userSelect,
      });
      await tx.inviteToken.create({
        data: {
          userId: created.id,
          tokenHash: hashToken(raw),
          purpose: 'invite',
          expiresAt: new Date(Date.now() + INVITE_TTL_HOURS * 3_600_000),
        },
      });
      return created;
    });

    // 1.3 / Q5: there is no email channel in this system. The link is returned
    // to the administrator to pass on, and never stored in plaintext.
    res.status(201).json({
      user: shapeUser(user),
      inviteToken: raw,
      invitePath: `/invite/${raw}`,
      expiresInHours: INVITE_TTL_HOURS,
    });
  }),
);

/** PATCH /api/admin/users/:id - edit name, role, active state and applications. */
adminRouter.patch(
  '/users/:id',
  requirePermission('user.manage'),
  handler(async (req, res) => {
    const admin = currentUser(req);
    const id = z.string().uuid().parse(req.params.id);
    const body = z
      .object({
        name: z.string().trim().min(1).max(120).optional(),
        role: z.enum(['user', 'dev', 'admin']).optional(),
        status: z.enum(['active', 'inactive']).optional(),
        applicationIds: z.array(z.coerce.number().int().positive()).optional(),
      })
      .parse(req.body);

    const target = await prisma.user.findFirst({ where: { id, ...notDeleted } });
    if (!target) throw unprocessable('That user no longer exists.');

    // An admin must not lock themselves out or strip the last admin.
    if (id === admin.id && (body.status === 'inactive' || (body.role && body.role !== 'admin'))) {
      throw unprocessable('You cannot change your own role or deactivate your own account.');
    }
    if (target.role === 'admin' && (body.role !== undefined || body.status === 'inactive')) {
      const otherAdmins = await prisma.user.count({
        where: { ...notDeleted, role: 'admin', status: 'active', id: { not: id } },
      });
      if (otherAdmins === 0) throw unprocessable('There must be at least one active administrator.');
    }

    const becomingInactive = body.status === 'inactive' && target.status === 'active';

    const user = await prisma.$transaction(async (tx) => {
      if (body.applicationIds) {
        await tx.applicationUser.deleteMany({ where: { userId: id } });
        await tx.applicationUser.createMany({
          data: body.applicationIds.map((applicationId) => ({ applicationId, userId: id })),
        });
      }

      /**
       * Chapter 2 - when a user goes inactive their name stays on past issues,
       * but their open assignments return to the admin triage queue.
       */
      if (becomingInactive) {
        const returning = await tx.issueReport.findMany({
          where: { ...notDeleted, assignedTo: id, status: { in: ['open', 'in_progress'] } },
          select: { id: true },
        });
        if (returning.length) {
          await tx.issueReport.updateMany({
            where: { id: { in: returning.map((r) => r.id) } },
            data: { assignedTo: null, updatedById: admin.id },
          });
          await tx.issueEvent.createMany({
            data: returning.map((r) => ({
              issueReportId: r.id,
              actorId: admin.id,
              field: 'assignee',
              oldValue: id,
              newValue: null,
            })),
          });
        }
        // An inactive user cannot sign in; existing sessions and tokens stop working.
        await tx.session.updateMany({
          where: { userId: id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        await tx.apiToken.updateMany({
          where: { userId: id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }

      return tx.user.update({
        where: { id },
        data: {
          ...(body.name ? { name: body.name } : {}),
          ...(body.role ? { role: body.role } : {}),
          ...(body.status ? { status: body.status } : {}),
          // NFR-2: a reporter promoted to dev or admin must enrol in 2FA, which
          // requireTwoFactor enforces on their next request.
        },
        select: userSelect,
      });
    });

    res.json({ user: shapeUser(user) });
  }),
);

/** POST /api/admin/users/:id/password-reset - FR-8.1: send a reset link. */
adminRouter.post(
  '/users/:id/password-reset',
  requirePermission('user.manage'),
  handler(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const target = await prisma.user.findFirst({
      where: { id, ...notDeleted },
      select: { id: true, status: true },
    });
    if (!target) throw unprocessable('That user no longer exists.');
    if (target.status !== 'active') throw unprocessable('That account is inactive.');

    const raw = crypto.randomBytes(32).toString('hex');
    await prisma.$transaction(async (tx) => {
      // Any earlier unused link stops working.
      await tx.inviteToken.updateMany({
        where: { userId: id, usedAt: null },
        data: { usedAt: new Date() },
      });
      await tx.inviteToken.create({
        data: {
          userId: id,
          tokenHash: hashToken(raw),
          purpose: 'password_reset',
          expiresAt: new Date(Date.now() + INVITE_TTL_HOURS * 3_600_000),
        },
      });
    });

    res.json({ resetToken: raw, resetPath: `/invite/${raw}`, expiresInHours: INVITE_TTL_HOURS });
  }),
);

/* ---------------------------------------------------------------------------
 * FR-8.2 / FR-8.3 - applications and categories
 * ------------------------------------------------------------------------- */

const namedSchema = z.object({
  name: z.string().trim().min(1).max(120),
  active: z.boolean().optional(),
});

adminRouter.post(
  '/applications',
  requirePermission('application.manage'),
  handler(async (req, res) => {
    const body = namedSchema.parse(req.body);
    const application = await prisma.application.create({ data: body });
    res.status(201).json(application);
  }),
);

adminRouter.patch(
  '/applications/:id',
  requirePermission('application.manage'),
  handler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const body = namedSchema.partial().parse(req.body);
    const application = await prisma.application.update({ where: { id }, data: body });
    res.json(application);
  }),
);

adminRouter.delete(
  '/applications/:id',
  requirePermission('application.manage'),
  handler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const inUse = await prisma.issueReport.count({ where: { applicationId: id } });
    if (inUse > 0) {
      // Issues must never lose their application; deactivate instead.
      const application = await prisma.application.update({
        where: { id },
        data: { active: false },
      });
      res.json({ ...application, deactivatedInstead: true, issues: inUse });
      return;
    }
    await prisma.application.delete({ where: { id } });
    res.status(204).end();
  }),
);

adminRouter.post(
  '/categories',
  requirePermission('category.manage'),
  handler(async (req, res) => {
    const body = namedSchema.parse(req.body);
    res.status(201).json(await prisma.category.create({ data: body }));
  }),
);

adminRouter.patch(
  '/categories/:id',
  requirePermission('category.manage'),
  handler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const body = namedSchema.partial().parse(req.body);
    res.json(await prisma.category.update({ where: { id }, data: body }));
  }),
);

adminRouter.delete(
  '/categories/:id',
  requirePermission('category.manage'),
  handler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const inUse = await prisma.issueReport.count({ where: { categoryId: id } });
    if (inUse > 0) {
      const category = await prisma.category.update({ where: { id }, data: { active: false } });
      res.json({ ...category, deactivatedInstead: true, issues: inUse });
      return;
    }
    await prisma.category.delete({ where: { id } });
    res.status(204).end();
  }),
);

/* ---------------------------------------------------------------------------
 * FR-8.4 - user manuals
 * ------------------------------------------------------------------------- */

const manualSchema = z.object({
  title: z.string().trim().min(1).max(200),
  url: z
    .string()
    .trim()
    .url('Enter a valid document URL.')
    // A manual link is rendered as an href: javascript:, data: and file: must never get in.
    .refine((v) => ['http:', 'https:'].includes(new URL(v).protocol), {
      message: 'Use an http or https link.',
    }),
  sequence: z.coerce.number().int().min(0).default(0),
});

adminRouter.post(
  '/manuals',
  requirePermission('manual.manage'),
  handler(async (req, res) => {
    res.status(201).json(await prisma.userManual.create({ data: manualSchema.parse(req.body) }));
  }),
);

adminRouter.patch(
  '/manuals/:id',
  requirePermission('manual.manage'),
  handler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const body = manualSchema.partial().parse(req.body);
    res.json(await prisma.userManual.update({ where: { id }, data: body }));
  }),
);

adminRouter.delete(
  '/manuals/:id',
  requirePermission('manual.manage'),
  handler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id);
    await prisma.userManual.delete({ where: { id } });
    res.status(204).end();
  }),
);
