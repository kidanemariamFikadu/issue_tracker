import { Router } from 'express';
import { z } from 'zod';
import { prisma, notDeleted } from '../../prisma.js';
import { handler } from '../../lib/http.js';
import { currentUser, requirePermission } from '../../middleware/auth.js';

/**
 * Read-only reference data every authenticated user needs to drive the UI:
 * the applications they may file against, the triage taxonomy, the agent list
 * and the user manuals. Writes live in the admin module (FR-8.2 .. FR-8.4).
 */
export const catalogRouter = Router();

/** GET /api/applications - a reporter sees only the applications they are attached to (Q2). */
catalogRouter.get(
  '/applications',
  handler(async (req, res) => {
    const user = currentUser(req);

    if (user.role === 'admin' || user.role === 'dev') {
      const data = await prisma.application.findMany({ orderBy: { name: 'asc' } });
      res.json({ data });
      return;
    }

    const attached = await prisma.applicationUser.findMany({
      where: { userId: user.id },
      select: { application: true },
      orderBy: { application: { name: 'asc' } },
    });
    res.json({ data: attached.map((a) => a.application) });
  }),
);

catalogRouter.get(
  '/categories',
  handler(async (_req, res) => {
    res.json({ data: await prisma.category.findMany({ orderBy: { name: 'asc' } }) });
  }),
);

/** GET /api/manuals - FR-8.4: all authenticated users can read them, in sequence. */
catalogRouter.get(
  '/manuals',
  requirePermission('manual.read'),
  handler(async (_req, res) => {
    res.json({
      data: await prisma.userManual.findMany({ orderBy: [{ sequence: 'asc' }, { title: 'asc' }] }),
    });
  }),
);

/** GET /api/agents - FR-9.3: the agent a report can be tagged with. */
catalogRouter.get(
  '/agents',
  handler(async (req, res) => {
    const q = z
      .object({
        search: z.string().trim().max(120).optional(),
        includeInactive: z.coerce.boolean().default(false),
      })
      .parse(req.query);

    const agents = await prisma.lershaAgent.findMany({
      where: {
        ...(q.includeInactive ? {} : { active: true }),
        ...(q.search
          ? {
              OR: [
                { firstName: { contains: q.search, mode: 'insensitive' } },
                { middleName: { contains: q.search, mode: 'insensitive' } },
                { lastName: { contains: q.search, mode: 'insensitive' } },
                { phone: { contains: q.search } },
                { lershaId: { contains: q.search } },
              ],
            }
          : {}),
      },
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
      take: 50,
    });
    res.json({ data: agents });
  }),
);

/** GET /api/users/lookup - names for the assignee filter (FR-4.2). */
catalogRouter.get(
  '/users/lookup',
  handler(async (_req, res) => {
    const users = await prisma.user.findMany({
      where: { ...notDeleted, status: 'active' },
      select: { id: true, name: true, role: true },
      orderBy: { name: 'asc' },
    });
    res.json({ data: users });
  }),
);
