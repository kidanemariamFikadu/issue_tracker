import { defineConfig } from 'vitest/config';

/**
 * GAP-7 - the integration suite. Separate from the unit config because it needs
 * a real PostgreSQL database (NFR-1) and must stay out of `npm test`, which has
 * to remain fast and database-free.
 *
 * Point DATABASE_URL at a throwaway database: every table is truncated between
 * tests. The name must end in _test or the suite refuses to start.
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.integration.test.ts'],
    setupFiles: ['src/test/setup.ts'],
    // Tests share one database, so they must not run concurrently.
    fileParallelism: false,
    sequence: { concurrent: false },
    testTimeout: 30_000,
    hookTimeout: 30_000,
    env: {
      NODE_ENV: 'test',
      JWT_SECRET: 'test-secret-value-at-least-16-chars',
      INTEGRATION_SECRET_KEY: '0'.repeat(64),
      DATABASE_URL:
        process.env.TEST_DATABASE_URL ??
        'postgresql://issuetracker:issuetracker@localhost:5432/issuetracker_test?schema=public',
    },
  },
});
