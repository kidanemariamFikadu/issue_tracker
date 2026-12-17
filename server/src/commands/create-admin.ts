import { env } from '../env.js';
import { prisma } from '../prisma.js';
import { buildSetupLink, parseArgs, validateInput } from '../domain/admin-bootstrap.js';
import { bootstrapAdmin } from '../modules/admin/bootstrap.js';
import { INVITE_TTL_HOURS } from '../modules/admin/invites.js';

/**
 * Deployment command: create the first administrator.
 *
 *   node dist/src/commands/create-admin.js --email you@example.org --name "Your Name"
 *   node dist/src/commands/create-admin.js --reissue --email you@example.org
 *   node dist/src/commands/create-admin.js --from-env     (uses ADMIN_EMAIL and ADMIN_NAME; used by the migrate service)
 *
 * It never takes or prints a password. The only secret it prints is the one-time
 * setup link, which anyone with access to this output can use until it is used or
 * expires. Exit codes: 0 done (or nothing to do with --from-env), 1 refused, 2 bad input.
 */
async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  if (!args.ok) {
    console.error(args.message);
    return 2;
  }

  let { name, email } = args;
  if (args.fromEnv) {
    name = process.env.ADMIN_NAME;
    email = process.env.ADMIN_EMAIL;
    if (!name?.trim() && !email?.trim()) {
      console.log('create-admin: ADMIN_EMAIL and ADMIN_NAME are not set; skipping first-admin step.');
      return 0;
    }
  }
  if (args.reissue && !email) {
    console.error('Give --email for the administrator to reissue a link for.');
    return 2;
  }
  const checked = validateInput({ name: args.reissue ? (name ?? 'unused') : name, email });
  if (checked.problems.length > 0) {
    for (const p of checked.problems) console.error(p);
    return 2;
  }

  const result = await bootstrapAdmin({ name: checked.name, email: checked.email, reissue: args.reissue });
  if (result.status === 'refused') {
    if (args.fromEnv) {
      console.log(`create-admin: ${result.message} Nothing to do.`);
      return 0;
    }
    console.error(result.message);
    return 1;
  }

  const link = buildSetupLink(process.env.PUBLIC_URL || env.WEB_ORIGIN, result.token);
  console.log(`${result.status === 'created' ? 'Administrator created' : 'New setup link issued'} for ${result.email}.`);
  console.log('');
  console.log('  One-time setup link (single use, valid for ' + INVITE_TTL_HOURS + ' hours):');
  console.log('');
  console.log(`  ${link}`);
  console.log('');
  console.log('Open it to choose a password, then enrol an authenticator app or a passkey.');
  console.log('Anyone who can read this output can use the link until it is used or expires.');
  return 0;
}

main()
  .then(async (code) => {
    await prisma.$disconnect();
    process.exit(code);
  })
  .catch(async (error) => {
    console.error('create-admin failed:', error instanceof Error ? error.message : error);
    await prisma.$disconnect();
    process.exit(1);
  });
