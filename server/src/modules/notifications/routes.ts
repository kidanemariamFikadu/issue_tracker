import { Router } from 'express';
import { z } from 'zod';
import { booleanParam } from '../../lib/params.js';
import { prisma } from '../../prisma.js';
import { handler, paginated } from '../../lib/http.js';
import { currentUser } from '../../middleware/auth.js';

export const notificationsRouter = Router();

/** GET /api/notifications - FR-5.2, the full history, paginated. */
notificationsRouter.get(
  '/',
  handler(async (req, res) => {
    const user = currentUser(req);
    const query = z
      .object({
        page: z.coerce.number().int().positive().default(1),
        perPage: z.coerce.number().int().min(5).max(100).default(20),
        unread: booleanParam().optional(),
      })
      .parse(req.query);

    const where = {
      notifiableId: user.id,
      ...(query.unread ? { readAt: null } : {}),
    };

    const [total, data, unreadCount] = await Promise.all([
      prisma.notification.count({ where }),
      prisma.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.perPage,
        take: query.perPage,
      }),
      prisma.notification.count({ where: { notifiableId: user.id, readAt: null } }),
    ]);

    res.json({ ...paginated(data, total, query.page, query.perPage), unreadCount });
  }),
);

/** GET /api/notifications/summary - FR-5.2, the header unread count and popup. */
notificationsRouter.get(
  '/summary',
  handler(async (req, res) => {
    const user = currentUser(req);
    const [unreadCount, recent] = await Promise.all([
      prisma.notification.count({ where: { notifiableId: user.id, readAt: null } }),
      prisma.notification.findMany({
        where: { notifiableId: user.id },
        orderBy: { createdAt: 'desc' },
        take: 8,
      }),
    ]);
    res.json({ unreadCount, recent });
  }),
);

/** PATCH /api/notifications/:id/read */
notificationsRouter.patch(
  '/:id/read',
  handler(async (req, res) => {
    const user = currentUser(req);
    await prisma.notification.updateMany({
      where: { id: req.params.id!, notifiableId: user.id, readAt: null },
      data: { readAt: new Date() },
    });
    res.status(204).end();
  }),
);

/** POST /api/notifications/read-all */
notificationsRouter.post(
  '/read-all',
  handler(async (req, res) => {
    const user = currentUser(req);
    const { count } = await prisma.notification.updateMany({
      where: { notifiableId: user.id, readAt: null },
      data: { readAt: new Date() },
    });
    res.json({ marked: count });
  }),
);
