import { PrismaClient } from '@prisma/client';
import { productionConfigWarnings } from './secrets-check.js';
import { DEFAULT_POLICY, failureReport, waitFor, type RetryPolicy } from './database-wait.js';

/**
 * One silent connection attempt on a client of its own. The shared client logs every
 * failed query as a block of text, which would fill the log during the wait.
 */
async function probe(): Promise<void> {
  const client = new PrismaClient({ log: [] });
  try {
    await client.$queryRaw`SELECT 1`;
  } finally {
    await client.$disconnect().catch(() => undefined);
  }
}

/**
 * Start-up check shared by the migrate step, the API and the scheduler: print the
 * connection warnings once, wait (bounded) for the database to answer and, if it
 * does not, say so in plain words and return false. Nothing printed contains the
 * password or the driver's own error text.
 */
export async function ensureDatabase(
  options: { policy?: RetryPolicy; who: string; production: boolean; rawUrl?: string | undefined },
): Promise<boolean> {
  const rawUrl = options.rawUrl ?? process.env.DATABASE_URL;
  if (options.production) {
    for (const w of productionConfigWarnings({ DATABASE_URL: rawUrl })) console.warn(`[${options.who}] WARNING ${w}`);
  }
  const result = await waitFor(probe, options.policy ?? DEFAULT_POLICY);
  if (result.ok) return true;
  for (const line of failureReport(result, rawUrl)) console.error(`[${options.who}] ${line}`);
  return false;
}
