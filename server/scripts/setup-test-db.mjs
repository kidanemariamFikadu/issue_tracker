#!/usr/bin/env node
/**
 * GAP-7 - creates the throwaway database the integration suite runs against and
 * brings its schema up to date.
 *
 * Safe to re-run: it creates the database only if it is missing, then applies
 * any outstanding migrations. The suite truncates every table between tests, so
 * this must never point at a database anyone cares about — the name has to end
 * in `_test`, which both this script and the suite itself enforce.
 */
import { execFileSync } from 'node:child_process';
import { URL } from 'node:url';

const DEFAULT = 'postgresql://issuetracker:issuetracker@localhost:5432/issuetracker_test?schema=public';
const url = new URL(process.env.TEST_DATABASE_URL ?? DEFAULT);
const database = url.pathname.replace(/^\//, '');

if (!database.endsWith('_test')) {
  console.error(
    `Refusing to set up "${database}": the integration database name must end in _test.`,
  );
  process.exit(1);
}

// Connect to the maintenance database to issue CREATE DATABASE.
const adminUrl = new URL(url.toString());
adminUrl.pathname = '/postgres';
adminUrl.search = '';

const psql = (target, sql) =>
  execFileSync('docker', ['exec', '-i', 'issue-tracker-db', 'psql', target.toString(), '-tAc', sql], {
    encoding: 'utf8',
  }).trim();

try {
  const exists = psql(adminUrl, `SELECT 1 FROM pg_database WHERE datname = '${database}'`);
  if (exists === '1') {
    console.log(`Test database "${database}" already exists.`);
  } else {
    psql(adminUrl, `CREATE DATABASE "${database}"`);
    console.log(`Created test database "${database}".`);
  }
} catch (error) {
  console.error(
    'Could not reach PostgreSQL. Is it running? Try: npm run db:up\n',
    error instanceof Error ? error.message : error,
  );
  process.exit(1);
}

console.log('Applying migrations…');
execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: { ...process.env, DATABASE_URL: url.toString() },
});

console.log('\nReady. Run the suite with:  npm run test:integration');
