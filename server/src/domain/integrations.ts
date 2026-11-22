import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../env.js';
import { badRequest, forbidden, unauthorized, unprocessable } from '../lib/errors.js';

/**
 * FR-12.1 / FR-12.2 - keys for the embedded reporting module, and verification
 * of the identity tokens a Lersha app's backend signs for its users.
 *
 * The app secret is encrypted at rest rather than hashed, because the tracker
 * has to use it to check a signature (PRD Chapter 4). That makes
 * INTEGRATION_SECRET_KEY as sensitive as the database itself.
 */

export const PUBLIC_KEY_PREFIX = 'pk_';
export const SECRET_KEY_PREFIX = 'sk_';

/** FR-12.1 - a rotated secret keeps working for 24 hours. */
export const SECRET_OVERLAP_HOURS = 24;

/** FR-12.2 - an identity token may not outlive its issue time by more than an hour. */
export const MAX_TOKEN_LIFETIME_SECONDS = 60 * 60;

export function generatePublicKey(): string {
  return `${PUBLIC_KEY_PREFIX}${crypto.randomBytes(18).toString('hex')}`;
}

export function generateSecretKey(): string {
  return `${SECRET_KEY_PREFIX}${crypto.randomBytes(32).toString('hex')}`;
}

/* ---------------------------------------------------------------------------
 * Encryption at rest (AES-256-GCM)
 * ------------------------------------------------------------------------- */

function encryptionKey(): Buffer {
  const raw = env.INTEGRATION_SECRET_KEY;
  const key = Buffer.from(raw, 'hex');
  if (key.length !== 32) {
    throw new Error('INTEGRATION_SECRET_KEY must be 32 bytes of hex (64 characters).');
  }
  return key;
}

export function encryptSecret(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  // iv.tag.ciphertext, each base64url, so the whole thing is one safe column value.
  return [iv, tag, encrypted].map((b) => b.toString('base64url')).join('.');
}

export function decryptSecret(stored: string): string {
  const [ivPart, tagPart, dataPart] = stored.split('.');
  if (!ivPart || !tagPart || !dataPart) {
    throw new Error('Stored integration secret is malformed.');
  }
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    encryptionKey(),
    Buffer.from(ivPart, 'base64url'),
  );
  decipher.setAuthTag(Buffer.from(tagPart, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(dataPart, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}

/* ---------------------------------------------------------------------------
 * FR-12.2 - identity tokens
 * ------------------------------------------------------------------------- */

export type IdentityClaims = {
  /** The user's unique id within the Lersha app. */
  sub: string;
  name: string;
  email?: string;
  phone?: string;
  /** The app's public key. */
  aud: string;
  iat: number;
  exp: number;
};

export type VerifiedIdentity = {
  externalUserId: string;
  name: string;
  email: string | null;
  phone: string | null;
  /** True when the token was accepted on the rotated-out secret. */
  usedPreviousSecret: boolean;
};

type IntegrationSecrets = {
  publicKey: string;
  secretEncrypted: string;
  previousSecretEncrypted: string | null;
  previousSecretExpiresAt: Date | null;
};

/**
 * Verifies the signature, the audience and the expiry, and returns the claims.
 * During a rotation the previous secret is tried too, until it expires.
 */
export function verifyIdentityToken(
  token: string,
  integration: IntegrationSecrets,
  now = new Date(),
): VerifiedIdentity {
  const candidates: { secret: string; previous: boolean }[] = [
    { secret: decryptSecret(integration.secretEncrypted), previous: false },
  ];

  if (
    integration.previousSecretEncrypted &&
    integration.previousSecretExpiresAt &&
    integration.previousSecretExpiresAt > now
  ) {
    candidates.push({
      secret: decryptSecret(integration.previousSecretEncrypted),
      previous: true,
    });
  }

  let claims: IdentityClaims | null = null;
  let usedPrevious = false;

  for (const candidate of candidates) {
    try {
      claims = jwt.verify(token, candidate.secret, {
        algorithms: ['HS256'],
        audience: integration.publicKey,
        clockTolerance: 30,
      }) as IdentityClaims;
      usedPrevious = candidate.previous;
      break;
    } catch {
      // Try the next candidate; a failure on all of them is reported below.
    }
  }

  if (!claims) {
    throw unauthorized('That identity token is not valid for this app.');
  }

  // FR-12.2 - an hour is the longest a token may be valid for.
  if (typeof claims.iat !== 'number' || typeof claims.exp !== 'number') {
    throw unauthorized('That identity token is missing its issue or expiry time.');
  }
  if (claims.exp - claims.iat > MAX_TOKEN_LIFETIME_SECONDS + 30) {
    throw unauthorized('That identity token is valid for longer than an hour.');
  }

  // Claims come from the app's backend, but a signed token can still carry
  // the wrong types or absurd sizes; reject those cleanly rather than throwing.
  const text = (value: unknown, label: string, max: number, required: boolean): string | null => {
    if (value === undefined || value === null) return null;
    if (typeof value !== 'string') throw unauthorized(`That identity token has an invalid ${label}.`);
    const trimmed = value.trim();
    if (trimmed.length > max) throw unauthorized(`That identity token has a ${label} that is too long.`);
    return required || trimmed ? trimmed : null;
  };

  if (claims.iat > now.getTime() / 1000 + 60) {
    throw unauthorized('That identity token was issued in the future.');
  }

  const externalUserId = text(claims.sub, 'user id', 200, true) ?? '';
  const name = text(claims.name, 'name', 120, true) ?? '';
  const email = text(claims.email, 'email address', 254, false);
  const phone = text(claims.phone, 'phone number', 40, false);

  if (!externalUserId) throw unauthorized('That identity token carries no user id.');
  if (!name) throw unauthorized('That identity token carries no name.');
  // FR-12.2 - email and phone are each optional, but at least one is required.
  if (!email && !phone) {
    throw unauthorized('That identity token carries neither an email address nor a phone number.');
  }

  return { externalUserId, name, email, phone, usedPreviousSecret: usedPrevious };
}

/**
 * Signs a token the way a Lersha app's backend would. Used by the tests and by
 * the admin screen's "try it" helper — never in the request path.
 */
export function signIdentityToken(
  secret: string,
  publicKey: string,
  claims: { sub: string; name: string; email?: string; phone?: string },
  lifetimeSeconds = 900,
): string {
  return jwt.sign(
    { name: claims.name, ...(claims.email ? { email: claims.email } : {}), ...(claims.phone ? { phone: claims.phone } : {}) },
    secret,
    {
      algorithm: 'HS256',
      subject: claims.sub,
      audience: publicKey,
      expiresIn: lifetimeSeconds,
    },
  );
}

/* ---------------------------------------------------------------------------
 * FR-12.4 - allowed origins
 * ------------------------------------------------------------------------- */

/** Normalises to scheme://host[:port], so a path or trailing slash cannot slip in. */
export function normaliseOrigin(value: string): string {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw unprocessable(`"${value}" is not a valid origin. Use the form https://app.example.com`);
  }
  // Only web origins: a `javascript://localhost/...` URL parses, has the
  // hostname "localhost" and an origin of the string "null".
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw unprocessable(`"${value}" must be an http or https address.`);
  }
  if (url.protocol !== 'https:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') {
    throw unprocessable(`"${value}" must use https, except for localhost during development.`);
  }
  if (!url.origin || url.origin === 'null') {
    throw unprocessable(`"${value}" is not a valid origin. Use the form https://app.example.com`);
  }
  return url.origin;
}

/** FR-12.4 - the module refuses to load inside a site not on the list. */
export function originAllowed(origin: string | undefined, allowed: string[]): boolean {
  if (!origin) return false;
  try {
    return allowed.includes(new URL(origin).origin);
  } catch {
    return false;
  }
}

export function assertOriginAllowed(origin: string | undefined, allowed: string[]): void {
  if (allowed.length === 0) {
    throw badRequest('This app has no allowed origins configured yet.');
  }
  if (!originAllowed(origin, allowed)) {
    throw forbidden('This site is not allowed to embed the reporting module for that app.');
  }
}
