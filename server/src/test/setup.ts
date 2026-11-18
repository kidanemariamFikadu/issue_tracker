import { afterAll, beforeAll, beforeEach } from 'vitest';
import { disconnect, guardTestDatabase, resetDatabase } from './db.js';

// GAP-7 - a wrong DATABASE_URL here would wipe a real database, so check first.
beforeAll(() => {
  guardTestDatabase();
});

beforeEach(async () => {
  await resetDatabase();
});

afterAll(async () => {
  await disconnect();
});
