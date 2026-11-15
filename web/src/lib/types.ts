export type Role = 'user' | 'dev' | 'admin';
export type IssueStatus = 'open' | 'in_progress' | 'resolved' | 'closed';
export type Priority = 'not_set' | 'low' | 'medium' | 'high';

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
  | 'agent.manage';

export type CurrentUser = {
  id: string;
  name: string;
  email: string;
  role: Role;
  status: 'active' | 'inactive';
  profilePhoto: string | null;
  twoFactorEnabled: boolean;
  applicationIds?: number[];
};

export type Session = {
  user: CurrentUser;
  permissions: Permission[];
  mustEnrollTwoFactor: boolean;
};

export type NamedRef = { id: string; name: string };
export type Application = { id: number; name: string; active: boolean };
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
  creator: NamedRef;
  assignee: NamedRef | null;
  resolver: NamedRef | null;
  _count: { comments: number; attachments: number };
};

export type Issue = IssueListItem & {
  description: string;
  stepsToReproduce: string;
  expectedActual: string;
  closedAt: string | null;
  attachmentsPurgedAt: string | null;
  agent: Agent | null;
  original: { id: string; issueNumber: string; issue: string; status: IssueStatus } | null;
  duplicates: { id: string; issueNumber: string; issue: string }[];
  attachments: Attachment[];
  isFollowing: boolean;
  isCreator: boolean;
  /** FR-2.5 - what this viewer may do next, from the server's lifecycle. */
  availableTransitions: IssueStatus[];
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
  author: { id: string; name: string; profilePhoto?: string | null };
  attachments: Attachment[];
  canEdit: boolean;
};

export type IssueEvent = {
  id: string;
  field: string;
  oldValue: string | null;
  newValue: string | null;
  createdAt: string;
  actor: NamedRef | null;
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
