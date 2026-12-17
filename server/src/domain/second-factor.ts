import type { Role } from '@prisma/client';
import { twoFactorRequired } from './permissions.js';

/**
 * NFR-2 / FR-10.1 - the only definition of "this account has two-factor".
 *
 * Two kinds of second factor exist: an authenticator app (TOTP, confirmed when
 * `twoFactorConfirmedAt` is set) and passkeys (WebAuthn credentials confirmed
 * by fingerprint, face or a device PIN). Having at least one confirmed factor of
 * either kind is what counts. Recovery codes are a fallback for those factors,
 * not a factor of their own: they exist whenever a factor does.
 *
 * Every check that used to read `twoFactorConfirmedAt` alone (the requireTwoFactor
 * gate, mustEnrollTwoFactor, the sign-in second step, the step-up before a
 * sensitive change, the admin Users list) goes through these functions.
 */

export type SecondFactorMethod = 'totp' | 'passkey';

export type FactorState = {
  /** When the authenticator app was confirmed; null if there is none. */
  twoFactorConfirmedAt: Date | null;
  /** How many passkeys the account has registered. */
  passkeyCount: number;
};

/** The second factors the account can use, in the order the sign-in screen offers them. */
export function secondFactorMethods(state: FactorState): SecondFactorMethod[] {
  const methods: SecondFactorMethod[] = [];
  if (state.passkeyCount > 0) methods.push('passkey');
  if (state.twoFactorConfirmedAt !== null) methods.push('totp');
  return methods;
}

/** At least one confirmed passkey OR a confirmed authenticator app. */
export function hasSecondFactor(state: FactorState): boolean {
  return secondFactorMethods(state).length > 0;
}

/** NFR-2 - an admin or developer without any second factor must enrol before anything else. */
export function mustEnrollSecondFactor(role: Role, state: FactorState): boolean {
  return twoFactorRequired(role) && !hasSecondFactor(state);
}

/**
 * Whether a factor may be removed. Removing one is refused when it would leave a
 * role that requires two-factor with none at all. A reporter may remove their
 * last factor, which turns two-factor off.
 */
export function mayRemoveFactor(
  role: Role,
  state: FactorState,
  removing: { totp: true } | { passkeys: number },
): boolean {
  const after: FactorState =
    'totp' in removing
      ? { ...state, twoFactorConfirmedAt: null }
      : { ...state, passkeyCount: Math.max(0, state.passkeyCount - removing.passkeys) };
  return !mustEnrollSecondFactor(role, after);
}

/**
 * Recovery codes are issued when the FIRST factor of any kind is enrolled, so an
 * account with only passkeys still has them. Adding a further passkey keeps the
 * codes the user already saved.
 */
export function issuesRecoveryCodes(before: FactorState): boolean {
  return !hasSecondFactor(before);
}
