import { Router } from 'express';
import { z } from 'zod';
import type { IncidentClass, IncidentSeverity, IncidentStatus, Prisma } from '@prisma/client';
import { prisma, notDeleted, type Tx } from '../../prisma.js';
import { csvRow, handler, paginated } from '../../lib/http.js';
import { conflict, forbidden, notFound, unprocessable } from '../../lib/errors.js';
import { currentUser, requirePermission, type AuthUser } from '../../middleware/auth.js';
import { uploadFiles } from '../../middleware/upload.js';
import { ASSIGNABLE_ROLES, can } from '../../domain/permissions.js';
import { canViewIssue } from '../../domain/visibility.js';
import { deleteStoredFile, MAX_FILES, storeFile, type StoredFile } from '../../domain/uploads.js';
import { nextIncidentNumber } from '../../domain/incident-number.js';
import { notifyIncident, queueIncidentEmail } from '../../domain/incident-notifications.js';
import {
  INCIDENT_TRANSITIONS,
  acknowledgerBecomesLead,
  canIncidentTransition,
} from '../../domain/incident-lifecycle.js';
import {
  canSeeIncidentShape,
  incidentVisibilityFilter,
  isRestricted,
} from '../../domain/incident-visibility.js';
import {
  ACK_TARGETS,
  canMarkNoneAffected,
  CLASS_LABELS,
  EXTERNAL_AUDIENCE_LABELS,
  EXTERNAL_AUDIENCES,
  classChangeRemovesDuty,
  externalReportDueAt,
  externalState,
  isLateNotice,
  keepsDueDate,
  INCIDENT_STATUS_LABELS,
  isSevere,
  SEVERITY_LABELS,
  timeProblem,
  isActionOverdue,
  takesFollowUps,
} from '../../domain/incident-rules.js';
import {
  CLASSES,
  createActionSchema,
  createIncidentSchema,
  deleteSchema,
  externalNoticeSchema,
  leadSchema,
  linkIssueSchema,
  listIncidentsSchema,
  noteSchema,
  parseDetails,
  participantSchema,
  personSchema,
  reviewSchema,
  severitySchema,
  SEVERITIES,
  statusSchema,
  STATUSES,
  updateActionSchema,
  updateIncidentSchema,
} from './schemas.js';
import {
  addEvent,
  buildIncidentWhere,
  dateString,
  detailOrNotFound,
  incidentDetail,
  incidentListSelect,
  incidentOrderBy,
  loadVisibleIncident,
  logAccess,
  logRead,
  NOT_FOUND,
  rightsFor,
  shapeListItem,
  userRef,
  type LoadedIncident,
} from './service.js';

/**
 * FR-13 - the incident reporting module (PRD v1.7, 3.13).
 *
 * The rules are in domain/: incident-lifecycle.ts decides status moves,
 * incident-visibility.ts who sees what, incident-notifications.ts who is told,
 * incident-rules.ts the targets and the external duty. These handlers apply
 * them, and never re-derive one.
 *
 * NFR-10 - every read goes through incidentVisibilityFilter, and anything
 * outside it is a 404 on reads and writes alike; a visible incident the caller
 * may not change is a 403. Incident text never reaches the application log, a
 * webhook or the embedded module.
 */
export const incidentsRouter = Router();

const uuid = z.string().uuid();

/* ------------------------------------------------------------------------- */
/* Collection routes (before /:id)                                             */
/* ------------------------------------------------------------------------- */

/** GET /api/incidents - FR-13.15, list and board. */
incidentsRouter.get(
  '/',
  handler(async (req, res) => {
    const user = currentUser(req);
    const query = listIncidentsSchema.parse(req.query);
    if (query.deleted && !can(user.role, 'incident.manage')) {
      throw forbidden('Only an administrator can view deleted incidents.');
    }
    const where = await buildIncidentWhere(user, query);
    const [total, rows] = await Promise.all([
      prisma.incident.count({ where }),
      prisma.incident.findMany({
        where,
        select: incidentListSelect,
        orderBy: incidentOrderBy(query.sort, query.direction),
        skip: (query.page - 1) * query.perPage,
        take: query.perPage,
      }),
    ]);
    const now = new Date();
    res.json(paginated(rows.map((r) => shapeListItem(r, user, now)), total, query.page, query.perPage));
  }),
);

/** GET /api/incidents/meta - what the report form and pickers need. */
incidentsRouter.get(
  '/meta',
  handler(async (req, res) => {
    const user = currentUser(req);
    const { incidentId } = z.object({ incidentId: uuid.optional() }).parse(req.query);

    const [types, applications] = await Promise.all([
      prisma.incidentType.findMany({
        where: { active: true },
        orderBy: [{ class: 'asc' }, { name: 'asc' }],
        select: { id: true, class: true, name: true },
      }),
      formApplications(user),
    ]);

    const out: Record<string, unknown> = {
      classes: CLASSES.map((value) => ({ value, label: CLASS_LABELS[value], restricted: isRestricted(value) })),
      severities: SEVERITIES.map((value) => ({ value, label: SEVERITY_LABELS[value], ackTarget: ACK_TARGETS[value] })),
      statuses: STATUSES.map((value) => ({ value, label: INCIDENT_STATUS_LABELS[value] })),
      types,
      applications,
    };

    // FR-13.7 - only an admin assigns leads and participants.
    if (user.role === 'admin') {
      const [leads, everyone] = await Promise.all([
        prisma.user.findMany({
          where: { status: 'active', deletedAt: null, role: { in: ASSIGNABLE_ROLES } },
          select: { id: true, name: true, role: true },
          orderBy: { name: 'asc' },
        }),
        prisma.user.findMany({
          where: { status: 'active', deletedAt: null, role: { in: ASSIGNABLE_ROLES } },
          select: { id: true, name: true, role: true },
          orderBy: { name: 'asc' },
        }),
      ]);
      out.leadCandidates = leads;
      // Decision of 17 Dec 2026 - the same roles can lead and take part.
      out.participantCandidates = everyone;
    }

    // FR-13.13 - an action owner must already be able to see the incident.
    if (incidentId) {
      const incident = await loadVisibleIncident(user, incidentId);
      if (rightsFor(user, incident).respond) {
        out.actionOwnerCandidates = await usersWhoCanSee(incident);
      }
    }
    res.json(out);
  }),
);

/** GET /api/incidents/export - FR-13.15, FR-13.16, admin only. */
incidentsRouter.get(
  '/export',
  requirePermission('incident.export'),
  handler(async (req, res) => {
    const user = currentUser(req);
    const query = listIncidentsSchema.parse(req.query);
    const withPeople = query.includePeople === true;
    const where = await buildIncidentWhere(user, query);

    const rows = await prisma.incident.findMany({
      where,
      orderBy: incidentOrderBy(query.sort, query.direction),
      select: {
        id: true,
        number: true,
        class: true,
        title: true,
        description: true,
        severity: true,
        status: true,
        details: true,
        region: true,
        location: true,
        occurredAt: true,
        detectedAt: true,
        createdAt: true,
        acknowledgedAt: true,
        containedAt: true,
        resolvedAt: true,
        closedAt: true,
        externalReportDueAt: true,
        externalNotices: { select: { audience: true, outcome: true, settledAt: true } },
        type: { select: { name: true } },
        reporter: { select: { name: true } },
        lead: { select: { name: true } },
        applications: { select: { application: { select: { name: true } } } },
        ...(withPeople ? { people: { select: { role: true, name: true, contact: true } } } : {}),
      },
    });

    const iso = (d: Date | null) => d?.toISOString() ?? '';
    const header = [
      'Number',
      'Class',
      'Type',
      'Severity',
      'Status',
      'Title',
      'Description',
      'Details',
      'Applications',
      'Region',
      'Location',
      'Happened at',
      'Noticed at',
      'Reported at',
      'Acknowledged at',
      'Contained at',
      'Resolved at',
      'Closed at',
      'Reporter',
      'Lead',
      'External report due',
      'External report',
      // FR-13.20 - one column per audience: settled how and when, or outstanding.
      ...EXTERNAL_AUDIENCES.map((a) => `External: ${EXTERNAL_AUDIENCE_LABELS[a]}`),
      ...(withPeople ? ['People involved'] : []),
    ];
    const now = new Date();
    const body = rows.map((r) => {
      const people = (r as { people?: { role: string; name: string; contact: string | null }[] }).people;
      return csvRow([
        r.number,
        CLASS_LABELS[r.class],
        r.type.name,
        SEVERITY_LABELS[r.severity],
        INCIDENT_STATUS_LABELS[r.status],
        r.title,
        r.description,
        JSON.stringify(r.details ?? {}),
        r.applications.map((a) => a.application.name).join('; '),
        r.region ?? '',
        r.location ?? '',
        iso(r.occurredAt),
        iso(r.detectedAt),
        iso(r.createdAt),
        iso(r.acknowledgedAt),
        iso(r.containedAt),
        iso(r.resolvedAt),
        iso(r.closedAt),
        r.reporter.name,
        r.lead?.name ?? '',
        iso(r.externalReportDueAt),
        externalState({ externalReportDueAt: r.externalReportDueAt, notices: r.externalNotices }, now),
        ...EXTERNAL_AUDIENCES.map((a) => {
          const n = r.externalNotices.find((x) => x.audience === a);
          if (!n) return r.externalReportDueAt ? 'Outstanding' : '';
          const how = n.outcome === 'told' ? 'Told' : 'None affected';
          const late = isLateNotice(n, r.externalReportDueAt) ? ' (late)' : '';
          return `${how} ${iso(n.settledAt)}${late}`;
        }),
        ...(withPeople
          ? [(people ?? []).map((p) => `${p.role}: ${p.name}${p.contact ? ` (${p.contact})` : ''}`).join('; ')]
          : []),
      ]);
    });

    // FR-13.17 - an export is recorded against every incident it carried.
    if (rows.length) {
      await prisma.incidentAccessLog.createMany({
        data: rows.map((r) => ({
          incidentId: r.id,
          incidentNumber: r.number,
          userId: user.id,
          action: withPeople ? 'export_with_people' : 'export',
        })),
      });
    }

    const stamp = now.toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="incidents-${stamp}.csv"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(`﻿${[csvRow(header), ...body].join('\r\n')}\r\n`);
  }),
);

/**
 * GET /api/incidents/actions/mine - FR-13.13: the caller's open actions, and for
 * admins every overdue one, only on incidents the caller can see. Nothing on a
 * rejected record is listed (FR-13.15).
 */
incidentsRouter.get(
  '/actions/mine',
  handler(async (req, res) => {
    const user = currentUser(req);
    const filter = await incidentVisibilityFilter(user);
    const today = new Date(`${dateString(new Date())}T00:00:00Z`);
    const rows = await prisma.incidentAction.findMany({
      where: {
        state: 'open',
        incident: { AND: [filter, { status: { not: 'rejected' } }] },
        OR: [{ ownerId: user.id }, ...(user.role === 'admin' ? [{ dueDate: { lt: today } }] : [])],
      },
      orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
      take: 500,
      select: {
        id: true,
        description: true,
        dueDate: true,
        state: true,
        owner: userRef,
        incident: {
          select: { id: true, number: true, class: true, severity: true, status: true, title: true },
        },
      },
    });
    const now = new Date();
    res.json({
      data: rows.map((a) => ({
        ...a,
        dueDate: dateString(a.dueDate),
        overdue: isActionOverdue(a, a.incident.status, now),
        mine: a.owner.id === user.id,
      })),
    });
  }),
);

/**
 * GET /api/incidents/for-issue/:issueId - FR-13.11: the incidents linked to an
 * issue that the viewer can see. A link never widens visibility.
 */
incidentsRouter.get(
  '/for-issue/:issueId',
  handler(async (req, res) => {
    const user = currentUser(req);
    const issueId = req.params.issueId!;
    if (!uuid.safeParse(issueId).success || !(await canViewIssue(user, issueId))) {
      throw notFound('That issue does not exist, or you cannot see it.');
    }
    const filter = await incidentVisibilityFilter(user);
    const rows = await prisma.incident.findMany({
      where: { AND: [filter, { issues: { some: { issueReportId: issueId } } }] },
      select: incidentListSelect,
      orderBy: { createdAt: 'desc' },
    });
    const now = new Date();
    res.json({ data: rows.map((r) => shapeListItem(r, user, now)) });
  }),
);

/** POST /api/incidents - FR-13.2 .. FR-13.4 */
incidentsRouter.post(
  '/',
  requirePermission('incident.report'),
  uploadFiles,
  handler(async (req, res) => {
    const user = currentUser(req);
    const body = createIncidentSchema.parse(req.body);
    const files = (req.files as Express.Multer.File[] | undefined) ?? [];
    if (files.length > MAX_FILES) throw unprocessable(`You can attach at most ${MAX_FILES} files.`);

    const problem = timeProblem(body.occurredAt, body.detectedAt);
    if (problem) throw fieldError('detectedAt', problem);

    await assertType(body.typeId, body.class);
    const details = parseDetails(body.class, body.details, { creating: true });
    const applicationIds = unique(body.applicationIds ?? []);
    await assertApplications(user, applicationIds);
    const people = body.people ?? [];
    assertClassFields(body.class, {
      region: body.region ?? null,
      location: body.location ?? null,
      applicationIds,
      people: people.length,
    });

    const stored = await storeAll(files);
    let created: { id: string };
    try {
      created = await prisma.$transaction(async (tx) => {
        // FR-13.4 - the atomic counter, inside the create transaction.
        const number = await nextIncidentNumber(tx);
        const incident = await tx.incident.create({
          data: {
            number,
            class: body.class,
            typeId: body.typeId,
            title: body.title,
            description: body.description,
            severity: body.severity,
            occurredAt: body.occurredAt,
            detectedAt: body.detectedAt,
            location: body.location ?? null,
            region: body.region ?? null,
            details: details as Prisma.InputJsonValue,
            reporterId: user.id,
            // FR-13.20 - the 72-hour clock runs from when it was noticed.
            externalReportDueAt: externalReportDueAt({
              class: body.class,
              severity: body.severity,
              status: 'reported',
              detectedAt: body.detectedAt,
            }),
            applications: { createMany: { data: applicationIds.map((applicationId) => ({ applicationId })) } },
            // FR-13.16 - names and contacts only here, never in details.
            people: { createMany: { data: people.map((p) => ({ role: p.role, name: p.name, contact: p.contact ?? null })) } },
            attachments: { createMany: { data: stored } },
          },
          select: { id: true },
        });
        await addEvent(tx, incident.id, user.id, 'reported', 'Incident reported.', {
          shared: true,
          toValue: 'reported',
        });
        return incident;
      });
    } catch (error) {
      await removeFiles(stored);
      throw error;
    }

    // FR-13.14 / FR-13.19 - in-app to admins (and developers for a service
    // incident); email only while SEV1 or SEV2, which the queue decides.
    await notifyIncident('incident.reported', { incidentId: created.id, actorId: user.id, actorName: user.name });
    await queueIncidentEmail(created.id, 'reported');

    res.status(201).json(await detailOrNotFound(user, created.id));
  }),
);

/* ------------------------------------------------------------------------- */
/* One incident                                                                */
/* ------------------------------------------------------------------------- */

/** GET /api/incidents/:id - FR-13.9; reading a restricted one is logged (FR-13.17). */
incidentsRouter.get(
  '/:id',
  handler(async (req, res) => {
    const user = currentUser(req);
    const detail = await incidentDetail(user, req.params.id!, { allowDeleted: true });
    if (!detail) throw notFound(NOT_FOUND);
    await logRead(detail, user.id);
    res.json(detail);
  }),
);

/** PATCH /api/incidents/:id - edit; the class is an admin change (FR-13.8). */
incidentsRouter.patch(
  '/:id',
  handler(async (req, res) => {
    const user = currentUser(req);
    const incident = await loadVisibleIncident(user, req.params.id!);
    const rights = rightsFor(user, incident);
    if (!rights.manage) throw forbidden('Only the lead or an administrator can edit this incident.');
    const body = updateIncidentSchema.parse(req.body);

    const classChange = body.class !== undefined && body.class !== incident.class;
    if (classChange && !rights.admin) {
      throw forbidden('Only an administrator can change the class of an incident.');
    }
    const cls = body.class ?? incident.class;
    const typeChange = body.typeId !== undefined && body.typeId !== incident.typeId;
    if (classChange && !typeChange) throw fieldError('typeId', 'Choose a type in the new class.');
    // FR-13.20, decision of 17 Dec 2026 - ending the 72-hour duty by changing class needs a written reason.
    const removesDuty = classChange && classChangeRemovesDuty(incident, cls);
    const dutyReason = body.dutyRemovalReason?.trim() || null;
    if (removesDuty && !dutyReason) {
      throw fieldError('dutyRemovalReason', 'Say why this incident no longer needs to be reported outside the organization.');
    }
    if (typeChange) await assertType(body.typeId!, cls);

    const details =
      body.details !== undefined || classChange ? parseDetails(cls, body.details) : undefined;
    const region = body.region !== undefined ? body.region : incident.region;
    const location = body.location !== undefined ? body.location : incident.location;
    const applicationIds = body.applicationIds ? unique(body.applicationIds) : incident.applicationIds;
    const added = applicationIds.filter((id) => !incident.applicationIds.includes(id));
    await assertApplications(user, added);
    const appsChanged =
      body.applicationIds !== undefined &&
      (added.length > 0 || applicationIds.length !== incident.applicationIds.length);
    const peopleCount = await prisma.incidentPerson.count({ where: { incidentId: incident.id } });
    assertClassFields(cls, {
      region,
      location,
      applicationIds,
      people: classChange ? peopleCount : 0,
    });

    const changed: string[] = [];
    if (body.title !== undefined) changed.push('title');
    if (body.description !== undefined) changed.push('description');
    if (details !== undefined) changed.push('details');
    if (body.location !== undefined) changed.push('location');
    if (body.region !== undefined) changed.push('region');
    if (appsChanged) changed.push('applications');
    if (typeChange) changed.push('type');

    const due = classChange ? dueUpdate(incident, { class: cls, severity: incident.severity }) : {};

    await prisma.$transaction(async (tx) => {
      // A class change recomputes the external duty, which depends on the status
      // read above: it must not overwrite a rejection made in the meantime.
      const { count } = await tx.incident.updateMany({
        where: { id: incident.id, deletedAt: null, ...(classChange ? { status: incident.status } : {}) },
        data: {
          ...(classChange ? { class: cls } : {}),
          ...(typeChange ? { typeId: body.typeId! } : {}),
          ...(body.title !== undefined ? { title: body.title } : {}),
          ...(body.description !== undefined ? { description: body.description } : {}),
          ...(details !== undefined ? { details: details as Prisma.InputJsonValue } : {}),
          ...(body.location !== undefined ? { location: body.location ?? null } : {}),
          ...(body.region !== undefined ? { region: body.region ?? null } : {}),
          ...due,
        },
      });
      if (count === 0) throw conflict('Someone else changed this incident just now. Reload it and try again.');
      if (appsChanged) {
        await tx.incidentApplication.deleteMany({ where: { incidentId: incident.id } });
        await tx.incidentApplication.createMany({
          data: applicationIds.map((applicationId) => ({ incidentId: incident.id, applicationId })),
        });
      }
      if (classChange) {
        await addEvent(
          tx,
          incident.id,
          user.id,
          'class',
          `Class changed from ${CLASS_LABELS[incident.class]} to ${CLASS_LABELS[cls]}.`,
          { shared: true, fromValue: incident.class, toValue: cls },
        );
        // FR-13.8 / FR-13.17 - a class change changes who can see it.
        await logAccess(incident, user.id, 'class_changed', tx);
      }
      if (appsChanged && (cls === 'service' || incident.class === 'service')) {
        // FR-13.8 - on a service incident the applications decide who can see it.
        await logAccess(incident, user.id, 'applications_changed', tx);
      }
      if ('externalReportDueAt' in due) {
        await addEvent(tx, incident.id, user.id, 'external_duty', externalDutyText(due.externalReportDueAt ?? null));
      }
      if (removesDuty) {
        await addEvent(
          tx,
          incident.id,
          user.id,
          'reason',
          `External reporting duty removed by the class change. Reason: ${dutyReason}`,
        );
      }
      if (changed.length) {
        await addEvent(tx, incident.id, user.id, 'edited', `Edited: ${changed.join(', ')}.`);
      }
    });

    if (removesDuty) {
      await notifyIncident('incident.duty_removed', {
        incidentId: incident.id,
        actorId: user.id,
        actorName: user.name,
      });
    }

    res.json(await detailOrNotFound(user, incident.id));
  }),
);

/** PATCH /api/incidents/:id/status - FR-13.6, FR-13.7 */
incidentsRouter.patch(
  '/:id/status',
  handler(async (req, res) => {
    const user = currentUser(req);
    const incident = await loadVisibleIncident(user, req.params.id!);
    const body = statusSchema.parse(req.body);
    const to = body.status;
    const from = incident.status;

    const state = {
      class: incident.class,
      severity: incident.severity,
      status: from,
      leadId: incident.leadId,
      hasReview: incident.hasReview,
    };
    const check = canIncidentTransition({ to, actor: { role: user.role, userId: user.id }, incident: state });
    if (!check.ok) {
      // A move the lifecycle lists, but not for this person, is a 403; a move
      // nobody may make, or one waiting only on the review, is a 422.
      const listed = INCIDENT_TRANSITIONS.some((t) => t.from === from && t.to === to);
      const allowedOnceReviewed = canIncidentTransition({
        to,
        actor: { role: user.role, userId: user.id },
        incident: { ...state, hasReview: true },
      }).ok;
      throw listed && !allowedOnceReviewed ? forbidden(check.reason) : unprocessable(check.reason);
    }
    const reason = body.reason?.trim() || null;
    const summary = body.resolutionSummary?.trim() || null;
    if (check.needsReason && !reason) throw fieldError('reason', 'Give a reason.');
    if (check.needsSummary && !summary) throw fieldError('resolutionSummary', 'Write a resolution summary.');

    const now = new Date();
    const current = await prisma.incident.findUniqueOrThrow({
      where: { id: incident.id },
      select: { containedAt: true, resolvedAt: true },
    });
    // FR-13.7 - decided in incident-lifecycle.ts: a service incident with no lead
    // takes its acknowledger as lead, if they can lead; the others never do.
    const takesLead = acknowledgerBecomesLead({
      to,
      actor: { role: user.role, userId: user.id },
      incident: { class: incident.class, leadId: incident.leadId },
    });
    const data: Prisma.IncidentUpdateManyMutationInput & { leadId?: string } = { status: to };
    if (to === 'acknowledged' && !incident.acknowledgedAt) data.acknowledgedAt = now;
    if (takesLead) data.leadId = user.id;
    if (to === 'contained' && !current.containedAt) data.containedAt = now;
    if (to === 'resolved') {
      if (!current.resolvedAt) data.resolvedAt = now;
      data.resolutionSummary = summary;
    }
    if (to === 'closed') data.closedAt = now;
    if (to === 'investigating' && (from === 'resolved' || from === 'closed')) data.closedAt = null;

    const isReopen = to === 'investigating' && (from === 'resolved' || from === 'closed');
    await prisma.$transaction(async (tx) => {
      // Two people moving the same incident at once: only the first wins.
      const { count } = await tx.incident.updateMany({
        where: { id: incident.id, status: from, deletedAt: null },
        data,
      });
      if (count === 0) {
        throw conflict('Someone else changed this incident just now. Reload it and try again.');
      }
      const text =
        to === 'rejected'
          ? `Rejected as not an incident: ${reason}`
          : isReopen
            ? `Reopened: ${INCIDENT_STATUS_LABELS[from]} to ${INCIDENT_STATUS_LABELS[to]}.`
            : `${INCIDENT_STATUS_LABELS[from]} to ${INCIDENT_STATUS_LABELS[to]}.`;
      await addEvent(tx, incident.id, user.id, 'status', text, { shared: true, fromValue: from, toValue: to });
      if (to === 'rejected') {
        // FR-13.20 - not an incident, so nothing to report outside. A duty with
        // every audience settled keeps its due date (keepsDueDate); what was
        // recorded is never removed.
        const cleared = await tx.incident.updateMany({
          where: {
            id: incident.id,
            externalReportDueAt: { not: null },
            OR: EXTERNAL_AUDIENCES.map((audience) => ({ externalNotices: { none: { audience } } })),
          },
          data: { externalReportDueAt: null, externalReminderSentAt: null, externalOverdueSentAt: null },
        });
        if (cleared.count) await addEvent(tx, incident.id, user.id, 'external_duty', externalDutyText(null));
      }
      // A reopen reason is for those working the incident, not the reporter.
      if (isReopen && reason) await addEvent(tx, incident.id, user.id, 'reason', `Reopen reason: ${reason}`);
      if (takesLead) {
        await addEvent(tx, incident.id, user.id, 'lead', `${user.name} is now the lead.`, {
          shared: true,
          fromValue: null,
          toValue: user.id,
        });
        await logAccess(incident, user.id, 'lead_changed', tx);
      }
    });

    const ctx = { incidentId: incident.id, actorId: user.id, actorName: user.name };
    await notifyIncident('incident.status', ctx);
    if (takesLead) await notifyIncident('incident.lead', { ...ctx, targetUserId: user.id });
    await queueIncidentEmail(incident.id, 'status');

    res.json(await detailOrNotFound(user, incident.id));
  }),
);

/** PATCH /api/incidents/:id/severity - FR-13.5, FR-13.19, FR-13.20 */
incidentsRouter.patch(
  '/:id/severity',
  handler(async (req, res) => {
    const user = currentUser(req);
    const incident = await loadVisibleIncident(user, req.params.id!);
    if (!rightsFor(user, incident).manage) {
      throw forbidden('Only the lead or an administrator can change the severity.');
    }
    const body = severitySchema.parse(req.body);
    if (body.severity === incident.severity) throw unprocessable('The incident already has that severity.');

    const due = dueUpdate(incident, { class: incident.class, severity: body.severity });
    await prisma.$transaction(async (tx) => {
      const { count } = await tx.incident.updateMany({
        where: { id: incident.id, severity: incident.severity, status: incident.status, deletedAt: null },
        data: { severity: body.severity, ...due },
      });
      if (count === 0) throw conflict('Someone else changed this incident just now. Reload it and try again.');
      await addEvent(
        tx,
        incident.id,
        user.id,
        'severity',
        `Severity changed from ${SEVERITY_LABELS[incident.severity]} to ${SEVERITY_LABELS[body.severity]}.`,
        { shared: true, fromValue: incident.severity, toValue: body.severity },
      );
      // FR-13.5 / FR-13.20 - the reason is recorded for those working it.
      await addEvent(tx, incident.id, user.id, 'reason', `Severity reason: ${body.reason}`);
      if ('externalReportDueAt' in due) {
        await addEvent(tx, incident.id, user.id, 'external_duty', externalDutyText(due.externalReportDueAt ?? null));
      }
    });

    await notifyIncident('incident.severity', { incidentId: incident.id, actorId: user.id, actorName: user.name });
    // FR-13.19 - raised into SEV1/SEV2 is the "raised" email; any other change
    // while it is SEV1/SEV2 is a later change, emailed like a status change.
    // (The queue sends nothing once the incident is SEV3 or SEV4.)
    const raised = !isSevere(incident.severity) && isSevere(body.severity);
    await queueIncidentEmail(incident.id, raised ? 'raised' : 'status');

    res.json(await detailOrNotFound(user, incident.id));
  }),
);

/** PATCH /api/incidents/:id/lead - FR-13.7 */
incidentsRouter.patch(
  '/:id/lead',
  handler(async (req, res) => {
    const user = currentUser(req);
    const incident = await loadVisibleIncident(user, req.params.id!);
    const { leadId } = leadSchema.parse(req.body);

    const selfTake =
      user.role === 'dev' && incident.class === 'service' && incident.leadId === null && leadId === user.id;
    if (user.role !== 'admin' && !selfTake) {
      throw forbidden(
        user.role === 'dev' && incident.class === 'service' && incident.leadId === null
          ? 'You can only take the lead yourself.'
          : 'Only an administrator can assign the lead.',
      );
    }
    const lead = await prisma.user.findFirst({
      where: { id: leadId, status: 'active', deletedAt: null, role: { in: ASSIGNABLE_ROLES } },
      select: { id: true, name: true },
    });
    if (!lead) throw fieldError('leadId', 'The lead must be an active developer or administrator.');
    if (incident.leadId === leadId) {
      res.json(await detailOrNotFound(user, incident.id));
      return;
    }

    await prisma.$transaction(async (tx) => {
      const { count } = await tx.incident.updateMany({
        where: { id: incident.id, leadId: incident.leadId, deletedAt: null },
        data: { leadId },
      });
      if (count === 0) throw conflict('Someone else changed the lead just now. Reload it and try again.');
      await addEvent(tx, incident.id, user.id, 'lead', `${lead.name} is now the lead.`, {
        shared: true,
        fromValue: incident.leadId,
        toValue: lead.id,
      });
      await logAccess(incident, user.id, 'lead_changed', tx);
    });

    await notifyIncident('incident.lead', {
      incidentId: incident.id,
      actorId: user.id,
      actorName: user.name,
      targetUserId: lead.id,
    });
    await queueIncidentEmail(incident.id, 'lead');

    res.json(await detailOrNotFound(user, incident.id));
  }),
);

/** POST /api/incidents/:id/participants - FR-13.7, admin. */
incidentsRouter.post(
  '/:id/participants',
  handler(async (req, res) => {
    const user = currentUser(req);
    const incident = await loadVisibleIncident(user, req.params.id!);
    if (!can(user.role, 'incident.manage')) throw forbidden('Only an administrator can add participants.');
    const { userId } = participantSchema.parse(req.body);
    const person = await prisma.user.findFirst({
      where: { id: userId, status: 'active', deletedAt: null, role: { in: ASSIGNABLE_ROLES } },
      select: { id: true, name: true },
    });
    // Decision of 17 Dec 2026 - participation counts only for a role that can take part.
    if (!person) throw fieldError('userId', 'Choose an active developer or administrator.');

    if (!incident.participantIds.includes(userId)) {
      await prisma.$transaction(async (tx) => {
        await tx.incidentParticipant.create({ data: { incidentId: incident.id, userId } });
        await addEvent(tx, incident.id, user.id, 'participant', `${person.name} was added as a participant.`, {
          toValue: userId,
        });
        await logAccess(incident, user.id, 'participant_added', tx);
      });
      await notifyIncident('incident.participant', {
        incidentId: incident.id,
        actorId: user.id,
        actorName: user.name,
        targetUserId: userId,
      });
    }
    res.json(await detailOrNotFound(user, incident.id));
  }),
);

/** DELETE /api/incidents/:id/participants/:userId - admin. */
incidentsRouter.delete(
  '/:id/participants/:userId',
  handler(async (req, res) => {
    const user = currentUser(req);
    const incident = await loadVisibleIncident(user, req.params.id!);
    if (!can(user.role, 'incident.manage')) throw forbidden('Only an administrator can remove participants.');
    const userId = req.params.userId!;
    if (!incident.participantIds.includes(userId)) throw notFound('That person is not a participant.');
    const person = await prisma.user.findUnique({ where: { id: userId }, select: { name: true } });
    await prisma.$transaction(async (tx) => {
      await tx.incidentParticipant.deleteMany({ where: { incidentId: incident.id, userId } });
      await addEvent(tx, incident.id, user.id, 'participant', `${person?.name ?? 'A participant'} was removed.`, {
        fromValue: userId,
      });
      await logAccess(incident, user.id, 'participant_removed', tx);
    });
    res.json(await detailOrNotFound(user, incident.id));
  }),
);

/** POST /api/incidents/:id/timeline - FR-13.10: append-only notes. */
incidentsRouter.post(
  '/:id/timeline',
  handler(async (req, res) => {
    const user = currentUser(req);
    const incident = await loadVisibleIncident(user, req.params.id!);
    if (!rightsFor(user, incident).respond) {
      throw forbidden('Only the lead, participants and administrators can add to the timeline.');
    }
    const body = noteSchema.parse(req.body);
    const happenedAt = body.happenedAt ?? new Date();
    if (happenedAt.getTime() > Date.now() + 60_000) {
      throw fieldError('happenedAt', 'The time cannot be in the future.');
    }
    await addEvent(prisma, incident.id, user.id, 'note', body.text, { shared: body.shared, happenedAt });
    // FR-13.14 - only a shared note is news to the reporter.
    if (body.shared) {
      await notifyIncident('incident.note', { incidentId: incident.id, actorId: user.id, actorName: user.name });
    }
    res.status(201).json(await detailOrNotFound(user, incident.id));
  }),
);

/** POST /api/incidents/:id/issues - FR-13.11 */
incidentsRouter.post(
  '/:id/issues',
  handler(async (req, res) => {
    const user = currentUser(req);
    const incident = await loadVisibleIncident(user, req.params.id!);
    if (!rightsFor(user, incident).respond) {
      throw forbidden('Only the lead, participants and administrators can link issues.');
    }
    const body = linkIssueSchema.parse(req.body);
    const issue = await findIssue(user, body);
    await prisma.$transaction(async (tx) => {
      const existing = await tx.incidentIssue.findUnique({
        where: { incidentId_issueReportId: { incidentId: incident.id, issueReportId: issue.id } },
      });
      if (existing) return;
      await tx.incidentIssue.create({ data: { incidentId: incident.id, issueReportId: issue.id } });
      // The number stays out of the text: not every responder can see the issue.
      await addEvent(tx, incident.id, user.id, 'issue_link', 'Linked an issue.', { toValue: issue.id });
    });
    res.json(await detailOrNotFound(user, incident.id));
  }),
);

/** DELETE /api/incidents/:id/issues/:issueId */
incidentsRouter.delete(
  '/:id/issues/:issueId',
  handler(async (req, res) => {
    const user = currentUser(req);
    const incident = await loadVisibleIncident(user, req.params.id!);
    if (!rightsFor(user, incident).respond) {
      throw forbidden('Only the lead, participants and administrators can unlink issues.');
    }
    const issueId = req.params.issueId!;
    if (!uuid.safeParse(issueId).success || !(await canViewIssue(user, issueId))) {
      throw notFound('That issue does not exist, or you cannot see it.');
    }
    const { count } = await prisma.incidentIssue.deleteMany({
      where: { incidentId: incident.id, issueReportId: issueId },
    });
    if (count === 0) throw notFound('That issue is not linked to this incident.');
    await addEvent(prisma, incident.id, user.id, 'issue_link', 'Unlinked an issue.', { fromValue: issueId });
    res.json(await detailOrNotFound(user, incident.id));
  }),
);

/** PUT /api/incidents/:id/review - FR-13.12 */
incidentsRouter.put(
  '/:id/review',
  handler(async (req, res) => {
    const user = currentUser(req);
    const incident = await loadVisibleIncident(user, req.params.id!);
    if (!rightsFor(user, incident).manage) {
      throw forbidden('Only the lead or an administrator can write the review.');
    }
    const body = reviewSchema.parse(req.body);
    await prisma.$transaction(async (tx) => {
      await tx.incidentReview.upsert({
        where: { incidentId: incident.id },
        create: { incidentId: incident.id, ...body, updatedById: user.id },
        update: { ...body, updatedById: user.id },
      });
      await addEvent(
        tx,
        incident.id,
        user.id,
        'review',
        incident.hasReview ? 'Post-incident review updated.' : 'Post-incident review written.',
      );
    });
    res.json(await detailOrNotFound(user, incident.id));
  }),
);

/** FR-13.13, FR-13.15 - called after the visibility and rights checks, never before. */
function assertTakesFollowUps(status: IncidentStatus) {
  if (!takesFollowUps(status)) {
    throw conflict('This incident was rejected. Its follow-up actions are kept as history and cannot be changed.');
  }
}

/** POST /api/incidents/:id/actions - FR-13.13 */
incidentsRouter.post(
  '/:id/actions',
  handler(async (req, res) => {
    const user = currentUser(req);
    const incident = await loadVisibleIncident(user, req.params.id!);
    if (!rightsFor(user, incident).respond) {
      throw forbidden('Only the lead, participants and administrators can add follow-up actions.');
    }
    assertTakesFollowUps(incident.status);
    const body = createActionSchema.parse(req.body);
    await assertOwner(incident, body.ownerId);
    if (body.issueId) await findIssue(user, { issueId: body.issueId });

    await prisma.$transaction(async (tx) => {
      await tx.incidentAction.create({
        data: {
          incidentId: incident.id,
          description: body.description,
          ownerId: body.ownerId,
          dueDate: new Date(`${body.dueDate}T00:00:00Z`),
          issueReportId: body.issueId ?? null,
        },
      });
      await addEvent(tx, incident.id, user.id, 'action', 'Follow-up action added.');
    });
    await notifyIncident('incident.action_assigned', {
      incidentId: incident.id,
      actorId: user.id,
      actorName: user.name,
      targetUserId: body.ownerId,
    });
    res.status(201).json(await detailOrNotFound(user, incident.id));
  }),
);

/** PATCH /api/incidents/:id/actions/:actionId - FR-13.13 */
incidentsRouter.patch(
  '/:id/actions/:actionId',
  handler(async (req, res) => {
    const user = currentUser(req);
    const incident = await loadVisibleIncident(user, req.params.id!);
    const actionId = req.params.actionId!;
    const action = uuid.safeParse(actionId).success
      ? await prisma.incidentAction.findFirst({ where: { id: actionId, incidentId: incident.id } })
      : null;
    const rights = rightsFor(user, incident);
    // An action the viewer may not see does not exist for them either.
    if (!action || (!rights.respond && action.ownerId !== user.id)) {
      throw notFound('That action does not exist.');
    }
    assertTakesFollowUps(incident.status);
    const body = updateActionSchema.parse(req.body);
    if (!rights.respond) {
      const others = (['description', 'ownerId', 'dueDate', 'issueId'] as const).filter((k) => body[k] !== undefined);
      if (others.length || body.state === 'open') {
        throw forbidden('As the owner you can mark this action done or dropped.');
      }
    }

    const state = body.state ?? action.state;
    const droppedReason =
      state === 'dropped' ? (body.droppedReason ?? (action.state === 'dropped' ? action.droppedReason : null)) : null;
    if (state === 'dropped' && !droppedReason) throw fieldError('droppedReason', 'Say why the action is dropped.');

    const ownerChange = body.ownerId !== undefined && body.ownerId !== action.ownerId;
    if (ownerChange) await assertOwner(incident, body.ownerId!);
    const dueChange = body.dueDate !== undefined && body.dueDate !== dateString(action.dueDate);
    if (body.issueId) await findIssue(user, { issueId: body.issueId });
    const edited =
      ownerChange ||
      dueChange ||
      (body.description !== undefined && body.description !== action.description) ||
      (body.issueId !== undefined && body.issueId !== action.issueReportId) ||
      droppedReason !== action.droppedReason;

    await prisma.$transaction(async (tx) => {
      await tx.incidentAction.update({
        where: { id: action.id },
        data: {
          ...(body.description !== undefined ? { description: body.description } : {}),
          ...(ownerChange ? { ownerId: body.ownerId! } : {}),
          ...(dueChange ? { dueDate: new Date(`${body.dueDate}T00:00:00Z`) } : {}),
          ...(body.issueId !== undefined ? { issueReportId: body.issueId } : {}),
          // The overdue notice goes out once per owner and due date.
          ...(ownerChange || dueChange ? { overdueNotifiedAt: null } : {}),
          state,
          droppedReason,
          doneAt: state === 'done' ? (action.doneAt ?? new Date()) : null,
        },
      });
      if (state !== action.state) {
        await addEvent(tx, incident.id, user.id, 'action', `Follow-up action marked ${state}.`, {
          fromValue: action.state,
          toValue: state,
        });
      } else if (edited) {
        // FR-13.16 - the timeline is how retention knows an incident was updated.
        await addEvent(tx, incident.id, user.id, 'action', 'Follow-up action edited.');
      }
    });
    if (ownerChange) {
      await notifyIncident('incident.action_assigned', {
        incidentId: incident.id,
        actorId: user.id,
        actorName: user.name,
        targetUserId: body.ownerId!,
      });
    }
    res.json(await detailOrNotFound(user, incident.id));
  }),
);

/** POST /api/incidents/:id/people - FR-13.16, field and safety only. */
incidentsRouter.post(
  '/:id/people',
  handler(async (req, res) => {
    const user = currentUser(req);
    const incident = await loadVisibleIncident(user, req.params.id!);
    if (!rightsFor(user, incident).seePeople) {
      throw forbidden('Only the lead or an administrator can record the people involved.');
    }
    if (incident.class !== 'field_safety') {
      throw unprocessable('People involved are recorded only on a field and safety incident.');
    }
    const body = personSchema.parse(req.body);
    await prisma.$transaction(async (tx) => {
      await tx.incidentPerson.create({
        data: { incidentId: incident.id, role: body.role, name: body.name, contact: body.contact ?? null },
      });
      // No name in the timeline: it must be removable with the person (FR-13.16).
      await addEvent(tx, incident.id, user.id, 'people', 'A person involved was added.');
    });
    res.status(201).json(await detailOrNotFound(user, incident.id));
  }),
);

/** DELETE /api/incidents/:id/people/:personId */
incidentsRouter.delete(
  '/:id/people/:personId',
  handler(async (req, res) => {
    const user = currentUser(req);
    const incident = await loadVisibleIncident(user, req.params.id!);
    if (!rightsFor(user, incident).seePeople) {
      throw forbidden('Only the lead or an administrator can remove the people involved.');
    }
    const personId = req.params.personId!;
    const { count } = uuid.safeParse(personId).success
      ? await prisma.incidentPerson.deleteMany({ where: { id: personId, incidentId: incident.id } })
      : { count: 0 };
    if (count === 0) throw notFound('That person is not recorded on this incident.');
    await addEvent(prisma, incident.id, user.id, 'people', 'A person involved was removed.');
    res.json(await detailOrNotFound(user, incident.id));
  }),
);

/**
 * PATCH /api/incidents/:id/external-report - FR-13.20, admin. Records one
 * audience: told (when, to whom, the reference), or none affected (with a
 * reason; never the authority). Sending it again corrects the record. The
 * reminders stop by themselves once all three audiences are settled.
 */
incidentsRouter.patch(
  '/:id/external-report',
  handler(async (req, res) => {
    const user = currentUser(req);
    const incident = await loadVisibleIncident(user, req.params.id!);
    if (!can(user.role, 'incident.manage')) {
      throw forbidden('Only an administrator can record the external report.');
    }
    if (!incident.externalReportDueAt && incident.notices.length === 0) {
      throw unprocessable('This incident does not need to be reported outside the organization.');
    }
    const body = externalNoticeSchema.parse(req.body);
    const label = EXTERNAL_AUDIENCE_LABELS[body.audience];
    const now = new Date();
    const existing = incident.notices.find((n) => n.audience === body.audience) ?? null;

    let data: {
      outcome: 'told' | 'none_affected';
      toldAt: Date | null;
      recipient: string | null;
      reference: string | null;
      noneReason: string | null;
      settledAt: Date;
    };
    if (body.outcome === 'told') {
      if (body.toldAt.getTime() > now.getTime() + 60_000) {
        throw fieldError('toldAt', 'The time cannot be in the future.');
      }
      if (body.toldAt < incident.detectedAt) {
        throw fieldError('toldAt', 'They cannot have been told before the incident was noticed.');
      }
      data = {
        outcome: 'told',
        toldAt: body.toldAt,
        recipient: body.recipient,
        reference: body.reference,
        noneReason: null,
        settledAt: body.toldAt,
      };
    } else {
      if (!canMarkNoneAffected(body.audience)) {
        throw fieldError('outcome', 'The national cyber security authority must always be told.');
      }
      // Settled when the decision is recorded, never backdated: a correction of
      // the reason keeps the original time.
      data = {
        outcome: 'none_affected',
        toldAt: null,
        recipient: null,
        reference: null,
        noneReason: body.reason,
        settledAt: existing?.outcome === 'none_affected' ? existing.settledAt : now,
      };
    }

    await prisma.$transaction(async (tx) => {
      await tx.incidentExternalNotice.upsert({
        where: { incidentId_audience: { incidentId: incident.id, audience: body.audience } },
        create: { incidentId: incident.id, audience: body.audience, recordedById: user.id, ...data },
        update: { recordedById: user.id, ...data },
      });
      const what = data.outcome === 'told' ? `${label}: told.` : `${label}: none affected.`;
      await addEvent(
        tx,
        incident.id,
        user.id,
        'external_report',
        existing ? `External report corrected. ${what}` : `External report recorded. ${what}`,
        { fromValue: existing?.outcome ?? null, toValue: `${body.audience}:${data.outcome}` },
      );
    });
    res.json(await detailOrNotFound(user, incident.id));
  }),
);

/** POST /api/incidents/:id/attachments - FR-13.2, NFR-3, NFR-10 */
incidentsRouter.post(
  '/:id/attachments',
  uploadFiles,
  handler(async (req, res) => {
    const user = currentUser(req);
    const incident = await loadVisibleIncident(user, req.params.id!);
    const rights = rightsFor(user, incident);
    if (!rights.respond && incident.reporterId !== user.id) {
      throw forbidden('Only the reporter, the lead, participants and administrators can add files.');
    }
    const files = (req.files as Express.Multer.File[] | undefined) ?? [];
    if (files.length === 0) throw unprocessable('Choose at least one file.');
    // FR-13.2 / FR-1.2 - at most 10 files per incident, counting those already there.
    const assertRoom = async (client: Tx) => {
      const existing = await client.incidentAttachment.count({ where: { incidentId: incident.id } });
      if (existing + files.length > MAX_FILES) {
        throw unprocessable(`An incident can hold at most ${MAX_FILES} attachments.`);
      }
    };
    // Checked before anything is written to disk, and again under a row lock.
    await assertRoom(prisma);

    const stored = await storeAll(files);
    try {
      await prisma.$transaction(async (tx) => {
        // Updating the row locks it, so two uploads at once are counted in turn.
        await tx.incident.update({ where: { id: incident.id }, data: { updatedAt: new Date() } });
        await assertRoom(tx);
        await tx.incidentAttachment.createMany({
          data: stored.map((s) => ({ ...s, incidentId: incident.id })),
        });
        await addEvent(
          tx,
          incident.id,
          user.id,
          'attachment',
          stored.length === 1 ? 'Added a file.' : `Added ${stored.length} files.`,
          { shared: true },
        );
      });
    } catch (error) {
      await removeFiles(stored);
      throw error;
    }
    res.status(201).json(await detailOrNotFound(user, incident.id));
  }),
);

/** DELETE /api/incidents/:id - FR-13.17: a soft delete with a reason, admin. */
incidentsRouter.delete(
  '/:id',
  handler(async (req, res) => {
    const user = currentUser(req);
    const incident = await loadVisibleIncident(user, req.params.id!);
    if (!can(user.role, 'incident.manage')) throw forbidden('Only an administrator can delete an incident.');
    const { reason } = deleteSchema.parse(req.body ?? {});
    await prisma.$transaction(async (tx) => {
      await tx.incident.update({
        where: { id: incident.id },
        data: { deletedAt: new Date(), deletedById: user.id, deleteReason: reason },
      });
      await addEvent(tx, incident.id, user.id, 'deleted', `Deleted: ${reason}`);
      await logAccess(incident, user.id, 'deleted', tx);
    });
    res.json({ id: incident.id, number: incident.number, deleted: true });
  }),
);

/** POST /api/incidents/:id/restore - admin; to anyone else a deleted incident does not exist. */
incidentsRouter.post(
  '/:id/restore',
  handler(async (req, res) => {
    const user = currentUser(req);
    const id = req.params.id!;
    const incident =
      user.role === 'admin' && uuid.safeParse(id).success
        ? await prisma.incident.findFirst({
            where: { id, deletedAt: { not: null } },
            select: { id: true, number: true },
          })
        : null;
    if (!incident) throw notFound('That incident is not in the deleted list.');
    await prisma.$transaction(async (tx) => {
      await tx.incident.update({
        where: { id: incident.id },
        data: { deletedAt: null, deletedById: null, deleteReason: null },
      });
      await addEvent(tx, incident.id, user.id, 'restored', 'Restored.');
      await logAccess(incident, user.id, 'restored', tx);
    });
    res.json(await detailOrNotFound(user, incident.id));
  }),
);

/** GET /api/incidents/:id/access-log - FR-13.17, admin only. */
incidentsRouter.get(
  '/:id/access-log',
  handler(async (req, res) => {
    const user = currentUser(req);
    const id = req.params.id!;
    if (!can(user.role, 'incident.manage')) {
      await loadVisibleIncident(user, id); // 404 if they cannot see it at all
      throw forbidden('Only an administrator can read the access log.');
    }
    const query = z
      .object({
        page: z.coerce.number().int().positive().default(1),
        perPage: z.coerce.number().int().min(5).max(100).default(50),
      })
      .parse(req.query);
    const exists = uuid.safeParse(id).success
      ? await prisma.incident.count({ where: { id } })
      : 0;
    if (!exists) throw notFound(NOT_FOUND);
    const where = { incidentId: id };
    const [total, rows] = await Promise.all([
      prisma.incidentAccessLog.count({ where }),
      prisma.incidentAccessLog.findMany({
        where,
        orderBy: { at: 'desc' },
        skip: (query.page - 1) * query.perPage,
        take: query.perPage,
      }),
    ]);
    const users = await prisma.user.findMany({
      where: { id: { in: [...new Set(rows.map((r) => r.userId).filter((x): x is string => x !== null))] } },
      select: { id: true, name: true },
    });
    const names = new Map(users.map((u) => [u.id, u]));
    res.json(
      paginated(
        rows.map((r) => ({
          id: String(r.id),
          action: r.action,
          at: r.at,
          user: r.userId ? (names.get(r.userId) ?? { id: r.userId, name: 'Removed user' }) : null,
        })),
        total,
        query.page,
        query.perPage,
      ),
    );
  }),
);

/* ------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* ------------------------------------------------------------------------- */

function unique<T>(values: T[]): T[] {
  return [...new Set(values)];
}

/** A validation failure in the same shape as a Zod one, so the form can place it. */
function fieldError(field: string, message: string) {
  return unprocessable(message, [{ field, message }]);
}

async function assertType(typeId: number, cls: IncidentClass) {
  const type = await prisma.incidentType.findUnique({ where: { id: typeId } });
  if (!type || !type.active) throw fieldError('typeId', 'That type is not available.');
  if (type.class !== cls) throw fieldError('typeId', 'That type belongs to another class.');
}

/** Applications the report form may offer: a reporter's own, or every active one for staff (Q2). */
async function formApplications(user: AuthUser) {
  return prisma.application.findMany({
    where: {
      active: true,
      ...(user.role === 'user' ? { users: { some: { userId: user.id } } } : {}),
    },
    select: { id: true, name: true },
    orderBy: { name: 'asc' },
  });
}

async function assertApplications(user: AuthUser, ids: number[]) {
  if (ids.length === 0) return;
  const offered = await formApplications(user);
  const ok = new Set(offered.map((a) => a.id));
  if (ids.some((id) => !ok.has(id))) {
    throw fieldError('applicationIds', 'Choose from the applications offered.');
  }
}

/** FR-13.3 - the fields one class needs and another may not have. */
function assertClassFields(
  cls: IncidentClass,
  v: { region: string | null; location: string | null; applicationIds: number[]; people: number },
) {
  if (cls === 'service' && v.applicationIds.length === 0) {
    throw fieldError('applicationIds', 'Choose at least one affected application.');
  }
  if (cls === 'field_safety') {
    if (!v.region) throw fieldError('region', 'Give the region.');
    if (!v.location) throw fieldError('location', 'Give the place.');
  }
  if (cls !== 'field_safety' && v.people > 0) {
    throw fieldError('people', 'People involved are recorded only on a field and safety incident.');
  }
}

/**
 * FR-13.20 - the external-report fields after a class or severity change (never
 * a new duty on a rejected record: externalReportDueAt says so).
 * Empty when nothing changes. Once all three audiences are settled, the due
 * date is kept even when the duty would otherwise go away (keepsDueDate); a moved due date resets
 * the reminder stamps so the scheduler warns again.
 */
function dueUpdate(
  incident: LoadedIncident,
  next: { class: IncidentClass; severity: IncidentSeverity },
): { externalReportDueAt?: Date | null; externalReminderSentAt?: null; externalOverdueSentAt?: null } {
  const due = externalReportDueAt({ ...next, status: incident.status, detectedAt: incident.detectedAt });
  if (due === null && keepsDueDate(incident.notices)) return {};
  if ((due?.getTime() ?? null) === (incident.externalReportDueAt?.getTime() ?? null)) return {};
  return { externalReportDueAt: due, externalReminderSentAt: null, externalOverdueSentAt: null };
}

function externalDutyText(due: Date | null) {
  return due
    ? `This incident must be reported outside the organization by ${due.toISOString()}.`
    : 'This incident no longer needs to be reported outside the organization.';
}

async function storeAll(files: Express.Multer.File[]): Promise<StoredFile[]> {
  // Validate and write every file before the transaction, so a rejected upload
  // never leaves a half-created record behind.
  const stored: StoredFile[] = [];
  try {
    for (const file of files) stored.push(await storeFile(file, 'incidents'));
  } catch (error) {
    await removeFiles(stored);
    throw error;
  }
  return stored;
}

async function removeFiles(stored: StoredFile[]) {
  await Promise.all(stored.map((s) => deleteStoredFile(s.path).catch(() => undefined)));
}

/** An issue the caller can see, by id or number; anything else is "not found". */
async function findIssue(user: AuthUser, body: { issueId?: string | undefined; issueNumber?: string | undefined }) {
  let issue: { id: string } | null = null;
  if (body.issueId) {
    issue = await prisma.issueReport.findFirst({ where: { id: body.issueId, ...notDeleted }, select: { id: true } });
  } else if (body.issueNumber) {
    const raw = body.issueNumber.trim();
    const number = /^IR-/i.test(raw) ? raw.toUpperCase() : `IR-${raw.padStart(5, '0')}`;
    issue = await prisma.issueReport.findFirst({ where: { issueNumber: number, ...notDeleted }, select: { id: true } });
  }
  if (!issue || !(await canViewIssue(user, issue.id))) {
    throw notFound('That issue does not exist, or you cannot see it.');
  }
  return issue;
}

/** Active users who can already see this incident (FR-13.13 action owners). */
async function usersWhoCanSee(incident: LoadedIncident) {
  const users = await prisma.user.findMany({
    where: { status: 'active', deletedAt: null },
    select: { id: true, name: true, role: true, applications: { select: { applicationId: true } } },
    orderBy: { name: 'asc' },
  });
  return users
    .filter((u) => canSeeIncidentShape(u, incident, u.applications.map((a) => a.applicationId)))
    .map(({ id, name, role }) => ({ id, name, role }));
}

async function assertOwner(incident: LoadedIncident, ownerId: string) {
  const owner = await prisma.user.findFirst({
    where: { id: ownerId, status: 'active', deletedAt: null },
    select: { id: true, role: true, applications: { select: { applicationId: true } } },
  });
  if (!owner || !canSeeIncidentShape(owner, incident, owner.applications.map((a) => a.applicationId))) {
    throw fieldError('ownerId', 'The owner must be an active person who can already see this incident.');
  }
}
