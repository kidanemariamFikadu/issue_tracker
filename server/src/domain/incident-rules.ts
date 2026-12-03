import type { IncidentClass, IncidentSeverity, IncidentStatus } from '@prisma/client';
import { workingDaysBetween } from './holidays.js';

/**
 * FR-13 - the incident rules that are not about who may see a record
 * (incident-visibility.ts) or move it (incident-lifecycle.ts). Pure, so the
 * unit suite covers them without a database.
 */

export const CLASS_LABELS: Record<IncidentClass, string> = {
  service: 'Service',
  security: 'Security',
  field_safety: 'Field and safety',
};

export const SEVERITY_LABELS: Record<IncidentSeverity, string> = {
  sev1: 'SEV1 Critical',
  sev2: 'SEV2 High',
  sev3: 'SEV3 Medium',
  sev4: 'SEV4 Low',
};

export const INCIDENT_STATUS_LABELS: Record<IncidentStatus, string> = {
  reported: 'Reported',
  acknowledged: 'Acknowledged',
  investigating: 'Investigating',
  contained: 'Contained',
  resolved: 'Resolved',
  closed: 'Closed',
  rejected: 'Rejected',
};

/** FR-13.12 / FR-13.19 - SEV1 and SEV2. */
export function isSevere(severity: IncidentSeverity): boolean {
  return severity === 'sev1' || severity === 'sev2';
}

const HOUR = 3_600_000;

/** FR-13.18 - SEV1 and SEV2 in clock hours, SEV3 and SEV4 in working days. */
export const ACK_TARGETS = {
  sev1: { unit: 'hours', value: 1 },
  sev2: { unit: 'hours', value: 4 },
  sev3: { unit: 'working_days', value: 1 },
  sev4: { unit: 'working_days', value: 3 },
} as const satisfies Record<IncidentSeverity, { unit: 'hours' | 'working_days'; value: number }>;

export type AckState = 'met' | 'missed' | 'pending' | 'none';

/**
 * FR-13.18 - measured from the time the incident was reported, against its
 * current severity. Targets are measured and shown; nothing escalates.
 * 'none': a record rejected as not an incident (FR-13.6) has no target.
 */
export function ackState(
  incident: {
    severity: IncidentSeverity;
    status: IncidentStatus;
    createdAt: Date;
    acknowledgedAt: Date | null;
  },
  now = new Date(),
): AckState {
  if (incident.status === 'rejected') return 'none';
  const target = ACK_TARGETS[incident.severity];
  const at = incident.acknowledgedAt ?? now;
  const late =
    target.unit === 'hours'
      ? at.getTime() - incident.createdAt.getTime() > target.value * HOUR
      : workingDaysBetween(incident.createdAt, at) > target.value;
  if (late) return 'missed';
  return incident.acknowledgedAt ? 'met' : 'pending';
}

export const EXTERNAL_REPORT_HOURS = 72;
export const EXTERNAL_REMINDER_HOURS = 48;

/**
 * FR-13.20 - a security incident at SEV1 or SEV2 must be reported externally
 * within 72 hours of when it was noticed, even if it was raised to that level
 * later. Null means there is no duty; a record rejected as not an incident never
 * has one, whatever its class or severity is changed to.
 */
export function externalReportDueAt(incident: {
  class: IncidentClass;
  severity: IncidentSeverity;
  status: IncidentStatus;
  detectedAt: Date;
}): Date | null {
  if (incident.status === 'rejected') return null;
  if (incident.class !== 'security' || !isSevere(incident.severity)) return null;
  return new Date(incident.detectedAt.getTime() + EXTERNAL_REPORT_HOURS * HOUR);
}

export type ExternalState = 'none' | 'outstanding' | 'overdue' | 'reported' | 'reported_late';

export function externalState(
  incident: { externalReportDueAt: Date | null; externallyReportedAt: Date | null },
  now = new Date(),
): ExternalState {
  const { externalReportDueAt: due, externallyReportedAt: reported } = incident;
  if (!due) return reported ? 'reported' : 'none';
  if (reported) return reported > due ? 'reported_late' : 'reported';
  return now > due ? 'overdue' : 'outstanding';
}

/** FR-13.2 - not in the future, and not noticed before it happened. */
export function timeProblem(occurredAt: Date, detectedAt: Date, now = new Date()): string | null {
  // A minute of slack for a browser clock that runs slightly ahead.
  const latest = now.getTime() + 60_000;
  if (occurredAt.getTime() > latest) return 'The time it happened cannot be in the future.';
  if (detectedAt.getTime() > latest) return 'The time it was noticed cannot be in the future.';
  if (detectedAt < occurredAt) return 'It cannot have been noticed before it happened.';
  return null;
}

export const PEOPLE_RETENTION_YEARS = 2;
export const RECORD_RETENTION_YEARS = 7;

/** The latest closing date whose retention period has run out by `now`. */
export function retentionCutoff(years: number, now = new Date()): Date {
  const cutoff = new Date(now);
  cutoff.setUTCFullYear(cutoff.getUTCFullYear() - years);
  return cutoff;
}
