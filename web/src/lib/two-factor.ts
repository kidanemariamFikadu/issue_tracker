/**
 * FR-10.1 / NFR-2 - pure helpers for the two-factor screens, kept free of the
 * browser so they can be unit tested.
 */

/** An authenticator key in groups of four, as people read it aloud or type it. */
export function groupKey(secret: string): string {
  return (secret.replace(/\s+/g, '').toUpperCase().match(/.{1,4}/g) ?? []).join(' ');
}

/** What the user typed or pasted, without spaces or dashes. */
export function compactCode(input: string): string {
  return input.replace(/[\s-]/g, '');
}

/** A six-digit authenticator code, allowing "123 456" as pasted from some apps. */
export function isSixDigitCode(input: string): boolean {
  return /^\d{6}$/.test(compactCode(input));
}

/**
 * A sensible default name for a new passkey, from the browser's user agent, so a
 * list of several makes sense ("iPhone", "Android phone"). The user can change it.
 */
export function defaultPasskeyName(userAgent: string): string {
  if (/iPhone/i.test(userAgent)) return 'iPhone';
  if (/iPad/i.test(userAgent)) return 'iPad';
  if (/Android/i.test(userAgent)) return /Mobile/i.test(userAgent) ? 'Android phone' : 'Android tablet';
  if (/Macintosh|Mac OS X/i.test(userAgent)) return 'Mac';
  if (/Windows/i.test(userAgent)) return 'Windows computer';
  if (/CrOS/i.test(userAgent)) return 'Chromebook';
  if (/Linux/i.test(userAgent)) return 'Linux computer';
  return 'Passkey';
}

/**
 * A plain message for a failed passkey prompt. The browser's own messages are
 * technical and differ by browser; these say what to do next. `name` is the
 * DOMException name and `code` the @simplewebauthn/browser error code.
 */
export function describePasskeyError(error: { name?: string; code?: string } | null | undefined): string {
  const name = error?.name ?? '';
  const code = error?.code ?? '';
  if (code === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED' || name === 'InvalidStateError') {
    return 'This device already has a passkey for your account.';
  }
  if (code === 'ERROR_AUTHENTICATOR_MISSING_USER_VERIFICATION_SUPPORT') {
    return 'This device cannot check your fingerprint, face or screen lock. Use another device, or a code.';
  }
  if (code === 'ERROR_INVALID_DOMAIN' || code === 'ERROR_INVALID_RP_ID' || name === 'SecurityError') {
    return 'Passkeys do not work on this web address. Use a code instead, and tell an administrator.';
  }
  if (code === 'ERROR_CEREMONY_ABORTED' || name === 'NotAllowedError' || name === 'AbortError') {
    return 'The passkey request was cancelled or timed out. Try again.';
  }
  return 'The passkey did not work. Try again, or use a code instead.';
}
