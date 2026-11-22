import fs from 'node:fs/promises';
import { createApp } from './app.js';
import { env } from './env.js';
import { prisma } from './prisma.js';
import { refreshLanguageOverlay } from './modules/admin/language-store.js';

async function main() {
  // NFR-3 - the private disk must exist before the first upload.
  await fs.mkdir(env.storageRoot, { recursive: true });

  await refreshLanguageOverlay(); // FR-12.12 - admin translation edits
  const app = createApp();
  const server = app.listen(env.PORT, () => {
    console.log(`Issue Tracker API listening on http://localhost:${env.PORT}`);
    console.log(`  environment: ${env.NODE_ENV}`);
    console.log(`  attachments: ${env.storageRoot}`);
  });

  const shutdown = async (signal: string) => {
    console.log(`\n${signal} received, shutting down.`);
    server.close();
    await prisma.$disconnect();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch(async (error) => {
  console.error('Failed to start:', error);
  await prisma.$disconnect();
  process.exit(1);
});
