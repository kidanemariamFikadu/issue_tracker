import { z } from 'zod';
import path from 'node:path';
import fs from 'node:fs';
import dotenv from 'dotenv';
import { parseKeepDays } from './domain/backup.js';
import { productionSecretProblems, resolveWebauthnConfig, webauthnConfigProblems } from './lib/secrets-check.js';

/**
 * Configuration lives in a single `.env` at the repository root, so the API,
 * the scheduler and the Prisma CLI all read the same values. A `server/.env`
 * takes precedence if one exists, for a per-service override.
 */
for (const candidate of [
  path.resolve(process.cwd(), '.env'),
  path.resolve(process.cwd(), '..', '.env'),
  path.resolve(process.cwd(), '..', '..', '.env'),
]) {
  if (fs.existsSync(candidate)) {
    dotenv.config({ path: candidate });
  }
}

/** A variable left empty in `.env` is the same as one left out. */
const optionalText = z.preprocess((v) => (v === '' ? undefined : v), z.string().optional());

const schema = z.object({
  // Production unless said otherwise: forgetting to set it must fail safe (stricter
  // secrets, no error details), not fail open.
  NODE_ENV: z.enum(['development', 'test', 'production']).default('production'),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  WEB_ORIGIN: z.string().default('http://localhost:5173'),
  JWT_SECRET: z.string().min(16, 'JWT_SECRET must be at least 16 characters'),
  // Matches the one-day session in modules/auth (SESSION_DAYS).
  JWT_TTL: z.string().default('24h'),
  STORAGE_ROOT: z.string().default('./storage/attachments'),
  /** Built web app to serve from this process (production, single origin). Unset in development. */
  WEB_DIST: optionalText,
  /**
   * FR-12.1 - encrypts app integration secrets at rest. 32 bytes of hex.
   * Losing it means every registered app has to rotate its secret.
   */
  INTEGRATION_SECRET_KEY: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, 'INTEGRATION_SECRET_KEY must be 64 hex characters (32 bytes)')
    .default('0'.repeat(64)),
  /**
   * How many reverse proxies sit in front of the API. The rate limiters key on
   * the client address, which is only trustworthy if this matches reality: too
   * high and a caller can forge X-Forwarded-For to dodge a limit; 0 if the API
   * is reached directly.
   */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(1),
  /**
   * FR-13.19 - the mail server for SEV1 and SEV2 incident email. All optional:
   * without a host and a sender nothing is sent, and the queued messages say so.
   * Port 465 is TLS from the start; any other port must upgrade with STARTTLS.
   */
  SMTP_HOST: optionalText,
  SMTP_PORT: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.coerce.number().int().positive().max(65535).default(587),
  ),
  SMTP_USER: optionalText,
  SMTP_PASSWORD: optionalText,
  SMTP_FROM: optionalText,
  /**
   * FR-10.1 - passkeys. The relying-party id (a host name) and the exact origin of
   * the sign-in screen. Both default to WEB_ORIGIN; set them only when the web app
   * is served from somewhere else. Production refuses http and a mismatched id.
   */
  WEBAUTHN_RP_ID: optionalText,
  WEBAUTHN_ORIGIN: optionalText,
  WEBAUTHN_RP_NAME: optionalText,
  /** NFR-6 - where the scheduler writes the daily backups (domain/backup.ts), and how long it keeps them. */
  BACKUP_DIR: z.preprocess((v) => (v === '' ? undefined : v), z.string().default('./backups')),
  BACKUP_KEEP_DAYS: z
    .preprocess((v) => (v === '' ? undefined : v), z.string().optional())
    .superRefine((v, ctx) => {
      const r = parseKeepDays(v);
      if (!r.ok) ctx.addIssue({ code: 'custom', message: r.message });
    }),
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  const details = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
  throw new Error(`Invalid environment configuration:\n${details}`);
}

const webauthn = resolveWebauthnConfig(parsed.data);

// Development defaults must never reach production.
if (parsed.data.NODE_ENV === 'production') {
  const problems = [...productionSecretProblems(parsed.data), ...webauthnConfigProblems(webauthn, true)];
  if (problems.length > 0) {
    throw new Error(`Unsafe production configuration:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  }
}

export const env = {
  ...parsed.data,
  isProduction: parsed.data.NODE_ENV === 'production',
  isTest: parsed.data.NODE_ENV === 'test',
  storageRoot: path.resolve(process.cwd(), parsed.data.STORAGE_ROOT),
  backupDir: path.resolve(process.cwd(), parsed.data.BACKUP_DIR),
  backupKeepDays: (() => {
    const r = parseKeepDays(parsed.data.BACKUP_KEEP_DAYS);
    return r.ok ? r.days : 30;
  })(),
  /** FR-10.1 - the passkey relying party: rpID, origin and display name. */
  webauthn,
};

export type Env = typeof env;
