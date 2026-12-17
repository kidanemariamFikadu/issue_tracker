import { databaseUrlWarnings } from './database-url.js';

const PLACEHOLDER = /change[-_ ]?me|example|placeholder|password|secret123|^(.)\1*$/i;

/**
 * Secrets that are fine on a laptop and a breach in production.
 *
 * `.env.example` ships a placeholder JWT secret and an all-zero
 * INTEGRATION_SECRET_KEY so a fresh clone runs. A deployment that forgot to
 * replace them would sign sessions with a public string and encrypt every
 * registered app's secret with a key anyone can read. In production the server
 * refuses to start instead.
 */
export function productionSecretProblems(values: {
  JWT_SECRET: string;
  INTEGRATION_SECRET_KEY: string;
  SMTP_HOST?: string | undefined;
  SMTP_USER?: string | undefined;
  SMTP_PASSWORD?: string | undefined;
}): string[] {
  const problems: string[] = [];

  const key = values.INTEGRATION_SECRET_KEY;
  if (/^(.)\1*$/.test(key)) {
    problems.push(
      'INTEGRATION_SECRET_KEY is a repeated character (the development default). Generate one with: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"',
    );
  }

  const jwt = values.JWT_SECRET;
  if (jwt.length < 32) {
    problems.push('JWT_SECRET must be at least 32 characters in production.');
  }
  if (PLACEHOLDER.test(jwt)) {
    problems.push('JWT_SECRET is still a placeholder. Set a long random value.');
  }
  if (jwt === key) {
    problems.push('JWT_SECRET and INTEGRATION_SECRET_KEY must be different values.');
  }
  // NFR-10 - mail credentials are held to the same rules, when mail is configured.
  // The messages never quote the value.
  if (values.SMTP_HOST) {
    if (values.SMTP_USER && !values.SMTP_PASSWORD) {
      problems.push('SMTP_PASSWORD is missing although SMTP_USER is set.');
    }
    if (values.SMTP_PASSWORD && PLACEHOLDER.test(values.SMTP_PASSWORD)) {
      problems.push('SMTP_PASSWORD is still a placeholder. Set the real mail server password.');
    }
  }
  return problems;
}

/**
 * FR-10.1 - passkeys (WebAuthn). The relying party is the site the passkey is
 * bound to: its id (a host name) and the exact origin the browser reports. Both
 * default to WEB_ORIGIN, which is where the sign-in screen is served.
 */
export type WebauthnConfig = { rpID: string; origin: string; rpName: string };

/** Strips a trailing slash, so `https://x.org/` and `https://x.org` are the same origin. */
const trimOrigin = (value: string) => value.trim().replace(/\/+$/, '');

export function resolveWebauthnConfig(values: {
  WEB_ORIGIN: string;
  WEBAUTHN_ORIGIN?: string | undefined;
  WEBAUTHN_RP_ID?: string | undefined;
  WEBAUTHN_RP_NAME?: string | undefined;
}): WebauthnConfig {
  const origin = trimOrigin(values.WEBAUTHN_ORIGIN ?? values.WEB_ORIGIN);
  let host = '';
  try {
    host = new URL(origin).hostname;
  } catch {
    host = '';
  }
  return {
    origin,
    rpID: (values.WEBAUTHN_RP_ID ?? host).trim().toLowerCase(),
    rpName: values.WEBAUTHN_RP_NAME?.trim() || 'Issue Tracker',
  };
}

/**
 * What is wrong with a WebAuthn configuration. In production the origin must be
 * HTTPS (browsers only allow WebAuthn on a secure origin, and a passkey bound to
 * plain HTTP could be phished by anyone on the path) and the rpID must be the
 * origin's host name or a parent domain of it, which is the WebAuthn rule; a
 * mismatch would make every passkey fail. `localhost` is accepted only outside
 * production, where browsers treat http://localhost as secure.
 */
export function webauthnConfigProblems(config: WebauthnConfig, isProduction: boolean): string[] {
  const problems: string[] = [];
  let url: URL | null = null;
  try {
    url = new URL(config.origin);
  } catch {
    problems.push('WEBAUTHN_ORIGIN (or WEB_ORIGIN) is not a valid URL.');
    return problems;
  }
  if (url.origin !== config.origin) {
    problems.push('WEBAUTHN_ORIGIN must be an origin only (scheme, host and port), without a path.');
  }
  const host = url.hostname.toLowerCase();
  const rpID = config.rpID;
  const matches = rpID !== '' && (host === rpID || host.endsWith(`.${rpID}`));
  if (!matches) {
    problems.push(`WEBAUTHN_RP_ID must be the host name of WEBAUTHN_ORIGIN (${host}) or a parent domain of it.`);
  }
  if (isProduction) {
    if (url.protocol !== 'https:') {
      problems.push('WEBAUTHN_ORIGIN (or WEB_ORIGIN) must use https in production.');
    }
    if (host === 'localhost' || rpID === 'localhost') {
      problems.push('WEBAUTHN_RP_ID cannot be localhost in production. Use the real domain.');
    }
  }
  return problems;
}

/**
 * Production settings that are allowed but worth a line in the log. These never
 * stop the server: the operator may have a private network or a tunnel that the
 * check cannot see. Messages name the host and port, never the password.
 */
export function productionConfigWarnings(values: { DATABASE_URL?: string | undefined }): string[] {
  return databaseUrlWarnings(values.DATABASE_URL);
}
