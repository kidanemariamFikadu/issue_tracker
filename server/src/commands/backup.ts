import { prisma } from '../prisma.js';
import { runBackup } from './backup-jobs.js';

/**
 * Take one backup now (the same job the scheduler runs every night, NFR-6):
 *   docker compose ... run --rm migrate node dist/src/commands/backup.js
 *   npm --workspace server run backup
 * Writes to BACKUP_DIR and records the run. Exit 0 on success, 1 on failure.
 */
const result = await runBackup();
await prisma.$disconnect();
process.exit(result.ok ? 0 : 1);
