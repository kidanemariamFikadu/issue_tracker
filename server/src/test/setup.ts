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
 * The connection pool is cleaned up when the worker exits, which is soon enough
 * for a test run. (Vitest's default pool gives each test file its own process.
 * For a "Worker exited unexpectedly" on Windows, see `api()` in factories.ts.)
 */
