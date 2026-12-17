import type { IssueStatus, Role } from '@prisma/client';

/**
 * Chapter 2 - the capability matrix. Every capability here is checked on the
 * server for each action and API call, not only hidden in the UI (NFR-2, GAP-2).
 */
export const PERMISSIONS = {
  // Reporter (user)
  'issue.create': ['user', 'dev', 'admin'],
  'issue.view.own': ['user', 'dev', 'admin'],
  'issue.view.all': ['dev', 'admin'],
  'issue.edit.own': ['user', 'dev', 'admin'],
  'issue.comment': ['user', 'dev', 'admin'],
  'issue.follow': ['user', 'dev', 'admin'],
  'issue.reopen.own': ['user', 'dev', 'admin'],
  'manual.read': ['user', 'dev', 'admin'],

  // Developer (dev)
  'issue.triage': ['dev', 'admin'], // category, application, priority, status
  'issue.close.duplicate': ['dev', 'admin'],
  'issue.filter.assigned': ['dev', 'admin'],
  /**
   * FR-3.6 - send a comment on a module-filed issue to the external reporter, or
   * change one they can already read. Only those who read the whole thread: a
   * staff reporter's comment there stays inside the tracker.
   */
  'issue.comment.to_reporter': ['dev', 'admin'],

  // Admin
  'issue.assign': ['admin'],
  'issue.export': ['admin'],
  /** FR-8.5 - soft-delete an issue, see deleted issues, and restore one. */
  'issue.delete': ['admin'],
  /** FR-2.9 - bulk triage from the list; assignment within it stays admin-only. */
  'issue.bulk': ['dev', 'admin'],
  'report.view': ['admin'],
  'settings.manage': ['admin'],
  'user.manage': ['admin'],
  'application.manage': ['admin'],
  'category.manage': ['admin'],
  'manual.manage': ['admin'],
  'agent.manage': ['admin'],

  /** FR-13.2 - any signed-in, active user can report an incident. */
  'incident.report': ['user', 'dev', 'admin'],
  /** FR-13.7, FR-13.17 - participants, class, deletion, external report, access log. */
  'incident.manage': ['admin'],
  'incident.export': ['admin'],
  /** FR-13.1 - incident types. */
  'incident.types': ['admin'],
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export function can(role: Role, permission: Permission): boolean {
  return (PERMISSIONS[permission] as readonly Role[]).includes(role);
}

/** The permission set handed to the client so the UI can hide what it must not offer. */
export function permissionsFor(role: Role): Permission[] {
  return (Object.keys(PERMISSIONS) as Permission[]).filter((p) => can(role, p));
}

/** NFR-2 - 2FA is required for admins and developers, optional for reporters. */
export function twoFactorRequired(role: Role): boolean {
  return role === 'admin' || role === 'dev';
}

/** FR-1.5 - a report can be corrected only while it is still being worked on. */
export const EDITABLE_STATUSES: IssueStatus[] = ['open', 'in_progress'];

export type EditCheck = { ok: true } | { ok: false; why: 'not_yours' | 'status'; reason: string };

/**
 * FR-1.5 - who may change what a report says: its application, title,
 * description, steps, expected and actual result, and its attachments.
 *
 * Only the person who filed it, whatever their role, and only while it is Open
 * or In Progress. Developers and admins change category, application, priority
 * and status of other people's issues through triage (FR-2.1), never the words.
 * A module-filed issue has no staff creator, so no staff account can rewrite it;
 * staff add files to it through a comment.
 */
export function checkReportEdit(
  user: { id: string; role: Role },
  issue: { createdById: string | null; status: IssueStatus },
): EditCheck {
  if (!can(user.role, 'issue.edit.own') || issue.createdById === null || issue.createdById !== user.id) {
    return { ok: false, why: 'not_yours', reason: 'Only the person who reported an issue can edit it.' };
  }
  if (!EDITABLE_STATUSES.includes(issue.status)) {
    return {
      ok: false,
      why: 'status',
      reason: `A ${issue.status === 'resolved' ? 'resolved' : 'closed'} issue can no longer be edited.`,
    };
  }
  return { ok: true };
}

/** FR-2.2 - issues may only be assigned to active admins or developers. */
export const ASSIGNABLE_ROLES: Role[] = ['dev', 'admin'];
