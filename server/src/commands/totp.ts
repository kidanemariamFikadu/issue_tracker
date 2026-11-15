import { authenticator } from 'otplib';
import { prisma } from '../prisma.js';

/**
 * Prints the current two-factor code for each seeded account that has one, so
 * the demo instance can be signed into without an authenticator app.
 *
 * Development only. It reads the secret straight out of the database, which is
 * exactly what you do not want in production — there, the secret belongs only
 * on the user's phone.
 */
async function main() {
  const users = await prisma.user.findMany({
    where: { twoFactorConfirmedAt: { not: null }, deletedAt: null },
    select: { name: true, email: true, role: true, twoFactorSecret: true },
    orderBy: { role: 'asc' },
  });

  if (users.length === 0) {
    console.log('No account has two-factor authentication enrolled yet.');
    return;
  }

  const secondsLeft = 30 - Math.floor((Date.now() / 1000) % 30);

  console.log('');
  console.log('  Two-factor codes (valid for the next ' + secondsLeft + 's)');
  console.log('  ' + '-'.repeat(52));
  for (const user of users) {
    if (!user.twoFactorSecret) continue;
    const code = authenticator.generate(user.twoFactorSecret);
    console.log(`  ${code}   ${user.email.padEnd(24)} ${user.name}`);
  }
  console.log('');
  if (secondsLeft <= 5) {
    console.log('  That window is nearly over — run it again for a fresh set.');
    console.log('');
  }
}

main()
  .catch((error: unknown) => {
    console.error('Could not generate codes:', error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
