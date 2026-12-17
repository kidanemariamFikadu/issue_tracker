import { ensureDatabase } from '../lib/ensure-database.js';

/**
 * Deployment command: wait for the database (about 60 s), then exit 0; or print a
 * clear, secret-free message and exit 1. Run by the migrate service before
 * `prisma migrate deploy`, so a database that is down or unreachable gives a short
 * message instead of a Prisma stack trace.
 *
 *   node dist/src/commands/wait-for-db.js          (reads DATABASE_URL)
 *
 * WAIT_FOR_DB_SECONDS changes the limit (default 60).
 */
async function main(): Promise<number> {
  if (!process.env.DATABASE_URL) {
    console.error('[migrate] DATABASE_URL is not set. Set DATABASE_URL (external database) or POSTGRES_PASSWORD (bundled database) in .env.production.');
    return 1;
  }
  const seconds = Number(process.env.WAIT_FOR_DB_SECONDS ?? 60);
  const ok = await ensureDatabase({
    who: 'migrate',
    production: process.env.NODE_ENV === 'production',
    policy: { totalMs: (Number.isFinite(seconds) && seconds > 0 ? seconds : 60) * 1000, intervalMs: 2000 },
  });
  if (ok) console.log('[migrate] Database is reachable.');
  return ok ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  () => {
    console.error('[migrate] Unexpected error while checking the database.');
    process.exit(1);
  },
);
