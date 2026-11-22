import { beforeAll, beforeEach } from 'vitest';
import { guardTestDatabase, resetDatabase } from './db.js';

// GAP-7 - a wrong DATABASE_URL here would wipe a real database, so check first.
beforeAll(() => {
  guardTestDatabase();
});

beforeEach(async () => {
  await resetDatabase();
});

/**
 * Deliberately no `afterAll(disconnect)`.
 *
 * Vitest reuses one worker for several test files, and the Prisma client is a
 * module singleton shared across them. Disconnecting after each file left the
 * next one holding a dead client, which killed the worker — every file passed
 * alone and the suite failed together. The connection pool is cleaned up when
 * the worker exits, which is soon enough for a test run.
 */
