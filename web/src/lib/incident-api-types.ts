/**
 * FR-13 - the shapes the incident API answers with. Mirrors
 * server/src/modules/incidents/{routes,service,types,report}.ts.
 *
 * Keys marked optional are omitted by the server for viewers who may not see
 * them (FR-13.9, FR-13.16): render nothing when a key is absent.
 */

import type { IssueStatus, NamedRef, Role } from './types';

export type IncidentClass = 'service' | 'security' | 'field_safety';
export type IncidentSeverity = 'sev1' | 'sev2' | 'sev3' | 'sev4';
export type IncidentStatus =
  | 'reported'
  | 'acknowledged'
  | 'investigating'
  | 'contained'
  | 'resolved'
  | 'closed'
  | 'rejected';
export type AckState = 'met' | 'missed' | 'pending' | 'none';
export type ExternalState = 'none' | 'outstanding' | 'overdue' | 'reported' | 'reported_late';
/** FR-13.20 (Q23) - the three audiences of the 72-hour duty. */
export type ExternalAudience = 'authority' | 'partners' | 'individuals';
export type ExternalOutcome = 'told' | 'none_affected';

/** Every viewer: whether and when each audience was settled. */
export type ExternalAudienceState = {
  audience: ExternalAudience;
  label: string;
  outcome: ExternalOutcome | null;
  settledAt: string | null;
  late: boolean;
};

/** Admins only: what was recorded for an audience. */
export type ExternalRecord = {
  audience: ExternalAudience;
  toldAt: string | null;
  recipient: string | null;
  reference: string | null;
  noneReason: string | null;
  recordedBy: NamedRef | null;
  updatedAt: string;
};

export type ExternalSummary = {
  dueAt: string | null;
  state: ExternalState;
  /** When the last audience was settled; null while any is outstanding. */
  reportedAt: string | null;
  outstanding: ExternalAudience[];
  audiences: ExternalAudienceState[];
};
export type ActionState = 'open' | 'done' | 'dropped';
export type AckTarget = { unit: 'hours' | 'working_days'; value: number };

export type IncidentRights = {
  manage: boolean;
  respond: boolean;
  seePeople: boolean;
  admin: boolean;
};

export type IncidentDetailRights = IncidentRights & {
  reporter: boolean;
  addNotes: boolean;
  addAttachments: boolean;
  linkIssues: boolean;
  manageActions: boolean;
  editPeople: boolean;
  recordExternalReport: boolean;
  takeLead: boolean;
};

export type IncidentListItem = {
  id: string;
  number: string;
  class: IncidentClass;
  classLabel: string;
  type: { id: number; name: string; active: boolean };
  title: string;
  severity: IncidentSeverity;
  status: IncidentStatus;
  region: string | null;
  location: string | null;
  occurredAt: string;
  detectedAt: string;
  createdAt: string;
  updatedAt: string;
  acknowledgedAt: string | null;
  containedAt: string | null;
  resolvedAt: string | null;
  closedAt: string | null;
  reporter: NamedRef;
  lead: NamedRef | null;
  applications: { id: number; name: string }[];
  ackState: AckState;
  external: ExternalSummary;
  isDeleted: boolean;
  availableTransitions: IncidentStatus[];
  rights: IncidentRights;
};

export type IncidentDetailFields = {
  userImpact?: string;
  usersAffected?: number | null;
  stillHappening?: boolean;
  workaround?: string | null;
  dataInvolved?: string;
  personalData?: 'yes' | 'no' | 'unknown';
  howDiscovered?: string;
  containment?: string | null;
  peopleInvolved?: string;
  anyoneHurt?: boolean;
  authoritiesInformed?: boolean;
  immediateAction?: string;
};

export type TimelineEntry = {
  id: string;
  kind: string;
  text: string;
  fromValue: string | null;
  toValue: string | null;
  happenedAt: string;
  createdAt: string;
  shared: boolean;
  actor: NamedRef | null;
};

export type IncidentReview = {
  whatHappened: string;
  impact: string;
  rootCause: string;
  wentWell: string;
  wentBadly: string;
  createdAt: string;
  updatedAt: string;
};

export type LinkedIssue = { id: string; issueNumber: string; issue: string; status: IssueStatus };

export type IncidentAction = {
  id: string;
  description: string;
  owner: NamedRef;
  dueDate: string;
  state: ActionState;
  droppedReason: string | null;
  doneAt: string | null;
  overdue: boolean;
  issue: LinkedIssue | null;
  createdAt: string;
  updatedAt: string;
  canEdit: boolean;
  canChangeState: boolean;
};

export type IncidentPerson = {
  id: string;
  role: string;
  name: string;
  contact: string | null;
  createdAt: string;
};

export type IncidentAttachment = {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
  url: string;
};

export type EmailFailure = {
  id: string;
  kind: string;
  attempts: number;
  lastError: string | null;
  nextAttemptAt: string | null;
  createdAt: string;
  user: NamedRef;
};

export type IncidentDetail = Omit<IncidentListItem, 'rights' | 'external'> & {
  description: string;
  details: IncidentDetailFields;
  resolutionSummary: string | null;
  restricted: boolean;
  /** Classes a change to which would end the 72-hour external duty, so a written reason is needed (admin only). */
  dutyRemovedByClass: IncidentClass[];
  ackTarget: AckTarget;
  participants: (NamedRef & { role: Role })[];
  external: ExternalSummary & { records?: ExternalRecord[] };
  hasReview: boolean;
  timeline: TimelineEntry[];
  review?: IncidentReview | null;
  actions: IncidentAction[];
  people?: IncidentPerson[];
  peopleRemovedAt?: string | null;
  attachments: IncidentAttachment[];
  linkedIssues: LinkedIssue[];
  emailFailures?: EmailFailure[];
  deleteReason?: string | null;
  rights: IncidentDetailRights;
};

type Candidate = NamedRef & { role: Role };

export type IncidentMeta = {
  classes: { value: IncidentClass; label: string; restricted: boolean }[];
  severities: { value: IncidentSeverity; label: string; ackTarget: AckTarget }[];
  statuses: { value: IncidentStatus; label: string }[];
  types: { id: number; class: IncidentClass; name: string }[];
  applications: { id: number; name: string }[];
  leadCandidates?: Candidate[];
  participantCandidates?: Candidate[];
  actionOwnerCandidates?: Candidate[];
};

export type MyAction = {
  id: string;
  description: string;
  dueDate: string;
  state: ActionState;
  overdue: boolean;
  mine: boolean;
  owner: NamedRef;
  incident: {
    id: string;
    number: string;
    class: IncidentClass;
    severity: IncidentSeverity;
    status: IncidentStatus;
    title: string;
  };
};

export type AccessLogEntry = {
  id: string;
  action: string;
  at: string;
  user: NamedRef | null;
};

export type IncidentTypeAdmin = {
  id: number;
  class: IncidentClass;
  classLabel: string;
  name: string;
  active: boolean;
  used: boolean;
  incidentCount: number;
};

export type DurationStats = { count: number; medianHours: number | null; p90Hours: number | null };

export type ExternalRow = {
  id: string;
  number: string;
  dueAt: string | null;
  reportedAt: string | null;
  outstanding: ExternalAudience[];
  late: ExternalAudience[];
};

export type IncidentReportData = {
  period: { from: string; to: string };
  class: IncidentClass | null;
  total: number;
  /** FR-13.15 - rejected incidents are in no other figure. */
  rejected: number;
  byClass: { class: IncidentClass; label: string; count: number }[];
  byType: { typeId: number; name: string; class: IncidentClass; count: number }[];
  bySeverity: { severity: IncidentSeverity; label: string; count: number }[];
  timeTo: { acknowledge: DurationStats; contain: DurationStats; resolve: DurationStats };
  ackTargets: {
    severity: IncidentSeverity;
    label: string;
    met: number;
    missed: number;
    pending: number;
  }[];
  reopened: { count: number; incidents: { id: string; number: string; reopens: number }[] };
  actions: { open: number; overdue: number };
  external: {
    outstanding: number;
    overdue: number;
    late: number;
    items: { outstanding: ExternalRow[]; overdue: ExternalRow[]; late: ExternalRow[] };
  };
};
