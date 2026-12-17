import { prisma, type Tx } from '../prisma.js';
import { canSeeIncidentShape } from './incident-visibility.js';
import { ASSIGNABLE_ROLES } from './permissions.js';
import { isSevere, type ExternalAudience } from './incident-rules.js';

/**
 * FR-13.14 and FR-13.19 - the only fan-out table for incidents, both in-app and
 * email. Nobody who cannot see the incident is ever told about it, and neither
 * channel carries its title, description or names.
 */
export type IncidentNotificationType =
  | 'incident.reported'
  | 'incident.lead'
  | 'incident.participant'
  | 'incident.status'
  | 'incident.severity'
  | 'incident.note'
  | 'incident.action_assigned'
  | 'incident.action_overdue'
  | 'incident.external_reminder'
  | 'incident.external_overdue'
  | 'incident.duty_removed';

type Audience = {
  admins?: boolean;
  /** Developers too, when the incident is a service incident. */
  serviceDevs?: boolean;
  reporter?: boolean;
  lead?: boolean;
  participants?: boolean;
  /** `ctx.targetUserId`: the new lead, added participant or action owner. */
  target?: boolean;
};

export const INCIDENT_AUDIENCES: Record<IncidentNotificationType, Audience> = {
  'incident.reported': { admins: true, serviceDevs: true },
  'incident.lead': { target: true, reporter: true },
  'incident.participant': { target: true, reporter: true },
  'incident.status': { reporter: true, lead: true, participants: true },
  'incident.severity': { reporter: true, lead: true, participants: true },
  'incident.note': { reporter: true, lead: true, participants: true },
  'incident.action_assigned': { target: true },
  'incident.action_overdue': { target: true, admins: true },
  'incident.external_reminder': { admins: true, lead: true },
  'incident.external_overdue': { admins: true, lead: true },
  // Decision of 17 Dec 2026 - a class change that removed the 72-hour duty.
  'incident.duty_removed': { admins: true },
};

export async function notifyIncident(
  type: IncidentNotificationType,
  ctx: {
    incidentId: string;
    /** Never notified of their own action. Null for the scheduler. */
    actorId: string | null;
    actorName: string;
    targetUserId?: string | null;
    /**
     * FR-13.20 - the external reminders name the audiences still to be told.
     * In-app only: queueIncidentEmail never carries it.
     */
    outstandingAudiences?: ExternalAudience[];
  },
  client: Tx = prisma,
): Promise<number> {
  const audience = INCIDENT_AUDIENCES[type];
  const incident = await client.incident.findUnique({
    where: { id: ctx.incidentId },
    select: {
      id: true,
      number: true,
      class: true,
      severity: true,
      status: true,
      reporterId: true,
      leadId: true,
      deletedAt: true,
      participants: { select: { userId: true } },
      applications: { select: { applicationId: true } },
    },
  });
  if (!incident || incident.deletedAt) return 0;

  const recipients = new Set<string>();
  const add = (id: string | null | undefined) => {
    if (id) recipients.add(id);
  };
  if (audience.reporter) add(incident.reporterId);
  if (audience.lead) add(incident.leadId);
  if (audience.target) add(ctx.targetUserId);
  if (audience.participants) incident.participants.forEach((p) => add(p.userId));

  const roles = [
    ...(audience.admins ? (['admin'] as const) : []),
    ...(audience.serviceDevs && incident.class === 'service' ? (['dev'] as const) : []),
  ];
  if (roles.length) {
    const staff = await client.user.findMany({
      where: { role: { in: [...roles] }, status: 'active', deletedAt: null },
      select: { id: true },
    });
    staff.forEach((u) => add(u.id));
  }

  if (ctx.actorId) recipients.delete(ctx.actorId);
  if (recipients.size === 0) return 0;

  const users = await client.user.findMany({
    where: { id: { in: [...recipients] }, status: 'active', deletedAt: null },
    select: { id: true, role: true, applications: { select: { applicationId: true } } },
  });
  const shape = {
    class: incident.class,
    reporterId: incident.reporterId,
    leadId: incident.leadId,
    participantIds: incident.participants.map((p) => p.userId),
    applicationIds: incident.applications.map((a) => a.applicationId),
  };
  const allowed = users.filter((u) =>
    canSeeIncidentShape(u, shape, u.applications.map((a) => a.applicationId)),
  );
  if (allowed.length === 0) return 0;

  const data = {
    incidentId: incident.id,
    incidentNumber: incident.number,
    incidentClass: incident.class,
    severity: incident.severity,
    status: incident.status,
    actorId: ctx.actorId,
    actorName: ctx.actorName,
    ...(ctx.outstandingAudiences ? { outstandingAudiences: ctx.outstandingAudiences } : {}),
  };
  await client.notification.createMany({
    data: allowed.map((u) => ({ type, notifiableId: u.id, data })),
  });
  return allowed.length;
}

export type IncidentEmailKind =
  | 'reported'
  | 'raised'
  | 'status'
  | 'lead'
  | 'external_reminder'
  | 'external_overdue';

/**
 * FR-13.19 / FR-13.20 - put email in the outbox for every active admin and the
 * lead, only while the incident is SEV1 or SEV2. 'lead' goes to the lead alone.
 * Delivery and retry belong to the mail job, so this never blocks a save.
 * Unlike in-app notices, the person who acted is emailed too.
 */
export async function queueIncidentEmail(
  incidentId: string,
  kind: IncidentEmailKind,
  client: Tx = prisma,
): Promise<number> {
  const incident = await client.incident.findUnique({
    where: { id: incidentId },
    select: { severity: true, leadId: true, deletedAt: true },
  });
  if (!incident || incident.deletedAt || !isSevere(incident.severity)) return 0;

  const users = await client.user.findMany({
    where: {
      status: 'active',
      deletedAt: null,
      OR: [
        ...(kind === 'lead' ? [] : [{ role: 'admin' as const }]),
        // FR-13.7 - the lead only while they can still lead (not after a demotion).
        ...(incident.leadId ? [{ id: incident.leadId, role: { in: ASSIGNABLE_ROLES } }] : []),
      ],
    },
    select: { id: true },
  });
  if ((kind === 'lead' && !incident.leadId) || users.length === 0) return 0;

  await client.incidentEmail.createMany({
    data: users.map((u) => ({ incidentId, userId: u.id, kind })),
  });
  return users.length;
}
