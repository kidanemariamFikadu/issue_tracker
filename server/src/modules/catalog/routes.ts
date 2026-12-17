import { Router } from 'express';
import { z } from 'zod';
import { prisma, notDeleted } from '../../prisma.js';
import { handler } from '../../lib/http.js';
import { currentUser, requirePermission } from '../../middleware/auth.js';
import { can } from '../../domain/permissions.js';

/**
 * Read-only reference data every authenticated user needs to drive the UI:
 * the applications they may file against, the triage taxonomy and the user
 * manuals. Writes live in the admin module (FR-8.2 .. FR-8.4).
 */
export const catalogRouter = Router();

/** GET /api/applications - a reporter sees only the applications they are attached to (Q2). */
catalogRouter.get(
  '/applications',
  handler(async (req, res) => {
    const user = currentUser(req);

    if (can(user.role, 'issue.view.all')) {
      // FR-4.2 - `hasModule` marks the apps registered for the reporting module, so the
      // issue list's Source filter can offer each one. No key or secret leaves here.
      const apps = await prisma.application.findMany({
        orderBy: { name: 'asc' },
        include: { integration: { select: { id: true } } },
      });
      res.json({ data: apps.map(({ integration, ...app }) => ({ ...app, hasModule: integration !== null })) });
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

/**
 * GET /api/agents was removed in PRD v1.3 (3.9) along with the nightly roster
 * import: the embedded module identifies the reporter directly, so the tracker
 * no longer keeps a copy of Lersha's agent list. Agent tags already on issues
 * stay visible and read-only, served as part of the issue record.
 */

/**
 * GET /api/users/lookup - names for the assignee filter (FR-4.2).
 *
 * GAP-14 / Q11: a reporter is only offered staff who are assigned to issues on
 * the applications they are attached to. Returning every active user leaked a
 * staff directory far wider than the Q2 visibility rule. Developers and admins
 * still see every active user, since they can see every issue anyway.
 */
catalogRouter.get(
  '/users/lookup',
  handler(async (req, res) => {
    const user = currentUser(req);

    if (can(user.role, 'issue.view.all')) {
      const users = await prisma.user.findMany({
        where: { ...notDeleted, status: 'active' },
        select: { id: true, name: true, role: true },
        orderBy: { name: 'asc' },
      });
      res.json({ data: users });
      return;
    }

    const attached = await prisma.applicationUser.findMany({
      where: { userId: user.id },
      select: { applicationId: true },
    });
    const applicationIds = attached.map((a) => a.applicationId);

    // The assignees actually visible to this reporter: whoever is on an issue
    // they can see. Names that never appear in their list are never offered.
    const assignees = await prisma.issueReport.findMany({
      where: {
        ...notDeleted,
        assignedTo: { not: null },
        OR: [
          { createdById: user.id },
          ...(applicationIds.length ? [{ applicationId: { in: applicationIds } }] : []),
        ],
      },
      select: { assignedTo: true },
      distinct: ['assignedTo'],
    });

    const ids = assignees
      .map((row) => row.assignedTo)
      .filter((id): id is string => id !== null);

    const users = ids.length
      ? await prisma.user.findMany({
          where: { ...notDeleted, status: 'active', id: { in: ids } },
          select: { id: true, name: true, role: true },
          orderBy: { name: 'asc' },
        })
      : [];

    res.json({ data: users });
  }),
);
