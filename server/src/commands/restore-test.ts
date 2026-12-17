import { prisma } from '../prisma.js';
import { runRestoreTest } from './backup-jobs.js';

/**
 * The restore test (NFR-6, quarterly; the scheduler runs it every 90 days):
 *   docker compose ... run --rm migrate node dist/src/commands/restore-test.js
 *   npm --workspace server run restore-test
 * Restores the newest dump in BACKUP_DIR into a throwaway database named
 * <database>_restore_check (never the live one), checks it and drops it again.
 * The database role needs CREATEDB. Exit 0 when the restore checks out, 1 otherwise.
 */
const result = await runRestoreTest();
await prisma.$disconnect();
process.exit(result.ok ? 0 : 1);
