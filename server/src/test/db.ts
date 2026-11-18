import { prisma } from '../prisma.js';

/**
 * GAP-7 - helpers for the integration suite.
 *
 * These tests run against a real PostgreSQL database (NFR-1), because the rules
 * they cover cannot be tested any other way: reporter visibility, the
 * notification fan-out and the atomic issue counter all live in SQL.
 *
 * The database named by DATABASE_URL is TRUNCATED between tests, so point this
 * at a throwaway database and never at a development one. `guardTestDatabase`
 * refuses anything whose name does not end in `_test`.
 */

export function guardTestDatabase(): void {
  const url = process.env.DATABASE_URL ?? '';
  const name = /\/([^/?]+)(\?|$)/.exec(url)?.[1] ?? '';
  if (!name.endsWith('_test')) {
    throw new Error(
      `Refusing to run integration tests against "${name}": the database name must end in _test, ` +
        'because the suite truncates every table between tests.',
    );
  }
}

/**
 * Empties every table in one statement. RESTART IDENTITY resets the
 * autoincrement sequences too, so ids are stable from test to test, and CASCADE
 * saves having to get the order right by hand.
 */
export async function resetDatabase(): Promise<void> {
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename NOT LIKE '_prisma%'
  `;

  if (tables.length === 0) return;

  const list = tables.map((t) => `"public"."${t.tablename}"`).join(', ');
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
}

export async function disconnect(): Promise<void> {
  await prisma.$disconnect();
}
