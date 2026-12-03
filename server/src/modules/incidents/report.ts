import { Router } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../prisma.js';
import { handler } from '../../lib/http.js';
import { currentUser, requirePermission } from '../../middleware/auth.js';
import { incidentVisibilityFilter } from '../../domain/incident-visibility.js';
import { filterShape, refineRange, windowForRange } from '../reports/filters.js';
import { CLASSES } from './schemas.js';
import { summariseIncidents } from './report-metrics.js';

/**
 * GET /api/reports/incidents - FR-13.15, the admin incident report.
 *
 * The period is a custom inclusive range of whole UTC days (as every report,
 * reports/filters.ts), defaulting to the last 90 days, and selects incidents by
 * the day they were reported. Open and overdue actions and the external-report
 * duties are a "where we stand now" view over every incident the viewer can
 * see (narrowed by class), because an overdue duty does not stop mattering when
 * its incident falls out of the period. All figures go through the incident
 * visibility rule, so they cover only what the viewer may see.
 *
 * Rejected incidents are in no total, breakdown, timing or action count; the
 * report only says how many the period and filters held (`rejected`).
 */
export const incidentReportRouter = Router();

const DEFAULT_DAYS = 90;
const DAY = 86_400_000;

const querySchema = z
  .object({
    from: filterShape.from,
    to: filterShape.to,
    class: z.enum(CLASSES).optional(),
  })
  .superRefine(refineRange);

incidentReportRouter.get(
  '/',
  requirePermission('report.view'),
  handler(async (req, res) => {
    const user = currentUser(req);
    const q = querySchema.parse(req.query);
    const now = new Date();
    const to = q.to ?? now.toISOString().slice(0, 10);
    const from = q.from ?? new Date(Date.parse(`${to}T00:00:00Z`) - (DEFAULT_DAYS - 1) * DAY).toISOString().slice(0, 10);
    const window = windowForRange(from, to);

    const visible = await incidentVisibilityFilter(user);
    const scope: Prisma.IncidentWhereInput = { AND: [visible, ...(q.class ? [{ class: q.class }] : [])] };
    const inPeriod: Prisma.IncidentWhereInput = {
      AND: [scope, { createdAt: { gte: window.since, lt: window.until } }],
    };
    // FR-13.15 - a rejected record is not an incident: nothing recorded on it counts.
    const notRejected: Prisma.IncidentWhereInput = { AND: [scope, { status: { not: 'rejected' } }] };

    const [rows, actions, externals] = await Promise.all([
      prisma.incident.findMany({
        where: inPeriod,
        select: {
          id: true,
          number: true,
          class: true,
          severity: true,
          status: true,
          typeId: true,
          type: { select: { name: true } },
          createdAt: true,
          acknowledgedAt: true,
          containedAt: true,
          resolvedAt: true,
        },
      }),
      prisma.incidentAction.findMany({
        where: { state: 'open', incident: notRejected },
        select: { state: true, dueDate: true },
      }),
      prisma.incident.findMany({
        where: {
          AND: [
            // Even a report recorded on a rejected record is not counted.
            notRejected,
            { OR: [{ externalReportDueAt: { not: null } }, { externalNotices: { some: {} } }] },
          ],
        },
        select: {
          id: true,
          number: true,
          externalReportDueAt: true,
          externalNotices: { select: { audience: true, settledAt: true } },
        },
        orderBy: { externalReportDueAt: 'asc' },
      }),
    ]);

    const statusEvents = rows.length
      ? await prisma.incidentEvent.findMany({
          where: { incidentId: { in: rows.map((r) => r.id) }, kind: 'status', toValue: 'investigating' },
          select: { incidentId: true, fromValue: true, toValue: true },
        })
      : [];

    const summary = summariseIncidents({
      incidents: rows.map(({ type, ...r }) => ({ ...r, typeName: type.name })),
      statusEvents,
      actions,
      externals: externals.map(({ externalNotices, ...x }) => ({ ...x, notices: externalNotices })),
      now,
    });
    res.json({ period: { from, to }, class: q.class ?? null, ...summary });
  }),
);
