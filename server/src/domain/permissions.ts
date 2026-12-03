import type { Role } from '@prisma/client';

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

/** FR-2.2 - issues may only be assigned to active admins or developers. */
export const ASSIGNABLE_ROLES: Role[] = ['dev', 'admin'];
