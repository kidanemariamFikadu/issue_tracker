import type { ExternalAudience, IncidentClass, IncidentSeverity, IncidentStatus } from './incident-api-types';

export type Role = 'user' | 'dev' | 'admin';
export type IssueStatus = 'open' | 'in_progress' | 'resolved' | 'closed';
export type Priority = 'not_set' | 'low' | 'medium' | 'high';
/** FR-12.5 - where an issue came from. */
export type IssueSource = 'staff' | 'embed';

/** Mirrors the server's permission keys (Chapter 2). */
export type Permission =
  | 'issue.create'
  | 'issue.view.own'
  | 'issue.view.all'
  | 'issue.edit.own'
  | 'issue.comment'
  | 'issue.follow'
  | 'issue.reopen.own'
  | 'manual.read'
  | 'issue.triage'
  | 'issue.close.duplicate'
  | 'issue.filter.assigned'
  | 'issue.comment.to_reporter'
  | 'issue.assign'
  | 'issue.export'
  | 'issue.delete'
  | 'issue.bulk'
  | 'report.view'
  | 'settings.manage'
  | 'user.manage'
  | 'application.manage'
  | 'category.manage'
  | 'manual.manage'
  | 'incident.report'
  | 'incident.manage'
  | 'incident.export'
  | 'incident.types';

export type CurrentUser = {
  id: string;
  name: string;
  email: string;
  role: Role;
  status: 'active' | 'inactive';
  profilePhoto: string | null;
  /** NFR-2 - an authenticator app or at least one passkey. */
  twoFactorEnabled: boolean;
  /** Which second factors the account has, passkey first. */
  twoFactorMethods: SecondFactorMethod[];
  applicationIds?: number[];
};

export type SecondFactorMethod = 'totp' | 'passkey';

export type Session = {
  user: CurrentUser;
  permissions: Permission[];
  mustEnrollTwoFactor: boolean;
  /** Set only on a login that used a recovery code. */
  recoveryCodesLeft?: number;
};

export type NamedRef = { id: string; name: string };
/** `hasModule` is sent to developers and admins: the app is registered for the reporting module. */
export type Application = { id: number; name: string; active: boolean; hasModule?: boolean };
export type Category = { id: number; name: string; active: boolean };

export type Agent = {
  id: number;
  lershaId: string;
  firstName: string;
  middleName: string | null;
  lastName: string | null;
  phone: string | null;
  active?: boolean;
};

/**
 * FR-12.3 - an end user of a registered Lersha app. Contact details are present
 * only for developers and admins; the server strips them otherwise (FR-12.11).
 */
export type ExternalReporter = {
  id: string;
  name: string;
  email?: string | null;
  phone?: string | null;
  externalUserId?: string;
  application?: { id: number; name: string };
};

/** FR-12.6 - what the host app sent along with the report. */
export type ClientContext = {
  appVersion?: string;
  platform?: 'web' | 'android' | 'ios';
  osVersion?: string;
  deviceModel?: string;
  screen?: string;
  language?: string;
};

export type Attachment = {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  purgedAt: string | null;
  createdAt?: string;
};

export type IssueListItem = {
  id: string;
  issueNumber: string;
  issue: string;
  status: IssueStatus;
  priority: Priority;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
  duplicateOfId: string | null;
  closeReason: string | null;
  application: { id: number; name: string };
  category: { id: number; name: string } | null;
  /** Null on a module-filed issue: an external reporter filed it (FR-12.5). */
  creator: NamedRef | null;
  source: IssueSource;
  externalReporter: ExternalReporter | null;
  assignee: NamedRef | null;
  resolver: NamedRef | null;
  _count: { comments: number; attachments: number };
  /** Where the viewer may move this issue now (a hint; the server re-checks). */
  availableTransitions: IssueStatus[];
};

export type Issue = IssueListItem & {
  description: string;
  stepsToReproduce: string;
  expectedActual: string;
  closedAt: string | null;
  attachmentsPurgedAt: string | null;
  agent: Agent | null;
  /** FR-12.6 - present on module-filed issues. */
  clientContext: ClientContext | null;
  /** `isDeleted` only ever reaches someone who may see deleted issues (FR-8.5). */
  original: {
    id: string;
    issueNumber: string;
    issue: string;
    status: IssueStatus;
    isDeleted?: boolean;
  } | null;
  duplicates: { id: string; issueNumber: string; issue: string; isDeleted?: boolean }[];
  attachments: Attachment[];
  isFollowing: boolean;
  isCreator: boolean;
  /** FR-1.5 - whether this viewer may rewrite the report now. */
  canEdit: boolean;
  reopenWindowDays: number;
  /** FR-8.5 - set when an admin is looking at a deleted issue. */
  isDeleted?: boolean;
};

/** FR-2.9 - the result of a bulk triage: what changed, and what did not. */
export type BulkResult = {
  applied: { id: string; issueNumber: string }[];
  skipped: { id: string; issueNumber: string | null; reason: string }[];
  summary: { requested: number; applied: number; skipped: number };
};

export type Comment = {
  id: string;
  comment: string | null;
  removed: boolean;
  createdAt: string;
  editedAt: string | null;
  author: { id: string; name: string; profilePhoto?: string | null } | null;
  /** FR-3.6 - whether the external reporter can read this comment. */
  visibleToReporter?: boolean;
  externalReporter?: { id: string; name: string; application?: { id: number; name: string } } | null;
  fromExternalReporter?: boolean;
  attachments: Attachment[];
  canEdit: boolean;
};

export type IssueEvent = {
  id: string;
  field: string;
  oldValue: string | null;
  newValue: string | null;
  createdAt: string;
  actor: (NamedRef & { deactivated?: boolean }) | null;
  /** FR-3.3 - set on a module filing or reopen, which has no staff actor. */
  reporter?: { name: string; app: string } | null;
};

export type Notification = {
  id: string;
  type: string;
  readAt: string | null;
  createdAt: string;
  data: {
    issueId: string;
    issueNumber: string;
    title: string;
    application: string;
    actorName: string;
    excerpt?: string;
    duplicateOf?: string;
  };
};

/** FR-13.14 - an incident notification carries no title or description (NFR-10). */
export type IncidentNotification = {
  id: string;
  type: `incident.${string}`;
  readAt: string | null;
  createdAt: string;
  data: {
    incidentId: string;
    incidentNumber: string;
    incidentClass: IncidentClass;
    severity: IncidentSeverity;
    status: IncidentStatus;
    actorName: string;
    /** FR-13.20 - on the external reminders: the audiences still to be told. */
    outstandingAudiences?: ExternalAudience[];
  };
};

/**
 * An event about a user account rather than an issue, sent to administrators only
 * (today: `account.recovered`, from the server's recover-account command).
 */
export type AccountNotification = {
  id: string;
  type: `account.${string}`;
  readAt: string | null;
  createdAt: string;
  data: {
    accountId: string;
    accountName: string;
    accountEmail: string;
    actorName: string;
  };
};

/**
 * A failed backup or restore test, or no good backup for too long (NFR-6), sent to
 * administrators only. `summary` is free of secrets (the server scrubs it).
 */
export type BackupNotification = {
  id: string;
  type: `backup.${string}`;
  readAt: string | null;
  createdAt: string;
  data: {
    failureKind: 'backup' | 'restore_test' | 'overdue';
    summary: string;
  };
};

/** What the notification endpoints return: issue, incident, account and backup events. */
export type AnyNotification = Notification | IncidentNotification | AccountNotification | BackupNotification;

export type Paginated<T> = {
  data: T[];
  meta: { page: number; perPage: number; total: number; lastPage: number };
};

export type AdminUser = {
  id: string;
  name: string;
  email: string;
  role: Role;
  status: 'active' | 'inactive';
  invitedAt: string | null;
  emailVerifiedAt: string | null;
  twoFactorEnabled: boolean;
  pendingInvite: boolean;
  createdAt: string;
  applications: { id: number; name: string }[];
  _count: { reportedIssues: number; assignedIssues: number };
};

/** FR-12.10 - one row of an app's webhook delivery log. */
export type WebhookDelivery = {
  id: string;
  event: string;
  payload: { issueNumber?: string };
  attempts: number;
  lastStatus: string | null;
  nextAttemptAt: string | null;
  deliveredAt: string | null;
  createdAt: string;
};

export type UserManual = { id: number; title: string; url: string; sequence: number };

export const STATUS_LABELS: Record<IssueStatus, string> = {
  open: 'Open',
  in_progress: 'In Progress',
  resolved: 'Resolved',
  closed: 'Closed',
};

export const PRIORITY_LABELS: Record<Priority, string> = {
  not_set: 'Not set',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
};

/** FR-2.7 - shown as help text where priority is set. */
export const PRIORITY_HELP: Record<Priority, string> = {
  not_set: 'Not triaged yet.',
  high: 'Blocks field work or loses data, with no workaround.',
  medium: 'A feature is broken but a workaround exists.',
  low: 'Cosmetic or minor.',
};
