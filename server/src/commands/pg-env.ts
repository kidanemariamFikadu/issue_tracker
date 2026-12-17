import { libpqEnv, parseDatabaseUrl } from '../lib/database-url.js';

/**
 * Deployment helper for docker/backup.sh: prints the connection in DATABASE_URL as
 * libpq environment variables (KEY=VALUE per line, for `docker run --env-file`), so
 * pg_dump and psql can reach an external database without the password appearing on
 * a command line. THE OUTPUT CONTAINS THE PASSWORD: it refuses to print to a terminal.
 *
 *   node dist/src/commands/pg-env.js > "$tmpfile"
 */
const parsed = parseDatabaseUrl(process.env.DATABASE_URL);
if (!parsed.ok) {
  console.error(`pg-env: ${parsed.reason}`);
  process.exit(2);
}
if (process.stdout.isTTY) {
  console.error('pg-env: the output contains the database password; redirect it to a private file instead of a terminal.');
  process.exit(2);
}
for (const [key, value] of Object.entries(libpqEnv(parsed.target))) {
  if (/[\r\n]/.test(value)) {
    console.error(`pg-env: ${key} contains a line break.`);
    process.exit(2);
  }
  process.stdout.write(`${key}=${value}\n`);
}
