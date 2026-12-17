import type { IncidentClass, Prisma, Role } from '@prisma/client';
import { prisma, notDeleted } from '../prisma.js';
import { ASSIGNABLE_ROLES } from './permissions.js';

/**
 * FR-13.8, FR-13.9, FR-13.16, NFR-10 - the only definition of who may see an
 * incident and which parts of it. To anyone outside it the record does not
 * exist: answer 404, never 403.
 */

type Viewer = { id: string; role: Role; /** False for a deactivated account: it sees nothing. */ active?: boolean };

/**
 * FR-13.7 - only an active admin or developer can lead. Being named lead counts
 * (rights and lead-based visibility) only while the person still holds such a
 * role: a lead demoted to reporter keeps their name on the record as history,
 * but not the people's names and contacts or the right to run the response.
 * An inactive account cannot sign in and is never notified, so the role is the
 * part that needs checking here; open incidents are handed over on the change
 * itself (modules/admin/lead-handover.ts).
 */
export function canLead(role: Role): boolean {
  return ASSIGNABLE_ROLES.includes(role);
}

/** True when `viewer` is the incident's lead and may act as one. */
export function actsAsLead(viewer: Viewer, leadId: string | null): boolean {
  return leadId !== null && leadId === viewer.id && canLead(viewer.role);
}

/**
 * Decision of 17 Dec 2026 - being named a participant counts only while the
 * person is active and their CURRENT role can take part (the roles that can
 * lead, the only ones an admin may name). A participant demoted to reporter, or
 * deactivated, keeps their name on the record as history but neither sees the
 * incident (a restricted one answers 404) nor responds to it. Participation
 * never overrides role. Every path that grants access through participants uses
 * this function or the matching clause in incidentVisibilityFilter.
 */
export function actsAsParticipant(viewer: Viewer, participantIds: string[]): boolean {
  return viewer.active !== false && canLead(viewer.role) && participantIds.includes(viewer.id);
}

/** Security and field/safety incidents are restricted. */
export function isRestricted(cls: IncidentClass): boolean {
  return cls !== 'service';
}

export type IncidentAccessShape = {
  class: IncidentClass;
  reporterId: string;
  leadId: string | null;
  participantIds: string[];
  applicationIds: number[];
};

/** The in-memory form of the rule, for notification recipients and unit tests. */
export function canSeeIncidentShape(
  viewer: Viewer,
  incident: IncidentAccessShape,
  viewerApplicationIds: number[],
): boolean {
  if (viewer.active === false) return false;
  if (viewer.role === 'admin') return true;
  if (incident.reporterId === viewer.id) return true;
  if (actsAsLead(viewer, incident.leadId)) return true;
  if (actsAsParticipant(viewer, incident.participantIds)) return true;
  if (isRestricted(incident.class)) return false;
  if (viewer.role === 'dev') return true;
  return incident.applicationIds.some((id) => viewerApplicationIds.includes(id));
}

/** The database form of the same rule: use it in every list, count, report and export. */
export async function incidentVisibilityFilter(viewer: Viewer): Promise<Prisma.IncidentWhereInput> {
  if (viewer.role === 'admin') return { ...notDeleted };

  const own: Prisma.IncidentWhereInput[] = [
    { reporterId: viewer.id },
    // FR-13.7 - lead-based visibility only while the viewer can lead.
    ...(canLead(viewer.role) ? [{ leadId: viewer.id }] : []),
    // Decision of 17 Dec 2026 - participation counts only while the viewer's role can take part.
    ...(canLead(viewer.role) ? [{ participants: { some: { userId: viewer.id } } }] : []),
  ];

  if (viewer.role === 'dev') {
    return { ...notDeleted, OR: [...own, { class: 'service' }] };
  }

  const attached = await prisma.applicationUser.findMany({
    where: { userId: viewer.id },
    select: { applicationId: true },
  });
  if (attached.length) {
    own.push({
      class: 'service',
      applications: { some: { applicationId: { in: attached.map((a) => a.applicationId) } } },
    });
  }
  return { ...notDeleted, OR: own };
}

export async function canViewIncident(viewer: Viewer, incidentId: string): Promise<boolean> {
  const filter = await incidentVisibilityFilter(viewer);
  const found = await prisma.incident.findFirst({
    where: { AND: [{ id: incidentId }, filter] },
    select: { id: true },
  });
  return found !== null;
}

export type IncidentRights = {
  /** Lead or admin: severity, status, review, people, external details. */
  manage: boolean;
  /** FR-13.9 - lead, participants and admins: unshared notes, review, actions; may add notes. */
  respond: boolean;
  /** FR-13.16 - names and contacts: lead and admins only. */
  seePeople: boolean;
  /** Admin only: lead, participants, class, rejection, closing, deletion, access log. */
  admin: boolean;
};

export function incidentRights(
  viewer: Viewer,
  incident: { leadId: string | null; participantIds: string[] },
): IncidentRights {
  const admin = viewer.role === 'admin';
  const lead = actsAsLead(viewer, incident.leadId);
  return {
    admin,
    manage: admin || lead,
    respond: admin || lead || actsAsParticipant(viewer, incident.participantIds),
    seePeople: admin || lead,
  };
}

/**
 * FR-13.17 - what is offered on a record. A deleted incident takes no writes, so
 * `manage` and `respond` are withdrawn; `admin` (restore, access log) and
 * `seePeople` (reading) stay. What a viewer may read still follows incidentRights.
 */
export function offeredRights(rights: IncidentRights, deleted: boolean): IncidentRights {
  return deleted ? { ...rights, manage: false, respond: false } : rights;
}
