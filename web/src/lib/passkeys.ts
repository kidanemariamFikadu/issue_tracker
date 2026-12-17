import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
  type AuthenticationResponseJSON,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';
import { ApiError, api } from './api';
import { describePasskeyError } from './two-factor';

/**
 * FR-10.1 - passkeys in the browser, through @simplewebauthn/browser.
 *
 * Phones (Safari on iOS in particular) only show the fingerprint or face prompt
 * when it is started straight from a tap. A network request between the tap and
 * the prompt can use that tap up. So the challenge is fetched BEFORE the tap
 * wherever possible (`prefetchStepUp`, the login options after the password
 * step, the registration options before "Create passkey"), and the tap itself
 * goes straight to the prompt.
 */

export type { AuthenticationResponseJSON };

/** False on browsers without WebAuthn; the passkey options are then hidden. */
export function passkeysSupported(): boolean {
  try {
    return browserSupportsWebAuthn();
  } catch {
    return false;
  }
}

/** A failed passkey prompt, with a message written for the user. */
export class PasskeyError extends Error {}

/** The message to show for anything a two-factor action threw. */
export function messageOf(caught: unknown, fallback: string): string {
  if (caught instanceof ApiError || caught instanceof PasskeyError) return caught.message;
  return fallback;
}

async function prompt<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw new PasskeyError(describePasskeyError(error as { name?: string; code?: string }));
  }
}

export const getAssertion = (optionsJSON: PublicKeyCredentialRequestOptionsJSON) =>
  prompt(() => startAuthentication({ optionsJSON }));

export const createCredential = (optionsJSON: PublicKeyCredentialCreationOptionsJSON) =>
  prompt(() => startRegistration({ optionsJSON }));

/* --- step-up: one cached challenge per page, since the server keeps one per user --- */

const FRESH_MS = 4 * 60 * 1000; // the server's challenge lives five minutes
let cached: { options: Promise<PublicKeyCredentialRequestOptionsJSON>; at: number } | null = null;

/** Fetches the step-up challenge ahead of the tap (call it when a form gets focus). */
export function prefetchStepUp(): Promise<PublicKeyCredentialRequestOptionsJSON> {
  if (cached && Date.now() - cached.at < FRESH_MS) return cached.options;
  const entry = {
    options: api
      .post<{ options: PublicKeyCredentialRequestOptionsJSON }>('/auth/passkeys/challenge')
      .then((r) => r.options),
    at: Date.now(),
  };
  // A failed fetch is not kept, so the next attempt asks again.
  entry.options.catch(() => {
    if (cached === entry) cached = null;
  });
  cached = entry;
  return entry.options;
}

/** A passkey assertion for a sensitive change (step-up). Each challenge is used once. */
export async function stepUpAssertion(): Promise<{ passkey: AuthenticationResponseJSON }> {
  const pending = prefetchStepUp();
  cached = null;
  const options = await pending;
  return { passkey: await getAssertion(options) };
}

export type PasskeyRow = {
  id: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
  backupEligible: boolean;
  backedUp: boolean;
};
