import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma } from '../../prisma.js';
import { env } from '../../env.js';
import type { FactorState } from '../../domain/second-factor.js';

/**
 * FR-10.1 / NFR-2 - passkeys (WebAuthn) as a second factor.
 *
 * A passkey never replaces the password here: sign-in checks the password first,
 * in the same request that checks the passkey, so a passkey alone opens nothing.
 *
 * Challenges. Every ceremony starts with a random challenge the server issued
 * for one user and one purpose (register, login, step_up). They are kept in the
 * `webauthn_challenges` table rather than in a signed token, because a signed
 * token cannot be made single-use without storing a "used" marker anyway, and a
 * row gives that for free: checking a challenge DELETES it, so whichever request
 * gets the delete wins and a replay finds nothing. The row also works across API
 * instances (an in-memory map would not) and survives no longer than
 * CHALLENGE_TTL_MS; the prune job removes stale rows. Issuing a new challenge
 * for the same user and purpose drops the older one, so only the latest attempt
 * can finish. Challenges and credentials are never logged.
 */

export const CHALLENGE_TTL_MS = 5 * 60 * 1000;

export type ChallengePurpose = 'register' | 'login' | 'step_up';

/** A browser's credential JSON is small; anything far larger is not one. */
const b64 = z.string().max(16_384).regex(/^[A-Za-z0-9_-]*={0,2}$/);

export const authenticationResponseSchema = z.object({
  id: b64.min(1),
  rawId: b64.min(1),
  type: z.literal('public-key'),
  response: z.object({
    clientDataJSON: b64,
    authenticatorData: b64,
    signature: b64,
    userHandle: b64.optional(),
  }),
  clientExtensionResults: z.record(z.unknown()).default({}),
  authenticatorAttachment: z.enum(['platform', 'cross-platform']).optional(),
});

export const registrationResponseSchema = z.object({
  id: b64.min(1),
  rawId: b64.min(1),
  type: z.literal('public-key'),
  response: z.object({
    clientDataJSON: b64,
    attestationObject: b64,
    authenticatorData: b64.optional(),
    transports: z.array(z.string().max(32)).max(10).optional(),
    publicKeyAlgorithm: z.number().int().optional(),
    publicKey: b64.optional(),
  }),
  clientExtensionResults: z.record(z.unknown()).default({}),
  authenticatorAttachment: z.enum(['platform', 'cross-platform']).optional(),
});

export type PasskeyAssertion = z.infer<typeof authenticationResponseSchema>;

/** The number of passkeys and the TOTP state, the input to domain/second-factor.ts. */
export async function factorStateOf(user: {
  id: string;
  twoFactorConfirmedAt: Date | null;
}): Promise<FactorState> {
  const passkeyCount = await prisma.passkey.count({ where: { userId: user.id } });
  return { twoFactorConfirmedAt: user.twoFactorConfirmedAt, passkeyCount };
}

async function storeChallenge(userId: string, purpose: ChallengePurpose, challenge: string) {
  await prisma.$transaction([
    prisma.webauthnChallenge.deleteMany({ where: { userId, purpose } }),
    prisma.webauthnChallenge.create({
      data: { userId, purpose, challenge, expiresAt: new Date(Date.now() + CHALLENGE_TTL_MS) },
    }),
  ]);
}

/** The challenge the browser signed, read from clientDataJSON; null if it is not readable. */
function challengeIn(clientDataJSON: string): string | null {
  try {
    const parsed = JSON.parse(Buffer.from(clientDataJSON, 'base64url').toString('utf8')) as {
      challenge?: unknown;
    };
    return typeof parsed.challenge === 'string' && parsed.challenge.length > 0 ? parsed.challenge : null;
  } catch {
    return null;
  }
}

/**
 * Claims the challenge a response was made for: it must have been issued to this
 * user, for this purpose, and not have expired. It is deleted either way, so it
 * can be tried once.
 */
async function claimChallenge(
  userId: string,
  purpose: ChallengePurpose,
  clientDataJSON: string,
): Promise<string | null> {
  const challenge = challengeIn(clientDataJSON);
  if (!challenge) return null;
  const claimed = await prisma.webauthnChallenge.deleteMany({
    where: { challenge, userId, purpose, expiresAt: { gt: new Date() } },
  });
  return claimed.count === 1 ? challenge : null;
}

/** The credentials a user already has, for excludeCredentials / allowCredentials. */
async function credentialsOf(userId: string) {
  const rows = await prisma.passkey.findMany({
    where: { userId },
    select: { credentialId: true, transports: true },
  });
  return rows.map((r) => ({ id: r.credentialId, transports: r.transports }));
}

export async function registrationOptions(user: {
  id: string;
  email: string;
  name: string;
}): Promise<PublicKeyCredentialCreationOptionsJSON> {
  const options = await generateRegistrationOptions({
    rpName: env.webauthn.rpName,
    rpID: env.webauthn.rpID,
    userName: user.email,
    userDisplayName: user.name,
    // A stable, non-secret handle, so one authenticator keeps one passkey per account.
    userID: new TextEncoder().encode(user.id),
    timeout: CHALLENGE_TTL_MS,
    attestationType: 'none',
    excludeCredentials: await credentialsOf(user.id),
    // No authenticatorAttachment: a phone's own fingerprint or face unlock, a
    // phone used across the room (hybrid) and a USB or NFC key all work.
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
  });
  await storeChallenge(user.id, 'register', options.challenge);
  return options;
}

export type RegistrationOutcome =
  | { ok: true; passkey: { id: string; name: string } }
  | { ok: false; reason: 'challenge' | 'invalid' | 'duplicate' };

export async function verifyRegistration(
  userId: string,
  response: RegistrationResponseJSON,
  name: string,
): Promise<RegistrationOutcome> {
  const challenge = await claimChallenge(userId, 'register', response.response.clientDataJSON);
  if (!challenge) return { ok: false, reason: 'challenge' };

  let info;
  try {
    const result = await verifyRegistrationResponse({
      response,
      expectedChallenge: challenge,
      expectedOrigin: env.webauthn.origin,
      expectedRPID: env.webauthn.rpID,
      requireUserVerification: true,
    });
    if (!result.verified) return { ok: false, reason: 'invalid' };
    info = result.registrationInfo;
  } catch {
    // The library's message can quote the client data; it is not passed on.
    return { ok: false, reason: 'invalid' };
  }

  try {
    const created = await prisma.passkey.create({
      data: {
        userId,
        credentialId: info.credential.id,
        publicKey: Buffer.from(info.credential.publicKey),
        counter: BigInt(info.credential.counter),
        transports: (info.credential.transports ?? []).slice(0, 10),
        name,
        backupEligible: info.credentialDeviceType === 'multiDevice',
        backedUp: info.credentialBackedUp,
      },
      select: { id: true, name: true },
    });
    return { ok: true, passkey: created };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return { ok: false, reason: 'duplicate' };
    }
    throw error;
  }
}

/** Options for proving a passkey the user already has (sign-in or step-up). */
export async function assertionOptions(
  userId: string,
  purpose: Exclude<ChallengePurpose, 'register'>,
): Promise<PublicKeyCredentialRequestOptionsJSON | null> {
  const allowCredentials = await credentialsOf(userId);
  if (allowCredentials.length === 0) return null;
  const options = await generateAuthenticationOptions({
    rpID: env.webauthn.rpID,
    allowCredentials,
    timeout: CHALLENGE_TTL_MS,
    userVerification: 'required',
  });
  await storeChallenge(userId, purpose, options.challenge);
  return options;
}

export type AssertionOutcome = { ok: true; passkeyId: string } | { ok: false };

/**
 * Checks a passkey assertion for this user: the challenge was issued to them for
 * this purpose and is unused, the credential is one of THEIR passkeys, the origin
 * and rpID match, the user was verified (fingerprint, face or PIN), and the
 * signature counter moved forward (authenticators that keep no counter report 0
 * every time, which is allowed only while the stored counter is also 0).
 */
export async function verifyAssertion(
  userId: string,
  purpose: Exclude<ChallengePurpose, 'register'>,
  response: PasskeyAssertion,
): Promise<AssertionOutcome> {
  const challenge = await claimChallenge(userId, purpose, response.response.clientDataJSON);
  if (!challenge) return { ok: false };

  const passkey = await prisma.passkey.findUnique({ where: { credentialId: response.id } });
  // Another user's credential is treated exactly like an unknown one.
  if (!passkey || passkey.userId !== userId) return { ok: false };

  let info;
  try {
    const result = await verifyAuthenticationResponse({
      response: response as AuthenticationResponseJSON,
      expectedChallenge: challenge,
      expectedOrigin: env.webauthn.origin,
      expectedRPID: env.webauthn.rpID,
      credential: {
        id: passkey.credentialId,
        publicKey: new Uint8Array(passkey.publicKey),
        counter: Number(passkey.counter),
        transports: passkey.transports,
      },
      requireUserVerification: true,
    });
    if (!result.verified) return { ok: false };
    info = result.authenticationInfo;
  } catch {
    // Includes a counter that went backwards: a sign the credential was cloned.
    return { ok: false };
  }

  // Only moves the counter if nobody else did in the meantime.
  const updated = await prisma.passkey.updateMany({
    where: { id: passkey.id, counter: passkey.counter },
    data: {
      counter: BigInt(info.newCounter),
      backedUp: info.credentialBackedUp,
      lastUsedAt: new Date(),
    },
  });
  return updated.count === 1 ? { ok: true, passkeyId: passkey.id } : { ok: false };
}
