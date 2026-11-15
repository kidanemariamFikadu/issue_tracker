import { prisma } from '../prisma.js';
import { clearLershaAgents } from './lersha.js';

// FR-9.2 - clears the local agent list, keeping agents referenced by an issue.
clearLershaAgents()
  .then((result) => {
    console.log(
      `Lersha agents cleared: ${result.deleted} deleted, ${result.kept} kept (referenced by issues).`,
    );
  })
  .catch((error: unknown) => {
    console.error('Clearing Lersha agents failed:', error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
