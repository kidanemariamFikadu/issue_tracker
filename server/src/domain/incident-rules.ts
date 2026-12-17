import type { IncidentClass, IncidentSeverity, IncidentStatus } from '@prisma/client';
import { pastWorkingDayDeadline } from './holidays.js';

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
      : pastWorkingDayDeadline(incident.createdAt, at, target.value);
  if (late) return 'missed';
  return incident.acknowledgedAt ? 'met' : 'pending';
}

/**
 * FR-13.13, FR-13.15 - a record rejected as not an incident takes no follow-up
 * work: no action can be added or changed, and none is ever overdue. Those it
 * already has stay on it as history. Rejection is terminal (FR-13.6).
 */
export function takesFollowUps(status: IncidentStatus): boolean {
  return status !== 'rejected';
}

/**
 * FR-13.13 - open and past its due date (the due day itself is still on time),
 * on a record that still takes follow-up work.
 */
export function isActionOverdue(
  action: { state: string; dueDate: Date },
  incidentStatus: IncidentStatus,
  now = new Date(),
): boolean {
  const day = (d: Date) => d.toISOString().slice(0, 10);
  return takesFollowUps(incidentStatus) && action.state === 'open' && day(action.dueDate) < day(now);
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

/**
 * FR-13.20 (Q23) - the three audiences that must be told, in the order they
 * are shown. Each is settled on its own: told, or (not the authority) marked
 * as having nobody affected.
 */
export const EXTERNAL_AUDIENCES = ['authority', 'partners', 'individuals'] as const;
export type ExternalAudience = (typeof EXTERNAL_AUDIENCES)[number];

export const EXTERNAL_AUDIENCE_LABELS: Record<ExternalAudience, string> = {
  authority: 'National cyber security authority',
  partners: 'Affected partners',
  individuals: 'Affected individuals',
};

/** FR-13.20 - the authority must always be told; only partners and individuals can be "none affected". */
export function canMarkNoneAffected(audience: ExternalAudience): boolean {
  return audience !== 'authority';
}

/**
 * One settled audience. `settledAt` is when it was told (entered by the admin),
 * or, for "none affected", when that decision was recorded (the server's
 * clock): a decision recorded after the deadline counts as late, because the
 * duty was overdue until it was recorded.
 */
export type ExternalNotice = {
  audience: ExternalAudience;
  outcome: 'told' | 'none_affected';
  settledAt: Date;
};

export type ExternalState = 'none' | 'outstanding' | 'overdue' | 'reported' | 'reported_late';

/** FR-13.20 - the audiences not yet settled, in display order. */
export function outstandingAudiences(notices: Pick<ExternalNotice, 'audience'>[]): ExternalAudience[] {
  const settled = new Set(notices.map((n) => n.audience));
  return EXTERNAL_AUDIENCES.filter((a) => !settled.has(a));
}

/** FR-13.20 - the moment the last audience was settled, or null while any is open. */
export function externalSettledAt(notices: Pick<ExternalNotice, 'audience' | 'settledAt'>[]): Date | null {
  if (outstandingAudiences(notices).length > 0) return null;
  return new Date(Math.max(...notices.map((n) => n.settledAt.getTime())));
}

/**
 * FR-13.20 - whether a change that ends the duty (lowering the severity, a
 * class change, rejecting) keeps the due date anyway: only once every audience
 * is settled, so the on-time or late verdict survives. A partly settled duty
 * is removed, like an untouched one; what was recorded stays.
 */
export function keepsDueDate(notices: Pick<ExternalNotice, 'audience'>[]): boolean {
  return outstandingAudiences(notices).length === 0;
}

/** FR-13.20 - an audience settled after the deadline. */
export function isLateNotice(notice: Pick<ExternalNotice, 'settledAt'>, dueAt: Date | null): boolean {
  return dueAt !== null && notice.settledAt > dueAt;
}

/**
 * FR-13.20 - the duty as a whole. It is outstanding (or overdue, once the
 * deadline has passed) until all three audiences are settled; settled, it is
 * reported, or reported late if any audience was settled after the deadline.
 * With no duty (never owed, or removed by lowering the severity or rejecting),
 * a complete record still reads as reported; a partial one is not a duty.
 */
export function externalState(
  incident: {
    externalReportDueAt: Date | null;
    notices: Pick<ExternalNotice, 'audience' | 'settledAt'>[];
  },
  now = new Date(),
): ExternalState {
  const { externalReportDueAt: due, notices } = incident;
  if (!due) return notices.length > 0 && outstandingAudiences(notices).length === 0 ? 'reported' : 'none';
  if (outstandingAudiences(notices).length > 0) return now > due ? 'overdue' : 'outstanding';
  return notices.some((n) => isLateNotice(n, due)) ? 'reported_late' : 'reported';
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

/**
 * FR-13.16 - names and contacts of people involved are removed this long after
 * the incident was closed or rejected; for one that is neither, this long after
 * it was reported, once it has also been quiet (ACTIVITY_MONTHS).
 */
export const PEOPLE_RETENTION_YEARS = 2;
/** FR-13.16 - an open incident updated within this many months keeps its people. */
export const ACTIVITY_MONTHS = 6;
/** FR-13.17 - security and field/safety records, counted from closing. */
export const RECORD_RETENTION_YEARS = 7;

/**
 * The latest starting date (closed, rejected or reported) whose retention period
 * has run out by `now`.
 */
export function retentionCutoff(years: number, now = new Date()): Date {
  const cutoff = new Date(now);
  cutoff.setUTCFullYear(cutoff.getUTCFullYear() - years);
  return cutoff;
}

/**
 * FR-13.16 - activity after this moment is "in the last 6 months". Where the
 * month six back is shorter (31 August), it stops at that month's last day
 * rather than rolling over into the next.
 */
export function activityCutoff(now = new Date()): Date {
  const cutoff = new Date(now);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - ACTIVITY_MONTHS);
  if (cutoff.getUTCDate() !== now.getUTCDate()) cutoff.setUTCDate(0);
  return cutoff;
}

/**
 * FR-13.20, decision of 17 Dec 2026 - a class change that REMOVES the external
 * reporting duty needs a written reason. The duty is removed when one exists
 * now (a stored due date), the new class would not carry one, and the change
 * does not keep the due date (every audience already settled, keepsDueDate).
 * A change that leaves the duty alone, or that applies none in the first place,
 * needs no reason. The web reads the same rule through `dutyRemovedByClass`
 * on the incident detail.
 */
export function classChangeRemovesDuty(
  incident: {
    class: IncidentClass;
    severity: IncidentSeverity;
    status: IncidentStatus;
    detectedAt: Date;
    externalReportDueAt: Date | null;
    notices: Pick<ExternalNotice, 'audience'>[];
  },
  nextClass: IncidentClass,
): boolean {
  if (nextClass === incident.class || incident.externalReportDueAt === null) return false;
  const next = externalReportDueAt({ ...incident, class: nextClass });
  return next === null && !keepsDueDate(incident.notices);
}

/**
 * FR-13.7, FR-13.13, decision of 17 Dec 2026 - the follow-up actions that pass
 * to the administrator when their owner can no longer lead: those still open on
 * a record that takes follow-up work. Done and dropped actions stay as history.
 */
export function actionPassesOnHandover(action: { state: string }, incidentStatus: IncidentStatus): boolean {
  return takesFollowUps(incidentStatus) && action.state === 'open';
}
