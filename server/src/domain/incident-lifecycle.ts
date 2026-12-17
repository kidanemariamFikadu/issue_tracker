import type { IncidentClass, IncidentSeverity, IncidentStatus, Role } from '@prisma/client';
import { INCIDENT_STATUS_LABELS, isSevere } from './incident-rules.js';
import { actsAsLead, canLead } from './incident-visibility.js';

/**
 * FR-13.6 - the incident lifecycle, and the only place that decides whether a
 * status change is allowed. Anything not listed is rejected.
 */

type Who = 'admin' | 'dev_service' | 'lead';

type Transition = {
  from: IncidentStatus;
  to: IncidentStatus;
  who: Who[];
  /** A reason must be given. */
  reason?: boolean;
  /** A resolution summary must be given. */
  summary?: boolean;
};

export const INCIDENT_TRANSITIONS: Transition[] = [
  { from: 'reported', to: 'acknowledged', who: ['admin', 'dev_service'] },
  { from: 'reported', to: 'rejected', who: ['admin'], reason: true },
  { from: 'acknowledged', to: 'investigating', who: ['admin', 'lead'] },
  { from: 'acknowledged', to: 'contained', who: ['admin', 'lead'] },
  { from: 'investigating', to: 'contained', who: ['admin', 'lead'] },
  { from: 'investigating', to: 'resolved', who: ['admin', 'lead'], summary: true },
  { from: 'contained', to: 'resolved', who: ['admin', 'lead'], summary: true },
  { from: 'resolved', to: 'closed', who: ['admin'] },
  { from: 'resolved', to: 'investigating', who: ['admin', 'lead'], reason: true },
  { from: 'closed', to: 'investigating', who: ['admin', 'lead'], reason: true },
];

export type IncidentActor = { role: Role; userId: string };

export type IncidentState = {
  class: IncidentClass;
  severity: IncidentSeverity;
  status: IncidentStatus;
  leadId: string | null;
  hasReview: boolean;
};

function holds(who: Who, actor: IncidentActor, incident: IncidentState): boolean {
  if (who === 'admin') return actor.role === 'admin';
  if (who === 'dev_service') return actor.role === 'dev' && incident.class === 'service';
  // FR-13.7 - a lead demoted to reporter no longer runs the response.
  return actsAsLead({ id: actor.userId, role: actor.role }, incident.leadId);
}

export type IncidentTransitionCheck =
  | { ok: true; needsReason: boolean; needsSummary: boolean }
  | { ok: false; reason: string };

export function canIncidentTransition(params: {
  to: IncidentStatus;
  actor: IncidentActor;
  incident: IncidentState;
}): IncidentTransitionCheck {
  const { to, actor, incident } = params;
  const from = incident.status;
  if (from === to) return { ok: false, reason: 'The incident is already in that status.' };

  const t = INCIDENT_TRANSITIONS.find((x) => x.from === from && x.to === to);
  if (!t) {
    return {
      ok: false,
      reason: `Cannot move an incident from ${INCIDENT_STATUS_LABELS[from]} to ${INCIDENT_STATUS_LABELS[to]}.`,
    };
  }
  if (!t.who.some((who) => holds(who, actor, incident))) {
    return {
      ok: false,
      reason: `You are not allowed to move this incident to ${INCIDENT_STATUS_LABELS[to]}.`,
    };
  }
  // FR-13.12
  if (to === 'closed' && isSevere(incident.severity) && !incident.hasReview) {
    return { ok: false, reason: 'A SEV1 or SEV2 incident needs its post-incident review before closing.' };
  }
  return { ok: true, needsReason: t.reason ?? false, needsSummary: t.summary ?? false };
}

/** Drives the UI without being the authority; PATCH /status checks again. */
export function availableIncidentTransitions(
  actor: IncidentActor,
  incident: IncidentState,
): IncidentStatus[] {
  return INCIDENT_TRANSITIONS.filter((t) => t.from === incident.status)
    .map((t) => t.to)
    .filter((to) => canIncidentTransition({ to, actor, incident }).ok);
}

/**
 * FR-13.7, decision of 17 Dec 2026 - who becomes lead by acknowledging. Only a
 * service incident with no lead hands the lead to its acknowledger, and only if
 * that person can lead (an admin or a developer, checked by role). A security or
 * field/safety incident never takes its lead from an acknowledgement: only an
 * admin assigns one (PATCH /incidents/:id/lead).
 */
export function acknowledgerBecomesLead(params: {
  to: IncidentStatus;
  actor: IncidentActor;
  incident: Pick<IncidentState, 'class' | 'leadId'>;
}): boolean {
  const { to, actor, incident } = params;
  return (
    to === 'acknowledged' &&
    incident.class === 'service' &&
    incident.leadId === null &&
    canLead(actor.role)
  );
}
