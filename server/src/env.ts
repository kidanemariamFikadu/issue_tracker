import { z } from 'zod';
import path from 'node:path';
import fs from 'node:fs';
import dotenv from 'dotenv';
import { productionSecretProblems } from './lib/secrets-check.js';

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
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  const details = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
  throw new Error(`Invalid environment configuration:\n${details}`);
}

// Development defaults must never reach production.
if (parsed.data.NODE_ENV === 'production') {
  const problems = productionSecretProblems(parsed.data);
  if (problems.length > 0) {
    throw new Error(`Unsafe production configuration:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  }
}

export const env = {
  ...parsed.data,
  isProduction: parsed.data.NODE_ENV === 'production',
  isTest: parsed.data.NODE_ENV === 'test',
  storageRoot: path.resolve(process.cwd(), parsed.data.STORAGE_ROOT),
};

export type Env = typeof env;
