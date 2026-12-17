import type { IncidentClass, IncidentStatus, Prisma } from '@prisma/client';
import type { ExternalAudience } from '../../domain/incident-rules.js';
import { prisma, type Tx } from '../../prisma.js';
import type { AuthUser } from '../../middleware/auth.js';
import { notFound } from '../../lib/errors.js';
import { issueVisibilityFilter } from '../../domain/visibility.js';
import {
  incidentRights,
  incidentVisibilityFilter,
  isRestricted,
  offeredRights,
} from '../../domain/incident-visibility.js';
import { availableIncidentTransitions } from '../../domain/incident-lifecycle.js';
import {
  ACK_TARGETS,
  ackState,
  CLASS_LABELS,
  classChangeRemovesDuty,
  EXTERNAL_AUDIENCE_LABELS,
  EXTERNAL_AUDIENCES,
  externalSettledAt,
  externalState,
  isLateNotice,
  outstandingAudiences,
  INCIDENT_STATUS_LABELS,
  SEVERITY_LABELS,
  isActionOverdue,
  takesFollowUps,
} from '../../domain/incident-rules.js';
import type { ListIncidentsQuery } from './schemas.js';

/**
 * FR-13 - shared pieces of the incident routes: the list filter, the response
 * shapes and the timeline and access-log writers. Who may see what is decided
 * in domain/incident-visibility.ts; this file only applies it.
 *
 * NFR-10 - nothing here writes incident text to the application log.
 */

const DAY = 86_400_000;
const NOT_FOUND = 'That incident does not exist, or you cannot see it.';

export const userRef = { select: { id: true, name: true } } as const;

/* ------------------------------------------------------------------------- */
/* List                                                                        */
/* ------------------------------------------------------------------------- */

export async function buildIncidentWhere(
  user: AuthUser,
  q: ListIncidentsQuery,
): Promise<Prisma.IncidentWhereInput> {
  // FR-8.5 / FR-13.17 - the deleted list is for admins; the route checks that.
  const base: Prisma.IncidentWhereInput = q.deleted
    ? { deletedAt: { not: null } }
    : await incidentVisibilityFilter(user);

  const and: Prisma.IncidentWhereInput[] = [base];
  if (q.class) and.push({ class: q.class });
  if (q.typeId) and.push({ typeId: q.typeId });
  if (q.severity) and.push({ severity: q.severity });
  if (q.status) and.push({ status: q.status });
  if (q.applicationId) and.push({ applications: { some: { applicationId: q.applicationId } } });
  if (q.region) and.push({ region: { equals: q.region, mode: 'insensitive' } });
  if (q.leadId) and.push({ leadId: q.leadId });
  if (q.from) and.push({ createdAt: { gte: new Date(`${q.from}T00:00:00Z`) } });
  if (q.to) and.push({ createdAt: { lt: new Date(Date.parse(`${q.to}T00:00:00Z`) + DAY) } });
  if (q.search) {
    and.push({
      OR: [
        { number: { contains: q.search, mode: 'insensitive' } },
        { title: { contains: q.search, mode: 'insensitive' } },
        { description: { contains: q.search, mode: 'insensitive' } },
      ],
    });
  }
  return { AND: and };
}

export function incidentOrderBy(
  sort: ListIncidentsQuery['sort'],
  direction: 'asc' | 'desc',
): Prisma.IncidentOrderByWithRelationInput[] {
  return [{ [sort]: direction }, { number: 'desc' }];
}

export const incidentListSelect = {
  id: true,
  number: true,
  class: true,
  title: true,
  severity: true,
  status: true,
  region: true,
  location: true,
  occurredAt: true,
  detectedAt: true,
  createdAt: true,
  updatedAt: true,
  acknowledgedAt: true,
  containedAt: true,
  resolvedAt: true,
  closedAt: true,
  externalReportDueAt: true,
  externalNotices: { select: { audience: true, outcome: true, settledAt: true } },
  deletedAt: true,
  reporterId: true,
  leadId: true,
  type: { select: { id: true, name: true, active: true } },
  reporter: userRef,
  lead: userRef,
  applications: { select: { application: { select: { id: true, name: true } } } },
  participants: { select: { userId: true } },
  review: { select: { incidentId: true } },
} satisfies Prisma.IncidentSelect;

type ListRow = Prisma.IncidentGetPayload<{ select: typeof incidentListSelect }>;

/** The fields every viewer of an incident may see, plus what this viewer may do. */
export function shapeListItem(row: ListRow, user: AuthUser, now = new Date()) {
  const participantIds = row.participants.map((p) => p.userId);
  return {
    id: row.id,
    number: row.number,
    class: row.class,
    classLabel: CLASS_LABELS[row.class],
    type: row.type,
    title: row.title,
    severity: row.severity,
    severityLabel: SEVERITY_LABELS[row.severity],
    status: row.status,
    statusLabel: INCIDENT_STATUS_LABELS[row.status],
    region: row.region,
    location: row.location,
    occurredAt: row.occurredAt,
    detectedAt: row.detectedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    acknowledgedAt: row.acknowledgedAt,
    containedAt: row.containedAt,
    resolvedAt: row.resolvedAt,
    closedAt: row.closedAt,
    reporter: row.reporter,
    lead: row.lead,
    applications: row.applications.map((a) => a.application),
    ackState: ackState(row, now),
    external: externalSummary(row.externalReportDueAt, row.externalNotices, now),
    isDeleted: row.deletedAt !== null,
    availableTransitions:
      row.deletedAt === null
        ? availableIncidentTransitions(
            { role: user.role, userId: user.id },
            {
              class: row.class,
              severity: row.severity,
              status: row.status,
              leadId: row.leadId,
              hasReview: row.review !== null,
            },
          )
        : [],
    rights: offeredRights(
      incidentRights(user, { leadId: row.leadId, participantIds }),
      row.deletedAt !== null,
    ),
  };
}

/**
 * FR-13.20 - the external duty as any viewer of the incident may see it: the
 * deadline, the overall state, and for each audience whether and when it was
 * settled. To whom, the reference and the reason are added for admins only.
 */
export function externalSummary(
  dueAt: Date | null,
  notices: { audience: ExternalAudience; outcome: 'told' | 'none_affected'; settledAt: Date }[],
  now = new Date(),
) {
  const state = externalState({ externalReportDueAt: dueAt, notices }, now);
  const byAudience = new Map(notices.map((n) => [n.audience, n]));
  return {
    dueAt,
    state,
    /** When the last audience was settled; null while any is outstanding. */
    reportedAt: externalSettledAt(notices),
    outstanding: dueAt ? outstandingAudiences(notices) : [],
    audiences: EXTERNAL_AUDIENCES.map((audience) => {
      const n = byAudience.get(audience);
      return {
        audience,
        label: EXTERNAL_AUDIENCE_LABELS[audience],
        outcome: n?.outcome ?? null,
        settledAt: n?.settledAt ?? null,
        late: n ? isLateNotice(n, dueAt) : false,
      };
    }),
  };
}

/* ------------------------------------------------------------------------- */
/* Loading for a write                                                         */
/* ------------------------------------------------------------------------- */

export type LoadedIncident = {
  id: string;
  number: string;
  class: IncidentClass;
  typeId: number;
  severity: import('@prisma/client').IncidentSeverity;
  status: IncidentStatus;
  reporterId: string;
  leadId: string | null;
  region: string | null;
  location: string | null;
  details: Prisma.JsonValue;
  detectedAt: Date;
  acknowledgedAt: Date | null;
  externalReportDueAt: Date | null;
  /** FR-13.20 - the audiences already settled. */
  notices: { audience: ExternalAudience; outcome: 'told' | 'none_affected'; settledAt: Date }[];
  participantIds: string[];
  applicationIds: number[];
  hasReview: boolean;
};

/**
 * NFR-10 - the incident as this viewer may reach it, or a 404. Every write
 * starts here, so a restricted incident answers "not found" to a write as well
 * as to a read; a visible incident the viewer may not change answers 403.
 */
export async function loadVisibleIncident(user: AuthUser, id: string): Promise<LoadedIncident> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound(NOT_FOUND);
  const filter = await incidentVisibilityFilter(user);
  const row = await prisma.incident.findFirst({
    where: { AND: [{ id }, filter] },
    select: {
      id: true,
      number: true,
      class: true,
      typeId: true,
      severity: true,
      status: true,
      reporterId: true,
      leadId: true,
      region: true,
      location: true,
      details: true,
      detectedAt: true,
      acknowledgedAt: true,
      externalReportDueAt: true,
      externalNotices: { select: { audience: true, outcome: true, settledAt: true } },
      participants: { select: { userId: true } },
      applications: { select: { applicationId: true } },
      review: { select: { incidentId: true } },
    },
  });
  if (!row) throw notFound(NOT_FOUND);
  const { participants, applications, review, externalNotices, ...rest } = row;
  return {
    ...rest,
    notices: externalNotices,
    participantIds: participants.map((p) => p.userId),
    applicationIds: applications.map((a) => a.applicationId),
    hasReview: review !== null,
  };
}

export function rightsFor(user: AuthUser, incident: LoadedIncident) {
  return incidentRights(user, { leadId: incident.leadId, participantIds: incident.participantIds });
}

/* ------------------------------------------------------------------------- */
/* Timeline and access log                                                     */
/* ------------------------------------------------------------------------- */

/**
 * FR-13.10 - append a timeline entry. There is no update or delete counterpart:
 * a correction is a new entry.
 */
export async function addEvent(
  client: Tx,
  incidentId: string,
  actorId: string | null,
  kind: string,
  text: string,
  opts: { shared?: boolean; fromValue?: string | null; toValue?: string | null; happenedAt?: Date } = {},
) {
  await client.incidentEvent.create({
    data: {
      incidentId,
      actorId,
      kind,
      text,
      shared: opts.shared ?? false,
      fromValue: opts.fromValue ?? null,
      toValue: opts.toValue ?? null,
      ...(opts.happenedAt ? { happenedAt: opts.happenedAt } : {}),
    },
  });
}

/** FR-13.17 - who read a restricted incident, exported, or changed who can see one. */
export type AccessAction =
  | 'read'
  | 'attachment_read'
  | 'export'
  | 'export_with_people'
  | 'class_changed'
  | 'lead_changed'
  | 'participant_added'
  | 'participant_removed'
  | 'applications_changed'
  | 'deleted'
  | 'restored';

export async function logAccess(
  incident: { id: string; number: string },
  userId: string,
  action: AccessAction,
  client: Tx = prisma,
) {
  await client.incidentAccessLog.create({
    data: { incidentId: incident.id, incidentNumber: incident.number, userId, action },
  });
}

/**
 * FR-13.17 - the one place a full restricted record being handed to someone is
 * logged as a read: the GET, and every write that answers with the record. A
 * person who keeps a record open (or saves a few edits in a row) is one read, not
 * dozens: a second 'read' by the same user of the same incident inside this window
 * is not written. Admins are logged like everyone else.
 */
export const READ_LOG_WINDOW_MS = 5 * 60_000;

export async function logRead(
  detail: { id: string; number: string; restricted: boolean },
  userId: string,
  now = new Date(),
) {
  if (!detail.restricted) return;
  const recent = await prisma.incidentAccessLog.findFirst({
    where: {
      incidentId: detail.id,
      userId,
      action: 'read',
      at: { gte: new Date(now.getTime() - READ_LOG_WINDOW_MS) },
    },
    select: { id: true },
  });
  if (!recent) await logAccess(detail, userId, 'read');
}

/* ------------------------------------------------------------------------- */
/* Detail                                                                      */
/* ------------------------------------------------------------------------- */

const detailSelect = {
  ...incidentListSelect,
  typeId: true,
  description: true,
  details: true,
  resolutionSummary: true,
  externalNotices: {
    select: {
      audience: true,
      outcome: true,
      settledAt: true,
      toldAt: true,
      recipient: true,
      reference: true,
      noneReason: true,
      updatedAt: true,
      recordedBy: userRef,
    },
  },
  peoplePurgedAt: true,
  deleteReason: true,
  participants: {
    select: { userId: true, user: { select: { id: true, name: true, role: true } } },
    orderBy: { createdAt: 'asc' },
  },
  people: { select: { id: true, role: true, name: true, contact: true, createdAt: true }, orderBy: { createdAt: 'asc' } },
  events: {
    select: {
      id: true,
      kind: true,
      text: true,
      fromValue: true,
      toValue: true,
      happenedAt: true,
      createdAt: true,
      shared: true,
      actor: userRef,
    },
    orderBy: [{ happenedAt: 'asc' }, { id: 'asc' }],
  },
  review: {
    select: {
      incidentId: true,
      whatHappened: true,
      impact: true,
      rootCause: true,
      wentWell: true,
      wentBadly: true,
      createdAt: true,
      updatedAt: true,
    },
  },
  actions: {
    select: {
      id: true,
      description: true,
      ownerId: true,
      owner: userRef,
      dueDate: true,
      state: true,
      droppedReason: true,
      issueReportId: true,
      doneAt: true,
      createdAt: true,
      updatedAt: true,
    },
    orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
  },
  attachments: {
    select: { id: true, originalName: true, mimeType: true, sizeBytes: true, createdAt: true },
    orderBy: { createdAt: 'asc' },
  },
  issues: { select: { issueReportId: true } },
} satisfies Prisma.IncidentSelect;

type DetailRow = Prisma.IncidentGetPayload<{ select: typeof detailSelect }>;

/** YYYY-MM-DD for a @db.Date column. */
export const dateString = (d: Date) => d.toISOString().slice(0, 10);

/** Issues among `ids` this viewer can see (FR-13.11: a link never widens visibility). */
export async function visibleIssues(user: AuthUser, ids: string[]) {
  if (ids.length === 0) return new Map<string, { id: string; issueNumber: string; issue: string; status: string }>();
  const filter = await issueVisibilityFilter(user);
  const rows = await prisma.issueReport.findMany({
    where: { AND: [{ id: { in: ids } }, filter] },
    select: { id: true, issueNumber: true, issue: true, status: true },
  });
  return new Map(rows.map((r) => [r.id, r]));
}

/**
 * FR-13.9, FR-13.13, FR-13.16, FR-13.19 - the detail as this viewer may see it.
 * Returns null when the viewer cannot see it (the caller answers 404).
 */
export async function incidentDetail(
  user: AuthUser,
  id: string,
  opts: { allowDeleted?: boolean } = {},
) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const filter = await incidentVisibilityFilter(user);
  let row: DetailRow | null = await prisma.incident.findFirst({
    where: { AND: [{ id }, filter] },
    select: detailSelect,
  });
  // FR-13.17 - an admin can still open a deleted incident, to read or restore it.
  if (!row && opts.allowDeleted && user.role === 'admin') {
    row = await prisma.incident.findFirst({
      where: { id, deletedAt: { not: null } },
      select: detailSelect,
    });
  }
  if (!row) return null;
  return shapeDetail(row, user);
}

async function shapeDetail(row: DetailRow, user: AuthUser, now = new Date()) {
  const participantIds = row.participants.map((p) => p.userId);
  // `rights` decides what is shown; `offered` what may be changed (nothing, once deleted).
  const rights = incidentRights(user, { leadId: row.leadId, participantIds });
  const deleted = row.deletedAt !== null;
  const offered = offeredRights(rights, deleted);
  const isReporter = row.reporterId === user.id;
  const base = shapeListItem({ ...row, participants: participantIds.map((userId) => ({ userId })) }, user, now);

  // FR-13.13, FR-13.15 - a rejected record keeps its actions, read-only.
  const followUps = takesFollowUps(row.status);
  const actions = rights.respond ? row.actions : row.actions.filter((a) => a.ownerId === user.id);
  const issueIds = [
    ...row.issues.map((i) => i.issueReportId),
    ...actions.map((a) => a.issueReportId).filter((x): x is string => x !== null),
  ];
  const issues = await visibleIssues(user, issueIds);

  const emailFailures = rights.admin
    ? await prisma.incidentEmail.findMany({
        where: { incidentId: row.id, sentAt: null, lastError: { not: null } },
        select: {
          id: true,
          kind: true,
          attempts: true,
          lastError: true,
          nextAttemptAt: true,
          createdAt: true,
          user: userRef,
        },
        orderBy: { createdAt: 'desc' },
      })
    : null;

  const isRestrictedClass = isRestricted(row.class);

  return {
    ...base,
    description: row.description,
    details: row.details,
    resolutionSummary: row.resolutionSummary,
    restricted: isRestrictedClass,
    // Decision of 17 Dec 2026 - the classes a change to which would end the 72-hour
    // external duty and so needs a written reason (domain/incident-rules.ts decides).
    // Admin only: only an admin changes the class.
    dutyRemovedByClass: rights.admin
      ? (Object.keys(CLASS_LABELS) as IncidentClass[]).filter((c) =>
          classChangeRemovesDuty(
            { ...row, notices: row.externalNotices },
            c,
          ),
        )
      : [],
    ackTarget: ACK_TARGETS[row.severity],
    participants: row.participants.map((p) => p.user),
    // FR-13.20 - to whom, the reference and the reason are for administrators.
    external: {
      ...base.external,
      ...(rights.admin
        ? {
            records: row.externalNotices.map((n) => ({
              audience: n.audience,
              toldAt: n.toldAt,
              recipient: n.recipient,
              reference: n.reference,
              noneReason: n.noneReason,
              recordedBy: n.recordedBy,
              updatedAt: n.updatedAt,
            })),
          }
        : {}),
    },
    hasReview: row.review !== null,
    // FR-13.9 - unshared notes only for those working the incident.
    timeline: row.events
      .filter((e) => e.shared || rights.respond)
      .map((e) => ({ ...e, id: String(e.id) })),
    // FR-13.12 - the review belongs to the responders.
    ...(rights.respond ? { review: row.review ? omitId(row.review) : null } : {}),
    // FR-13.13 - responders see every action; an owner sees their own.
    actions: actions.map((a) => {
      const issue = a.issueReportId ? (issues.get(a.issueReportId) ?? null) : null;
      return {
        id: a.id,
        description: a.description,
        owner: a.owner,
        dueDate: dateString(a.dueDate),
        state: a.state,
        droppedReason: a.droppedReason,
        doneAt: a.doneAt,
        overdue: isActionOverdue(a, row.status, now),
        issue,
        createdAt: a.createdAt,
        updatedAt: a.updatedAt,
        canEdit: offered.respond && followUps,
        canChangeState: !deleted && followUps && (rights.respond || a.ownerId === user.id),
      };
    }),
    // FR-13.16 - names and contacts for the lead and admins only; absent otherwise.
    ...(rights.seePeople
      ? { people: row.people, peopleRemovedAt: row.peoplePurgedAt }
      : {}),
    attachments: row.attachments.map((a) => ({
      ...a,
      url: `/api/attachments/incidents/${a.id}`,
    })),
    linkedIssues: row.issues
      .map((i) => issues.get(i.issueReportId))
      .filter((i): i is NonNullable<typeof i> => i !== undefined),
    ...(emailFailures
      ? { emailFailures: emailFailures.map((e) => ({ ...e, id: String(e.id) })) }
      : {}),
    ...(rights.admin ? { deleteReason: row.deleteReason } : {}),
    rights: {
      ...offered,
      reporter: isReporter,
      addNotes: offered.respond,
      addAttachments: !deleted && (rights.respond || isReporter),
      linkIssues: offered.respond,
      manageActions: offered.respond && followUps,
      editPeople: !deleted && rights.seePeople && row.class === 'field_safety',
      recordExternalReport:
        !deleted &&
        rights.admin &&
        (row.externalReportDueAt !== null || row.externalNotices.length > 0),
      // FR-13.7 - a developer may take a service incident with no lead.
      takeLead: !deleted && user.role === 'dev' && row.class === 'service' && row.leadId === null,
    },
  };
}

function omitId<T extends { incidentId: string }>(v: T): Omit<T, 'incidentId'> {
  const { incidentId: _ignored, ...rest } = v;
  return rest;
}

/** The detail, or a 404. */
export async function detailOrNotFound(user: AuthUser, id: string) {
  const detail = await incidentDetail(user, id);
  if (!detail) throw notFound(NOT_FOUND);
  await logRead(detail, user.id); // FR-13.17 - a write answers with the full record too
  return detail;
}

export { NOT_FOUND };
