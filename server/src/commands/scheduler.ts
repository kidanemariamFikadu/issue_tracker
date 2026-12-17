import cron from 'node-cron';
import { env } from '../env.js';
import { prisma } from '../prisma.js';
import { autoCloseResolvedIssues, purgeExpiredAttachments, pruneExpiredSessions } from './jobs.js';
import { deliverIncidentEmails, incidentDeadlines, incidentRetention } from './incident-jobs.js';
import { createMailer } from '../lib/mailer.js';
import { deliverDueWebhooks } from '../domain/webhooks.js';
import { holidayWarnings, resetHolidayCache } from '../domain/holidays.js';
import { checkBackupFreshness, restoreTestIfDue, runBackup } from './backup-jobs.js';
import { ensureDatabase } from '../lib/ensure-database.js';

/**
 * The scheduled work the PRD calls for. Run as its own process
 * (`npm --workspace server run schedule`) so a web restart never skips a night.
 */

// Say clearly (and exit nonzero, so the container restarts) when the database cannot be reached,
// instead of letting every job fail with a driver error on its first tick.
const databaseReady = await ensureDatabase({
  who: 'scheduler',
  production: env.isProduction,
  policy: { totalMs: 30_000, intervalMs: 2_000 },
});
if (!databaseReady) process.exit(1);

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

// FR-13.19 - send and retry incident email, every minute.
const mailer = createMailer();
if (!mailer) {
  console.warn(
    `[${new Date().toISOString()}] incident-email: mail is not configured (SMTP_HOST and SMTP_FROM); nothing will be sent.`,
  );
}
cron.schedule('* * * * *', () => void run('incident-email', () => deliverIncidentEmails(mailer)));

// FR-13.20 external reporting reminders and FR-13.13 overdue actions, every 15 minutes.
cron.schedule('*/15 * * * *', () => void run('incident-deadlines', () => incidentDeadlines()));

// FR-13.16 / FR-13.17 - incident retention, 02:45.
cron.schedule('45 2 * * *', () => void run('incident-retention', () => incidentRetention()));

// FR-2.5 - close Resolved issues 14 days after resolution. Hourly, so the
// 14-day window ends close to when it actually expires.
cron.schedule('5 * * * *', () => void run('auto-close', () => autoCloseResolvedIssues()));

// NFR-7 - delete attachments on issues closed more than 2 years ago, 02:30.
cron.schedule('30 2 * * *', () => void run('attachment-retention', () => purgeExpiredAttachments()));

// Housekeeping, 03:30.
cron.schedule('30 3 * * *', () => void run('prune-sessions', () => pruneExpiredSessions()));

/**
 * NFR-6 - the daily backup (database dump + attachments), 01:30 in TZ. A failure is logged, recorded
 * in backup_runs and sent to the administrators; the freshness check at 09:00 catches a night that
 * never ran at all (no good backup for 36 hours). The restore test is checked daily at 05:00 and
 * runs every 90 days (a week after a failed one).
 */
cron.schedule('30 1 * * *', () => void run('backup', () => runBackup()));
cron.schedule('0 9 * * *', () => void run('backup-freshness', () => checkBackupFreshness()));
cron.schedule('0 5 * * *', () => void run('restore-test', () => restoreTestIfDue()));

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
  'Scheduler started. Jobs: webhooks, incident-email, incident-deadlines, incident-retention, ' +
    'auto-close, attachment-retention, prune-sessions, backup, backup-freshness, restore-test, holiday-config.',
);

const shutdown = async () => {
  await prisma.$disconnect();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
