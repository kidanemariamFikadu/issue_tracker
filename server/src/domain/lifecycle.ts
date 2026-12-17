import type { IssueStatus, Role } from '@prisma/client';

/**
 * FR-2.5 - the status lifecycle. Any transition not listed here is rejected.
 *
 *  Open         -> In Progress   Developer, admin
 *  In Progress  -> Resolved      Developer, admin
 *  Open         -> Closed        Developer, admin (duplicate or not a bug)
 *  Resolved     -> Closed        Automatic 14 days after resolution, or developer, admin
 *  Resolved     -> Open          The issue's reporter within 14 days of resolution, or developer, admin
 */

export const REOPEN_WINDOW_DAYS = 14;

/** Who is permitted to drive a given transition. */
export type Actor =
  | { kind: 'user'; role: Role; userId: string }
  /** FR-12.9 - an end user acting through the embedded module. */
  | { kind: 'external'; externalReporterId: string }
  | { kind: 'system' }; // the scheduled auto-close job

/**
 * Who filed the issue. A staff-filed issue has `createdById`; one filed through
 * the module has `externalReporterId`. Exactly one is set (PRD Chapter 4).
 */
export type IssueOwnership = {
  createdById?: string | null;
  externalReporterId?: string | null;
  resolvedAt: Date | null;
};

/** True when this actor is the issue's own reporter, staff or external. */
function isReporter(actor: Actor, issue: IssueOwnership): boolean {
  if (actor.kind === 'user') {
    return issue.createdById != null && actor.userId === issue.createdById;
  }
  if (actor.kind === 'external') {
    return (
      issue.externalReporterId != null && actor.externalReporterId === issue.externalReporterId
    );
  }
  return false;
}

type Transition = {
  from: IssueStatus;
  to: IssueStatus;
  /** Roles that may always make this change. */
  roles: Role[];
  /** The issue's own reporter may make it, subject to `window`. */
  reporter?: boolean;
  /** The scheduled job may make it. */
  system?: boolean;
  /** Reporter-driven transitions are limited to this many days after resolvedAt. */
  windowDays?: number;
};

export const TRANSITIONS: Transition[] = [
  { from: 'open', to: 'in_progress', roles: ['dev', 'admin'] },
  { from: 'in_progress', to: 'resolved', roles: ['dev', 'admin'] },
  // A developer may also pick an issue back up, and resolve straight from Open is not allowed.
  { from: 'in_progress', to: 'open', roles: ['dev', 'admin'] },
  { from: 'open', to: 'closed', roles: ['dev', 'admin'] },
  { from: 'in_progress', to: 'closed', roles: ['dev', 'admin'] },
  { from: 'resolved', to: 'closed', roles: ['dev', 'admin'], system: true },
  {
    from: 'resolved',
    to: 'open',
    roles: ['dev', 'admin'],
    reporter: true,
    windowDays: REOPEN_WINDOW_DAYS,
  },
];

export type TransitionCheck = { ok: true } | { ok: false; reason: string };

export function daysSince(from: Date, now: Date): number {
  return (now.getTime() - from.getTime()) / 86_400_000;
}

/**
 * FR-2.5 - decide whether `actor` may move an issue from `from` to `to`.
 * Called on the server for every status write (NFR-2, closes GAP-2).
 */
export function canTransition(params: {
  from: IssueStatus;
  to: IssueStatus;
  actor: Actor;
  issue: IssueOwnership;
  now?: Date;
}): TransitionCheck {
  const { from, to, actor, issue } = params;
  const now = params.now ?? new Date();

  if (from === to) return { ok: false, reason: 'The issue is already in that status.' };

  const transition = TRANSITIONS.find((t) => t.from === from && t.to === to);
  if (!transition) {
    return { ok: false, reason: `Cannot move an issue from ${label(from)} to ${label(to)}.` };
  }

  if (actor.kind === 'system') {
    return transition.system
      ? { ok: true }
      : { ok: false, reason: 'That transition cannot be made automatically.' };
  }

  if (actor.kind === 'user' && transition.roles.includes(actor.role)) return { ok: true };

  if (transition.reporter && isReporter(actor, issue)) {
    if (transition.windowDays != null) {
      if (!issue.resolvedAt) {
        return { ok: false, reason: 'The issue has no resolution date to reopen against.' };
      }
      if (daysSince(issue.resolvedAt, now) > transition.windowDays) {
        return {
          ok: false,
          reason: `A reporter can only reopen an issue within ${transition.windowDays} days of resolution.`,
        };
      }
    }
    return { ok: true };
  }

  return { ok: false, reason: `You are not allowed to move an issue to ${label(to)}.` };
}

/**
 * FR-2.8 / FR-2.6 - the reason that goes with a close, for the ordinary status
 * change, the board and bulk triage alike. Closing an issue that is not Resolved
 * needs one, and "duplicate" is not accepted here: it names no original, so only
 * the mark-as-duplicate action may record it.
 */
export function checkCloseReason(params: {
  from: IssueStatus;
  to: IssueStatus;
  closeReason?: 'duplicate' | 'not_a_bug' | 'other';
}): TransitionCheck {
  if (params.to !== 'closed') return { ok: true };
  if (params.closeReason === 'duplicate') {
    return {
      ok: false,
      reason:
        'To close an issue as a duplicate, use "Close as duplicate" on the issue and give the original issue number.',
    };
  }
  if (!params.closeReason && params.from !== 'resolved') {
    return { ok: false, reason: 'Say why the issue is being closed.' };
  }
  return { ok: true };
}

/** Transitions available to this actor right now - drives the UI without being the authority. */
export function availableTransitions(params: {
  from: IssueStatus;
  actor: Actor;
  issue: IssueOwnership;
  now?: Date;
}): IssueStatus[] {
  return TRANSITIONS.filter((t) => t.from === params.from)
    .map((t) => t.to)
    .filter((to) => canTransition({ ...params, to }).ok);
}

export const STATUS_LABELS: Record<IssueStatus, string> = {
  open: 'Open',
  in_progress: 'In Progress',
  resolved: 'Resolved',
  closed: 'Closed',
};

function label(status: IssueStatus): string {
  return STATUS_LABELS[status];
}
