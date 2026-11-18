import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // The integration suite has its own config and needs a database.
    exclude: ['**/node_modules/**', 'src/**/*.integration.test.ts'],
    // The unit suite needs no database. Integration tests that do run against
    // PostgreSQL (NFR-1), never SQLite.
    env: {
      NODE_ENV: 'test',
      JWT_SECRET: 'test-secret-value-at-least-16-chars',
      DATABASE_URL:
        process.env.DATABASE_URL ??
        'postgresql://issuetracker:issuetracker@localhost:5432/issuetracker_test?schema=public',
    },
  },
});
