import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../prisma.js';
import { handler } from '../../lib/http.js';
import { conflict, notFound } from '../../lib/errors.js';
import { requirePermission } from '../../middleware/auth.js';
import { CLASS_LABELS } from '../../domain/incident-rules.js';
import { CLASSES } from './schemas.js';

/**
 * /api/admin/incident-types - FR-13.1. The three classes are fixed; an admin
 * adds, renames and retires the types within them. A type that has been used
 * (by any incident, deleted ones included) can only be retired, never deleted.
 */
export const incidentTypesRouter = Router();

incidentTypesRouter.use(requirePermission('incident.types'));

const name = z.string().trim().min(2, 'Give the type a name.').max(120);
const idParam = z.coerce.number().int().positive();

async function shaped(id: number) {
  const t = await prisma.incidentType.findUnique({
    where: { id },
    include: { _count: { select: { incidents: true } } },
  });
  if (!t) throw notFound('That incident type does not exist.');
  return {
    id: t.id,
    class: t.class,
    classLabel: CLASS_LABELS[t.class],
    name: t.name,
    active: t.active,
    used: t._count.incidents > 0,
    incidentCount: t._count.incidents,
  };
}

incidentTypesRouter.get(
  '/',
  handler(async (_req, res) => {
    const types = await prisma.incidentType.findMany({
      orderBy: [{ class: 'asc' }, { name: 'asc' }],
      include: { _count: { select: { incidents: true } } },
    });
    res.json({
      data: types.map((t) => ({
        id: t.id,
        class: t.class,
        classLabel: CLASS_LABELS[t.class],
        name: t.name,
        active: t.active,
        used: t._count.incidents > 0,
        incidentCount: t._count.incidents,
      })),
    });
  }),
);

incidentTypesRouter.post(
  '/',
  handler(async (req, res) => {
    const body = z.object({ class: z.enum(CLASSES), name }).parse(req.body);
    const created = await prisma.incidentType.create({ data: body, select: { id: true } });
    res.status(201).json(await shaped(created.id));
  }),
);

/** Rename, retire (active: false) or bring back. The class of a type never changes. */
incidentTypesRouter.patch(
  '/:id',
  handler(async (req, res) => {
    const id = idParam.parse(req.params.id);
    const body = z
      .object({ name: name.optional(), active: z.boolean().optional() })
      .refine((v) => v.name !== undefined || v.active !== undefined, { message: 'Nothing to change.' })
      .parse(req.body);
    await shaped(id);
    await prisma.incidentType.update({ where: { id }, data: body });
    res.json(await shaped(id));
  }),
);

incidentTypesRouter.delete(
  '/:id',
  handler(async (req, res) => {
    const id = idParam.parse(req.params.id);
    const type = await shaped(id);
    if (type.used) {
      throw conflict('This type has been used, so it can only be retired, not deleted.');
    }
    await prisma.incidentType.delete({ where: { id } });
    res.status(204).end();
  }),
);
