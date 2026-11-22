import crypto from 'node:crypto';
import { authenticator } from 'otplib';
import { prisma } from '../../prisma.js';
import { hashToken } from '../../middleware/auth.js';

/**
 * NFR-2 - the second factor: a six-digit authenticator code, or one of eight
 * single-use recovery codes.
 *
 * Two properties matter. A code is accepted ONCE: the time step it belongs to is
 * recorded, and a code from that step or an earlier one is refused, so a code
 * that was watched or phished cannot be replayed within its 30 seconds. And a
 * recovery code is consumed when used, so losing the phone is recoverable
 * without anyone editing the database.
 */

// One step either side tolerates a phone clock that is a little off.
authenticator.options = { window: 1 };

export const TOTP_STEP_SECONDS = 30;
export const RECOVERY_CODE_COUNT = 8;

/** The time step a code with this delta belongs to. */
export function totpStep(delta: number, nowMs = Date.now()): number {
  return Math.floor(nowMs / 1000 / TOTP_STEP_SECONDS) + delta;
}

/** Strips spaces and dashes; what the user typed or pasted. */
export function compact(input: string): string {
  return input.replace(/[\s-]/g, '');
}

export const isTotpShape = (input: string) => /^\d{6}$/.test(compact(input));

/** Recovery codes are 10 hex characters. Returns the upper-case form, or null. */
export function normaliseRecoveryCode(input: string): string | null {
  const value = compact(input).toUpperCase();
  return /^[0-9A-F]{10}$/.test(value) ? value : null;
}

export function generateRecoveryCodes(): string[] {
  return Array.from({ length: RECOVERY_CODE_COUNT }, () =>
    crypto.randomBytes(5).toString('hex').toUpperCase(),
  );
}

export const hashRecoveryCodes = (codes: string[]) => JSON.stringify(codes.map(hashToken));

function storedHashes(stored: string | null): string[] {
  if (!stored) return [];
  try {
    const parsed = JSON.parse(stored) as unknown;
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

export type SecondFactorResult =
  | { ok: true; via: 'totp' | 'recovery'; recoveryCodesLeft?: number }
  | { ok: false; reason: 'invalid' | 'replayed' };

type Factors = {
  id: string;
  twoFactorSecret: string | null;
  twoFactorRecoveryCodes: string | null;
};

/**
 * Checks a code against the user's active secret or recovery codes and, on
 * success, records that it was used. Safe against two requests racing with the
 * same code: only one update can claim it.
 */
export async function checkSecondFactor(user: Factors, input: string): Promise<SecondFactorResult> {
  if (isTotpShape(input)) {
    if (!user.twoFactorSecret) return { ok: false, reason: 'invalid' };
    let delta: number | null = null;
    try {
      delta = authenticator.checkDelta(compact(input), user.twoFactorSecret);
    } catch {
      delta = null;
    }
    if (delta === null || delta === undefined) return { ok: false, reason: 'invalid' };

    const step = totpStep(delta);
    const claimed = await prisma.user.updateMany({
      where: { id: user.id, OR: [{ twoFactorLastStep: null }, { twoFactorLastStep: { lt: step } }] },
      data: { twoFactorLastStep: step },
    });
    return claimed.count === 1 ? { ok: true, via: 'totp' } : { ok: false, reason: 'replayed' };
  }

  const code = normaliseRecoveryCode(input);
  if (!code) return { ok: false, reason: 'invalid' };
  const hashes = storedHashes(user.twoFactorRecoveryCodes);
  const mine = hashToken(code);
  if (!hashes.includes(mine)) return { ok: false, reason: 'invalid' };

  const left = hashes.filter((h) => h !== mine);
  // Only succeeds if nobody changed the list since it was read: single use.
  const consumed = await prisma.user.updateMany({
    where: { id: user.id, twoFactorRecoveryCodes: user.twoFactorRecoveryCodes },
    data: { twoFactorRecoveryCodes: JSON.stringify(left) },
  });
  return consumed.count === 1
    ? { ok: true, via: 'recovery', recoveryCodesLeft: left.length }
    : { ok: false, reason: 'replayed' };
}

/** Checks a code against a secret that is still being enrolled; nothing is recorded. */
export function checkEnrolmentCode(secret: string, input: string): number | null {
  if (!isTotpShape(input)) return null;
  try {
    const delta = authenticator.checkDelta(compact(input), secret);
    return delta === null || delta === undefined ? null : totpStep(delta);
  } catch {
    return null;
  }
}
