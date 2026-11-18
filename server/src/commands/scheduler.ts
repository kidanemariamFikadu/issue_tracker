import cron from 'node-cron';
import { env } from '../env.js';
import { prisma } from '../prisma.js';
import { autoCloseResolvedIssues, purgeExpiredAttachments, pruneExpiredSessions } from './jobs.js';
import { deliverDueWebhooks } from '../domain/webhooks.js';
import { holidayWarnings, resetHolidayCache } from '../domain/holidays.js';

/**
 * The scheduled work the PRD calls for. Run as its own process
 * (`npm --workspace server run schedule`) so a web restart never skips a night.
 */

async function run(name: string, task: () => Promise<unknown>) {
  const started = Date.now();
  try {
    const result = await task();
    console.log(`[${new Date().toISOString()}] ${name}: ${JSON.stringify(result)} (${Date.now() - started}ms)`);
  } catch (error) {
    console.error(`[${new Date().toISOString()}] ${name} failed:`, error);
  }
}

/**
 * The nightly Lersha agent import (FR-9.1) was removed in PRD v1.3: the
 * embedded module identifies the person reporting each issue directly, so the
 * tracker no longer copies Lersha's roster. Existing agent tags stay read-only.
 *
 * Its slot is taken by webhook delivery (FR-12.10), below.
 */

// FR-12.10 / NFR-8 - send and retry outbound webhooks, every minute.
cron.schedule('* * * * *', () => void run('webhooks', () => deliverDueWebhooks()));

// FR-2.5 - close Resolved issues 14 days after resolution. Hourly, so the
// 14-day window ends close to when it actually expires.
cron.schedule('5 * * * *', () => void run('auto-close', () => autoCloseResolvedIssues()));

// NFR-7 - delete attachments on issues closed more than 2 years ago, 02:30.
cron.schedule('30 2 * * *', () => void run('attachment-retention', () => purgeExpiredAttachments()));

// Housekeeping, 03:30.
cron.schedule('30 3 * * *', () => void run('prune-sessions', () => pruneExpiredSessions()));

/**
 * FR-7.3 - the movable public holidays are maintained by hand, so the scheduler
 * checks daily at 04:00 and warns while the coming year is missing or still
 * unverified. Without this the triage SLA would quietly drift.
 */
function checkHolidayConfig() {
  resetHolidayCache();
  const warnings = holidayWarnings();
  for (const warning of warnings) {
    console.warn(`[${new Date().toISOString()}] holiday-config: ${warning}`);
  }
  if (warnings.length === 0) {
    console.log(`[${new Date().toISOString()}] holiday-config: this year and next are configured.`);
  }
}

cron.schedule('0 4 * * *', checkHolidayConfig);
checkHolidayConfig();

console.log(
  'Scheduler started. Jobs: webhooks, auto-close, attachment-retention, prune-sessions, holiday-config.',
);

const shutdown = async () => {
  await prisma.$disconnect();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
