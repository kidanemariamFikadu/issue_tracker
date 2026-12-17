/**
 * Emergency account recovery (the `recover-account` operator command).
 *
 * For a person, usually an administrator or developer, who has lost every second
 * factor (authenticator phone, passkeys) AND their recovery codes, so they cannot
 * sign in and no other administrator can help. There is deliberately no HTTP route
 * for this: it is run by whoever operates the server, on the server or container,
 * because being able to run it already means holding the database credentials.
 *
 * Pure rules only, so they can be unit-tested without a database. The database
 * work is in modules/admin/account-recovery.ts.
 *
 * What a recovery does (and why):
 *  - removes EVERY second factor: the authenticator secret, a pending secret, the
 *    last-used time step, the recovery codes and all passkeys (and any pending
 *    passkey challenge), so nothing left from the lost devices still works;
 *  - revokes every session and API token, so a stolen device is signed out;
 *  - retires the old password (replaced by an unusable hash): with the factors gone,
 *    the old password alone would otherwise let whoever knows it sign in and enrol
 *    THEIR factor before the owner does;
 *  - issues a one-time reset link (the same mechanism and 72-hour lifetime as an
 *    invite, modules/admin/invites.ts). Because the account still has a password
 *    hash, the link is a reset, not first-time setup, so following it does NOT sign
 *    anyone in (CLAUDE.md "Account security"): the person sets a new password, signs
 *    in with it, and requireTwoFactor sends an admin or developer to enrol a new
 *    second factor before anything else.
 */
import { normaliseEmail } from './admin-bootstrap.js';
import type { FactorState } from './second-factor.js';

export type RecoveryArgs =
  | { ok: true; email?: string; yes: boolean; help: boolean }
  | { ok: false; message: string };

/** Reads `--email x`, `--email=x`, `--yes` (or `-y`) and `--help`. Anything else, a password included, is refused. */
export function parseRecoveryArgs(argv: string[]): RecoveryArgs {
  let email: string | undefined;
  let yes = false;
  let help = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    const eq = arg.startsWith('--') ? arg.indexOf('=') : -1;
    const flag = eq > 0 ? arg.slice(0, eq) : arg;
    const inline = eq > 0 ? arg.slice(eq + 1) : undefined;
    if (flag === '--email') {
      if (inline !== undefined) {
        email = inline;
      } else {
        const next = argv[i + 1];
        if (next === undefined || next.startsWith('-')) return { ok: false, message: '--email needs a value.' };
        email = next;
        i += 1;
      }
      if (!email.trim()) return { ok: false, message: '--email needs a value.' };
    } else if ((flag === '--yes' || flag === '-y') && inline === undefined) {
      yes = true;
    } else if ((flag === '--help' || flag === '-h') && inline === undefined) {
      help = true;
    } else {
      return { ok: false, message: `Unknown argument "${flag}". Use --email <address> and, to skip the question, --yes.` };
    }
  }
  return { ok: true, email, yes, help };
}

/** The account as the decision needs it; null when no account uses the address. */
export type RecoveryTarget = {
  email: string;
  role: string;
  status: string;
  deleted: boolean;
} | null;

export type RecoveryPlan = { action: 'recover' } | { action: 'refuse'; message: string };

export function planRecovery(target: RecoveryTarget): RecoveryPlan {
  // A deleted account answers like an unknown one: there is nothing to recover.
  if (!target || target.deleted) {
    return { action: 'refuse', message: 'No account uses that email address. Nothing was changed.' };
  }
  if (target.status !== 'active') {
    return {
      action: 'refuse',
      message:
        'That account is inactive, so it cannot sign in anyway. An administrator must make it active again first ' +
        '(Settings > Users). Nothing was changed.',
    };
  }
  return { action: 'recover' };
}

/**
 * Whether to ask before changing anything. `--yes` skips the question. Without it the
 * operator must type the email address back, which needs a terminal: a run with no
 * terminal (a script, a pipe, `docker compose run -T`) and no `--yes` is refused.
 */
export function confirmationMode(opts: { yes: boolean; interactive: boolean }): 'skip' | 'ask' | 'refuse' {
  if (opts.yes) return 'skip';
  return opts.interactive ? 'ask' : 'refuse';
}

/** The typed confirmation must be the account's address (case and surrounding spaces ignored). */
export function confirmationMatches(typed: string, email: string): boolean {
  const t = normaliseEmail(typed);
  return t.length > 0 && t === normaliseEmail(email);
}

/**
 * The user columns a recovery clears: the confirmed and pending authenticator
 * secrets, the replay guard and the recovery codes. Passkeys, challenges, sessions
 * and tokens are rows of their own and are removed beside this.
 */
export const CLEARED_FACTOR_FIELDS = {
  twoFactorSecret: null,
  twoFactorConfirmedAt: null,
  twoFactorPendingSecret: null,
  twoFactorLastStep: null,
  twoFactorRecoveryCodes: null,
} as const;

/** After a recovery, the account has no second factor of any kind (no passkeys remain). */
export function factorStateAfterRecovery(): FactorState {
  return { twoFactorConfirmedAt: CLEARED_FACTOR_FIELDS.twoFactorConfirmedAt, passkeyCount: 0 };
}

/** What was removed, for the operator's output and the audit row. Counts only, never a secret. */
export type RecoveryCounts = {
  authenticatorRemoved: boolean;
  passkeysRemoved: number;
  recoveryCodesCleared: boolean;
  sessionsRevoked: number;
  apiTokensRevoked: number;
};

export function describeRecovery(counts: RecoveryCounts): string[] {
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  return [
    `Authenticator app: ${counts.authenticatorRemoved ? 'removed' : 'none was set up'}.`,
    `Passkeys removed: ${counts.passkeysRemoved}.`,
    `Recovery codes: ${counts.recoveryCodesCleared ? 'cleared' : 'none were left'}.`,
    `Signed out: ${plural(counts.sessionsRevoked, 'session', 'sessions')} revoked, ${plural(counts.apiTokensRevoked, 'API token', 'API tokens')} revoked.`,
    'Old password: retired (it no longer works).',
  ];
}

/** Who the audit row and the notification name as having done it. There is no signed-in user. */
export const RECOVERY_ACTOR_NAME = 'the server operator (recover-account command)';
export const RECOVERY_VIA = 'operator_command';
