import readline from 'node:readline/promises';
import { env } from '../env.js';
import { twoFactorRequired } from '../domain/permissions.js';
import { prisma } from '../prisma.js';
import { describeTarget, parseDatabaseUrl, scrubPassword } from '../lib/database-url.js';
import { buildSetupLink, normaliseEmail } from '../domain/admin-bootstrap.js';
import {
  confirmationMatches,
  confirmationMode,
  describeRecovery,
  parseRecoveryArgs,
} from '../domain/account-recovery.js';
import { previewRecovery, recoverAccount } from '../modules/admin/account-recovery.js';
import { INVITE_TTL_HOURS } from '../modules/admin/invites.js';

/**
 * EMERGENCY operator command: recover an account whose owner lost every second
 * factor AND their recovery codes (see domain/account-recovery.ts for what it does
 * and why). There is no HTTP route for this on purpose.
 *
 *   npm --workspace server run recover-account -- --email person@example.org
 *   node dist/src/commands/recover-account.js --email person@example.org [--yes]
 *
 * Without --yes it asks the operator to type the email address back, which needs a
 * terminal; with no terminal and no --yes it refuses. It never takes or prints a
 * password, and prints the database as host:port/name only. The only secret it
 * prints is the one-time reset link. Exit codes: 0 done, 1 refused, 2 bad input.
 */

const USAGE = [
  'Usage: recover-account --email <address> [--yes]',
  '',
  'Removes every second factor (authenticator app, passkeys, recovery codes) of the account,',
  'signs it out everywhere (sessions and API tokens), retires its password, and prints a',
  `one-time reset link valid for ${INVITE_TTL_HOURS} hours. The other administrators are told in the app.`,
].join('\n');

async function ask(question: string): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await rl.question(question);
  } finally {
    rl.close();
  }
}

async function main(): Promise<number> {
  const args = parseRecoveryArgs(process.argv.slice(2));
  if (!args.ok) {
    console.error(args.message);
    console.error(USAGE);
    return 2;
  }
  if (args.help) {
    console.log(USAGE);
    return 0;
  }
  if (!args.email) {
    console.error('Give --email for the account to recover.');
    console.error(USAGE);
    return 2;
  }
  const email = normaliseEmail(args.email);

  const db = parseDatabaseUrl(process.env.DATABASE_URL);
  console.log(`Database: ${db.ok ? describeTarget(db.target) : '(DATABASE_URL could not be read)'}`);

  const preview = await previewRecovery(email);
  if (preview.status === 'refused') {
    console.error(preview.message);
    return 1;
  }

  console.log('');
  console.log('EMERGENCY ACCOUNT RECOVERY');
  console.log(`  Account: ${preview.name} <${preview.email}> (role: ${preview.role})`);
  console.log('  This removes the authenticator app, every passkey and the recovery codes, signs the');
  console.log('  account out everywhere, revokes its API tokens and retires its password.');
  console.log('  Only do this after confirming, in person or by a trusted channel, who is asking.');
  console.log('');

  const mode = confirmationMode({ yes: args.yes, interactive: Boolean(process.stdin.isTTY && process.stdout.isTTY) });
  if (mode === 'refuse') {
    console.error('No terminal to confirm on. Run it in a terminal, or add --yes once you are sure. Nothing was changed.');
    return 1;
  }
  if (mode === 'ask') {
    const typed = await ask(`Type the account's email address to confirm: `);
    if (!confirmationMatches(typed, preview.email)) {
      console.error('That does not match. Nothing was changed.');
      return 1;
    }
  }

  const result = await recoverAccount(email);
  if (result.status === 'refused') {
    console.error(result.message);
    return 1;
  }

  const link = buildSetupLink(process.env.PUBLIC_URL || env.WEB_ORIGIN, result.token);
  console.log(`Account recovered: ${result.email}.`);
  for (const line of describeRecovery(result.counts)) console.log(`  ${line}`);
  console.log(
    result.adminsNotified > 0
      ? `  ${result.adminsNotified} other active administrator(s) were told in the app.`
      : '  There is no other active administrator to tell.',
  );
  console.log('  The recovery was written to the account_recovery_log table.');
  console.log('');
  console.log(`  One-time reset link (single use, valid for ${INVITE_TTL_HOURS} hours):`);
  console.log('');
  console.log(`  ${link}`);
  console.log('');
  console.log('Give it to the person by a trusted channel. They choose a new password with it (the link does');
  console.log('not sign them in), then sign in with that password.');
  if (twoFactorRequired(result.role)) {
    console.log('As an administrator or developer they must then enrol an authenticator app or a passkey');
    console.log('before they can do anything else.');
  }
  console.log('Anyone who can read this output can use the link until it is used or expires.');
  return 0;
}

main()
  .then(async (code) => {
    await prisma.$disconnect();
    process.exit(code);
  })
  .catch(async (error) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error('recover-account failed:', scrubPassword(message, process.env.DATABASE_URL));
    await prisma.$disconnect();
    process.exit(1);
  });
