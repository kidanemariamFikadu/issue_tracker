import { prisma } from '../prisma.js';
import { syncLershaAgents } from './lersha.js';

// FR-9.1 - console command; also run nightly by the scheduler.
syncLershaAgents()
  .then((result) => {
    console.log(
      `Lersha sync complete: ${result.fetched} fetched, ${result.created} created, ` +
        `${result.updated} updated, ${result.deactivated} marked inactive.`,
    );
  })
  .catch((error: unknown) => {
    console.error('Lersha sync failed:', error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
