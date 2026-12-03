import type { IncidentClass, IncidentSeverity, IncidentStatus } from '@prisma/client';
import { CLASS_LABELS, INCIDENT_STATUS_LABELS, SEVERITY_LABELS } from './incident-rules.js';
import type { IncidentEmailKind } from './incident-notifications.js';

/**
 * FR-13.19 and NFR-10 - the only text of the only email the tracker sends. It
 * carries the number, class, severity, status and a link that needs sign-in,
 * and nothing else about the incident: never the title, the description, names,
 * attachments, or who it was reported to. Every other word is fixed here.
 */

export type IncidentMailFields = {
  id: string;
  number: string;
  class: IncidentClass;
  severity: IncidentSeverity;
  status: IncidentStatus;
};

const KIND_LINES: Record<IncidentEmailKind, string> = {
  reported: 'A serious incident has been reported.',
  raised: 'An incident has been raised to this severity.',
  status: 'The status of this incident has changed.',
  lead: 'You have been assigned to lead this incident.',
  external_reminder: 'The deadline for reporting this incident outside the organization is approaching.',
  external_overdue: 'The deadline for reporting this incident outside the organization has passed.',
};

export function composeIncidentEmail(
  incident: IncidentMailFields,
  kind: string,
  webOrigin: string,
): { subject: string; text: string } {
  const classLabel = CLASS_LABELS[incident.class];
  const severity = SEVERITY_LABELS[incident.severity];
  const line = Object.hasOwn(KIND_LINES, kind)
    ? KIND_LINES[kind as IncidentEmailKind]
    : 'This incident has an update.';
  const link = `${webOrigin.replace(/\/+$/, '')}/incidents/${encodeURIComponent(incident.id)}`;

  return {
    subject: `${incident.number}: ${severity} - ${classLabel} incident`,
    text: [
      line,
      '',
      `Incident: ${incident.number}`,
      `Class: ${classLabel}`,
      `Severity: ${severity}`,
      `Status: ${INCIDENT_STATUS_LABELS[incident.status]}`,
      '',
      'Sign in to see it:',
      link,
      '',
    ].join('\n'),
  };
}
