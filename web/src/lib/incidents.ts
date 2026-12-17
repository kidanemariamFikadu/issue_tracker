/**
 * FR-13 - pure helpers for the incident screens: labels, which prompt a status
 * move needs, time formatting, the list's URL state and notification wording.
 * No React and no clock of its own, so it is unit-tested with a fixed "now".
 *
 * Nothing here decides what a viewer may do: the server sends
 * `availableTransitions` and `rights`, and re-checks every write.
 */

import type {
  AckTarget,
  ActionState,
  ExternalAudience,
  ExternalState,
  IncidentClass,
  IncidentDetailFields,
  IncidentSeverity,
  IncidentStatus,
} from './incident-api-types';
import { parseIsoDay, validateRange } from './report-range';
import type { AnyNotification, IncidentNotification } from './types';

export const CLASSES: IncidentClass[] = ['service', 'security', 'field_safety'];
export const SEVERITIES: IncidentSeverity[] = ['sev1', 'sev2', 'sev3', 'sev4'];
export const STATUSES: IncidentStatus[] = [
  'reported',
  'acknowledged',
  'investigating',
  'contained',
  'resolved',
  'closed',
  'rejected',
];

export const CLASS_LABELS: Record<IncidentClass, string> = {
  service: 'Service',
  security: 'Security',
  field_safety: 'Field and safety',
};

export const CLASS_HINTS: Record<IncidentClass, string> = {
  service: 'An application or system is down, slow, losing data or failing.',
  security:
    'Unauthorized access, a compromised account, exposed data, a lost device, malware or phishing.',
  field_safety:
    'An injury, threat, theft, damage, a serious complaint or a near miss in the field.',
};

export const SEVERITY_LABELS: Record<IncidentSeverity, string> = {
  sev1: 'SEV1 Critical',
  sev2: 'SEV2 High',
  sev3: 'SEV3 Medium',
  sev4: 'SEV4 Low',
};

/** The FR-13.5 table: what each level means for each class. */
export const SEVERITY_HELP: Record<IncidentSeverity, Record<IncidentClass, string>> = {
  sev1: {
    service: 'A main application is down for most users, or data is being lost.',
    security: 'Confirmed breach or active attack, or personal data exposed.',
    field_safety: 'Serious injury, danger to life, or violence.',
  },
  sev2: {
    service: 'A key function is unusable with no workaround.',
    security: 'Compromised account or lost device with access to data.',
    field_safety: 'Injury needing treatment, or significant fraud or loss.',
  },
  sev3: {
    service: 'Partial failure with a workaround.',
    security: 'Suspicious activity contained, no data exposed.',
    field_safety: 'Minor injury, damage, or a serious complaint.',
  },
  sev4: {
    service: 'Minor or brief disruption.',
    security: 'Policy lapse or blocked attempt.',
    field_safety: 'Near miss.',
  },
};

export const STATUS_LABELS: Record<IncidentStatus, string> = {
  reported: 'Reported',
  acknowledged: 'Acknowledged',
  investigating: 'Investigating',
  contained: 'Contained',
  resolved: 'Resolved',
  closed: 'Closed',
  rejected: 'Rejected',
};

export const EXTERNAL_STATE_LABELS: Record<ExternalState, string> = {
  none: 'Not required',
  outstanding: 'Not yet reported',
  overdue: 'Overdue',
  reported: 'Reported',
  reported_late: 'Reported late',
};

/** FR-13.20 (Q23) - the audiences, in the order they are shown. */
export const EXTERNAL_AUDIENCES: ExternalAudience[] = ['authority', 'partners', 'individuals'];

export const EXTERNAL_AUDIENCE_LABELS: Record<ExternalAudience, string> = {
  authority: 'National cyber security authority',
  partners: 'Affected partners',
  individuals: 'Affected individuals',
};

/** FR-13.20 - "affected partners and affected individuals", lower case, for a sentence. */
export function audienceList(audiences: ExternalAudience[]): string {
  const names = audiences.map((a) => (EXTERNAL_AUDIENCE_LABELS[a] ?? a).replace(/^./, (c) => c.toLowerCase()));
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * FR-13.20 - the list and board marker: how many audiences are still to be
 * told while the duty is open; nothing once settled or with no duty.
 */
export function externalFlag(external: { state: ExternalState; outstanding: ExternalAudience[] }): string | null {
  if (external.state !== 'outstanding' && external.state !== 'overdue') return null;
  const n = external.outstanding.length;
  const what = `${n} of 3 audience${n === 1 ? '' : 's'} to tell`;
  return external.state === 'overdue' ? `External report overdue: ${what}` : `External report due: ${what}`;
}

/** FR-13.20 - what the admin's report should cover; guidance only, nothing is generated. */
export const EXTERNAL_REPORT_CHECKLIST = [
  'What happened, and when it happened and was noticed',
  'What data and which people are affected',
  'What has been done to contain it so far',
  'Whom to contact for more information',
];

export const ACTION_STATE_LABELS: Record<ActionState, string> = {
  open: 'Open',
  done: 'Done',
  dropped: 'Dropped',
};

export const isSevere = (severity: IncidentSeverity) => severity === 'sev1' || severity === 'sev2';

/* ------------------------------------------------------------------------- */
/* Status moves                                                                */
/* ------------------------------------------------------------------------- */

export type StatusPrompt = 'reason' | 'summary' | null;

export const isReopen = (from: IncidentStatus, to: IncidentStatus) =>
  to === 'investigating' && (from === 'resolved' || from === 'closed');

/** FR-13.6 - what the server will ask for with a move. */
export function statusPrompt(from: IncidentStatus, to: IncidentStatus): StatusPrompt {
  if (to === 'rejected' || isReopen(from, to)) return 'reason';
  if (to === 'resolved') return 'summary';
  return null;
}

export function transitionLabel(from: IncidentStatus, to: IncidentStatus): string {
  if (isReopen(from, to)) return 'Reopen';
  switch (to) {
    case 'acknowledged':
      return 'Acknowledge';
    case 'rejected':
      return 'Reject: not an incident';
    case 'investigating':
      return 'Start investigating';
    case 'contained':
      return 'Mark contained';
    case 'resolved':
      return 'Resolve';
    case 'closed':
      return 'Close';
    default:
      return STATUS_LABELS[to];
  }
}

/* ------------------------------------------------------------------------- */
/* Time                                                                        */
/* ------------------------------------------------------------------------- */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** "2 d 5 h", "3 h 20 min", "12 min". */
export function formatDuration(ms: number): string {
  const total = Math.floor(Math.abs(ms) / MINUTE);
  if (total < 1) return 'less than a minute';
  const days = Math.floor(total / 1440);
  const hours = Math.floor((total % 1440) / 60);
  const minutes = total % 60;
  if (days >= 2) return hours ? `${days} d ${hours} h` : `${days} d`;
  const allHours = Math.floor(total / 60);
  if (allHours >= 1) return minutes ? `${allHours} h ${minutes} min` : `${allHours} h`;
  return `${minutes} min`;
}

export function timeLeft(dueAt: string, now: Date): { overdue: boolean; text: string } {
  const diff = new Date(dueAt).getTime() - now.getTime();
  return diff >= 0
    ? { overdue: false, text: `${formatDuration(diff)} left` }
    : { overdue: true, text: `overdue by ${formatDuration(diff)}` };
}

export function ackTargetText(target: AckTarget): string {
  const unit =
    target.unit === 'hours'
      ? target.value === 1
        ? 'hour'
        : 'hours'
      : target.value === 1
        ? 'working day'
        : 'working days';
  return `within ${target.value} ${unit}`;
}

/**
 * FR-13.18 - when an hour-based target falls due, counted from the report.
 * Working-day targets need the holiday calendar, which only the server has.
 */
export function ackDueAt(createdAt: string, target: AckTarget): string | null {
  if (target.unit !== 'hours') return null;
  return new Date(new Date(createdAt).getTime() + target.value * HOUR).toISOString();
}

/** A `datetime-local` value (local time) as an ISO instant, or '' when unusable. */
export function localToIso(value: string): string {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString();
}

/** An ISO instant (or a Date) as a `datetime-local` value in local time. */
export function toLocalInput(value: string | Date): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Hours from the report as shown in tables: "5.0 h", "3.2 d", or a dash. */
export function formatHours(hours: number | null): string {
  if (hours === null) return '—';
  if (hours < 1) return `${Math.round(hours * 60)} min`;
  if (hours < 24) return `${hours.toFixed(1)} h`;
  const days = hours / 24;
  return `${days.toFixed(days < 10 ? 1 : 0)} d`;
}

/**
 * The server writes the external-duty timeline entry with an ISO instant in it;
 * show it in the reader's own time. Only for system entries, never for notes.
 */
export function readableInstants(text: string, format: (date: Date) => string): string {
  return text.replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g, (iso) =>
    format(new Date(iso)),
  );
}

/* ------------------------------------------------------------------------- */
/* Class-specific fields (FR-13.3)                                             */
/* ------------------------------------------------------------------------- */

export type DetailForm = {
  userImpact: string;
  usersAffected: string;
  stillHappening: '' | 'yes' | 'no';
  workaround: string;
  dataInvolved: string;
  personalData: '' | 'yes' | 'no' | 'unknown';
  howDiscovered: string;
  containment: string;
  peopleInvolved: string;
  anyoneHurt: '' | 'yes' | 'no';
  authoritiesInformed: '' | 'yes' | 'no';
  immediateAction: string;
};

export const EMPTY_DETAILS: DetailForm = {
  userImpact: '',
  usersAffected: '',
  stillHappening: '',
  workaround: '',
  dataInvolved: '',
  personalData: '',
  howDiscovered: '',
  containment: '',
  peopleInvolved: '',
  anyoneHurt: '',
  authoritiesInformed: '',
  immediateAction: '',
};

const yesNo = (value: '' | 'yes' | 'no') => (value === '' ? undefined : value === 'yes');
const fromBool = (value: boolean | undefined): '' | 'yes' | 'no' =>
  value === undefined ? '' : value ? 'yes' : 'no';

/** Exactly the keys the server's strict schema for the class accepts. */
export function buildDetails(cls: IncidentClass, form: DetailForm): Record<string, unknown> {
  switch (cls) {
    case 'service': {
      const count = form.usersAffected.trim();
      return {
        userImpact: form.userImpact.trim(),
        // FR-13.3 - required on a new service incident; left unset here so the server's message shows.
        usersAffected: count === '' ? undefined : Number(count),
        stillHappening: yesNo(form.stillHappening),
        workaround: form.workaround.trim() || null,
      };
    }
    case 'security':
      return {
        dataInvolved: form.dataInvolved.trim(),
        personalData: form.personalData || undefined,
        howDiscovered: form.howDiscovered.trim(),
        containment: form.containment.trim() || null,
      };
    case 'field_safety':
      return {
        peopleInvolved: form.peopleInvolved.trim(),
        anyoneHurt: yesNo(form.anyoneHurt),
        authoritiesInformed: yesNo(form.authoritiesInformed),
        immediateAction: form.immediateAction.trim(),
      };
  }
}

export function detailForm(details: IncidentDetailFields): DetailForm {
  return {
    userImpact: details.userImpact ?? '',
    usersAffected: details.usersAffected == null ? '' : String(details.usersAffected),
    stillHappening: fromBool(details.stillHappening),
    workaround: details.workaround ?? '',
    dataInvolved: details.dataInvolved ?? '',
    personalData: details.personalData ?? '',
    howDiscovered: details.howDiscovered ?? '',
    containment: details.containment ?? '',
    peopleInvolved: details.peopleInvolved ?? '',
    anyoneHurt: fromBool(details.anyoneHurt),
    authoritiesInformed: fromBool(details.authoritiesInformed),
    immediateAction: details.immediateAction ?? '',
  };
}

/** The class-specific fields as label and value; absent and empty ones are left out. */
export function detailRows(cls: IncidentClass, d: IncidentDetailFields): [string, string][] {
  const bool = (v: boolean | undefined) => (v === undefined ? undefined : v ? 'Yes' : 'No');
  const personal = { yes: 'Yes', no: 'No', unknown: 'Unknown' } as const;
  const rows: [string, string | undefined | null][] =
    cls === 'service'
      ? [
          ['What users could not do', d.userImpact],
          ['Estimated users affected', d.usersAffected == null ? null : String(d.usersAffected)],
          ['Still happening when reported', bool(d.stillHappening)],
          ['Workaround', d.workaround],
        ]
      : cls === 'security'
        ? [
            ['Data or accounts that may be involved', d.dataInvolved],
            ['Personal data involved', d.personalData ? personal[d.personalData] : null],
            ['How it was discovered', d.howDiscovered],
            ['Containment already done', d.containment],
          ]
        : [
            ['People involved, by role', d.peopleInvolved],
            ['Was anyone hurt', bool(d.anyoneHurt)],
            ['Were the authorities informed', bool(d.authoritiesInformed)],
            ['Immediate action taken', d.immediateAction],
          ];
  return rows.filter((row): row is [string, string] => Boolean(row[1]));
}

/* ------------------------------------------------------------------------- */
/* List state in the URL (FR-4.4, FR-13.15)                                    */
/* ------------------------------------------------------------------------- */

export const FILTER_KEYS = [
  'search',
  'class',
  'typeId',
  'severity',
  'status',
  'applicationId',
  'region',
  'leadId',
  'from',
  'to',
] as const;
export type FilterKey = (typeof FILTER_KEYS)[number];
export type IncidentFilters = Record<FilterKey, string>;

export type SortKey =
  | 'number'
  | 'title'
  | 'severity'
  | 'status'
  | 'createdAt'
  | 'updatedAt'
  | 'occurredAt';
const SORT_KEYS: SortKey[] = [
  'number',
  'title',
  'severity',
  'status',
  'createdAt',
  'updatedAt',
  'occurredAt',
];

export const PAGE_SIZES = [10, 25, 50, 100];

export type ListState = {
  filters: IncidentFilters;
  view: 'table' | 'board';
  deleted: boolean;
  sort: SortKey;
  direction: 'asc' | 'desc';
  page: number;
  perPage: number;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const positiveInt = (v: string) => (/^[1-9]\d{0,8}$/.test(v) ? v : '');
const oneOf = (v: string, allowed: readonly string[]) => (allowed.includes(v) ? v : '');

/**
 * Reads the list's state from the address. A hand-edited or stale value is
 * dropped rather than sent, so an old link cannot turn the page into an error.
 * The deleted view is only read for those who may see it.
 */
export function readListState(params: URLSearchParams, canSeeDeleted: boolean): ListState {
  const get = (key: string) => params.get(key) ?? '';
  const deleted = canSeeDeleted && get('deleted') === 'true';
  const page = Number(positiveInt(get('page')) || '1');
  const perPage = Number(get('perPage'));
  return {
    filters: {
      search: get('search').slice(0, 255),
      class: oneOf(get('class'), CLASSES),
      typeId: positiveInt(get('typeId')),
      severity: oneOf(get('severity'), SEVERITIES),
      status: oneOf(get('status'), STATUSES),
      applicationId: positiveInt(get('applicationId')),
      region: get('region').slice(0, 120),
      leadId: UUID.test(get('leadId')) ? get('leadId') : '',
      from: parseIsoDay(get('from')) ? get('from') : '',
      to: parseIsoDay(get('to')) ? get('to') : '',
    },
    // The table is the default; ?view=board for the board. Deleted rows are a table only.
    view: !deleted && get('view') === 'board' ? 'board' : 'table',
    deleted,
    sort: (oneOf(get('sort'), SORT_KEYS) || 'createdAt') as SortKey,
    direction: get('direction') === 'asc' ? 'asc' : 'desc',
    page,
    perPage: PAGE_SIZES.includes(perPage) ? perPage : 25,
  };
}

/** The address after a change. Any change other than paging returns to page 1. */
export function patchParams(
  params: URLSearchParams,
  changes: Record<string, string | null>,
): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const [key, value] of Object.entries(changes)) {
    if (value === null || value === '') next.delete(key);
    else next.set(key, value);
  }
  if (!('page' in changes) && !('view' in changes)) next.delete('page');
  // A type belongs to one class, so a new class drops it.
  if ('class' in changes && !('typeId' in changes)) next.delete('typeId');
  return next;
}

function toQuery(entries: [string, string | number | boolean][]): string {
  const search = new URLSearchParams();
  for (const [key, value] of entries) {
    if (value === '' || value === false) continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

const filterEntries = (state: ListState): [string, string | boolean][] => [
  ...FILTER_KEYS.map((key): [string, string] => [key, state.filters[key]]),
  ['deleted', state.deleted],
];

export function listQuery(state: ListState): string {
  return toQuery([
    ...filterEntries(state),
    ['sort', state.sort],
    ['direction', state.direction],
    ['page', state.page],
    ['perPage', state.perPage],
  ]);
}

/** FR-13.16 - names of people involved leave only when asked for explicitly. */
export function exportQuery(state: ListState, includePeople: boolean): string {
  return toQuery([
    ...filterEntries(state),
    ['sort', state.sort],
    ['direction', state.direction],
    ['includePeople', includePeople],
  ]);
}

export function boardQuery(state: ListState, status: IncidentStatus, count: number): string {
  return toQuery([
    ...filterEntries({ ...state, filters: { ...state.filters, status } }),
    ['sort', 'updatedAt'],
    ['direction', 'desc'],
    ['perPage', count],
  ]);
}

export function boardColumns(statusFilter: string): IncidentStatus[] {
  return STATUSES.includes(statusFilter as IncidentStatus)
    ? [statusFilter as IncidentStatus]
    : STATUSES;
}

export const hasFilters = (filters: IncidentFilters) => FILTER_KEYS.some((key) => filters[key]);

/* ------------------------------------------------------------------------- */
/* The incident report's period (FR-13.15)                                     */
/* ------------------------------------------------------------------------- */

/**
 * No dates means the server's default (the last 90 days). A half-typed or
 * impossible range is not sent; `error` says why.
 */
export function reportRequest(params: URLSearchParams): {
  from: string;
  to: string;
  cls: string;
  query: string;
  error: string | null;
} {
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const cls = oneOf(params.get('class') ?? '', CLASSES);
  const error = from || to ? validateRange(from, to) : null;
  const query = toQuery([
    ['from', error ? '' : from],
    ['to', error ? '' : to],
    ['class', cls],
  ]);
  return { from, to, cls, query, error };
}

/* ------------------------------------------------------------------------- */
/* Notifications and the access log                                            */
/* ------------------------------------------------------------------------- */

export function isIncidentNotification(n: AnyNotification): n is IncidentNotification {
  return n.type.startsWith('incident.');
}

/** One sentence per event of FR-13.14, to follow the incident number. */
export function describeIncident(n: IncidentNotification): string {
  const { actorName: who, severity, status } = n.data;
  switch (n.type) {
    case 'incident.reported':
      return `was reported by ${who}.`;
    case 'incident.lead':
      return `was given a lead by ${who}.`;
    case 'incident.participant':
      return `had a participant added by ${who}.`;
    case 'incident.status':
      return `was moved to ${STATUS_LABELS[status] ?? status} by ${who}.`;
    case 'incident.severity':
      return `had its severity set to ${SEVERITY_LABELS[severity] ?? severity} by ${who}.`;
    case 'incident.note':
      return `has a new shared update from ${who}.`;
    case 'incident.action_assigned':
      return `has a follow-up action that ${who} gave to you.`;
    case 'incident.action_overdue':
      return 'has an overdue follow-up action.';
    case 'incident.external_reminder':
      return `must soon be reported outside the organization.${stillToTell(n)}`;
    case 'incident.duty_removed':
      return 'no longer needs to be reported outside the organization, because its class was changed.';
    case 'incident.external_overdue':
      return `is past its deadline for reporting outside the organization.${stillToTell(n)}`;
    default:
      return 'changed.';
  }
}

function stillToTell(n: IncidentNotification): string {
  const outstanding = n.data.outstandingAudiences ?? [];
  return outstanding.length ? ` Still to be told: ${audienceList(outstanding)}.` : '';
}

/** The second line of a notification: there is no title (NFR-10). */
export function incidentSummary(n: IncidentNotification): string {
  const { incidentClass, severity, status } = n.data;
  return [
    `${CLASS_LABELS[incidentClass] ?? incidentClass} incident`,
    SEVERITY_LABELS[severity] ?? severity,
    STATUS_LABELS[status] ?? status,
  ].join(' · ');
}

const ACCESS_LABELS: Record<string, string> = {
  read: 'Opened the incident',
  attachment_read: 'Opened a file',
  export: 'Exported it to CSV',
  export_with_people: 'Exported it to CSV with names of people involved',
  class_changed: 'Changed the class',
  lead_changed: 'Changed the lead',
  participant_added: 'Added a participant',
  participant_removed: 'Removed a participant',
  applications_changed: 'Changed the affected applications',
  deleted: 'Deleted it',
  restored: 'Restored it',
  retention_removed: 'Removed at the end of retention',
};
export const accessLabel = (action: string) => ACCESS_LABELS[action] ?? action;

const MAIL_LABELS: Record<string, string> = {
  reported: 'New incident',
  raised: 'Severity raised',
  status: 'Status change',
  lead: 'Lead assignment',
  external_reminder: 'External report reminder',
  external_overdue: 'External report overdue',
};
export const mailKindLabel = (kind: string) => MAIL_LABELS[kind] ?? kind;
