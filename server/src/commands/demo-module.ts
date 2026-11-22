/**
 * Opens the embedded reporting module the way a Lersha app would, for looking
 * at it by hand.
 *
 * The module is not a page you can just visit: it waits for an identity token
 * that an app's backend signs (FR-12.2), and without one it shows "could not
 * start" after ten seconds. This mints a token for a seeded external reporter,
 * writes a small host page that frames the module and hands the token over,
 * and prints the URL.
 *
 *   npm --workspace server run demo:module
 *   npm --workspace server run demo:module -- --lang am
 *
 * Development only. In production the app's own backend signs these.
 */
import fs from 'node:fs';
import path from 'node:path';
import { prisma } from '../prisma.js';
import { decryptSecret, signIdentityToken } from '../domain/integrations.js';

const PORT = 5173;
const HOST_FILE = 'tmp-module-demo.html';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}

async function main() {
  const language = arg('lang') ?? '';

  /**
   * Prefer an app that already has someone to sign in as. Several apps can be
   * registered — one of them may have been set up by hand and never used — and
   * a demo of an empty one is no demo at all.
   */
  const integration =
    (await prisma.appIntegration.findFirst({
      where: { enabled: true, application: { reporters: { some: {} } } },
      include: { application: { select: { name: true } } },
    })) ??
    (await prisma.appIntegration.findFirst({
      where: { enabled: true },
      include: { application: { select: { name: true } } },
    }));

  if (!integration) {
    console.error(
      'No application is registered for the module. Run `npm run seed`, or register one under Settings.',
    );
    process.exitCode = 1;
    return;
  }

  const reporter = await prisma.externalReporter.findFirst({
    where: { applicationId: integration.applicationId },
    orderBy: { lastSeenAt: 'desc' },
  });

  if (!reporter) {
    console.error(
      `"${integration.application.name}" is registered but nobody has reported anything through it yet, ` +
        'so there is no one to sign in as. Run `npm run seed` for demo data.',
    );
    process.exitCode = 1;
    return;
  }

  const token = signIdentityToken(
    decryptSecret(integration.secretEncrypted),
    integration.publicKey,
    {
      sub: reporter.externalUserId,
      name: reporter.name,
      email: reporter.email ?? undefined,
      phone: reporter.phone ?? undefined,
    },
    3600,
  );

  // The host page has to be served from an allowed origin, or frame-ancestors
  // refuses to let it frame the module at all (FR-12.4).
  const origin = integration.allowedOrigins.find((o) => o.includes(`localhost:${PORT}`));
  if (!origin) {
    console.error(
      `That application does not allow http://localhost:${PORT}, so the module cannot be framed from the dev server.\n` +
        `Allowed origins: ${integration.allowedOrigins.join(', ') || '(none)'}`,
    );
    process.exitCode = 1;
    return;
  }

  const moduleUrl =
    `http://localhost:4000/api/embed/module?key=${integration.publicKey}&preview=1` +
    (language ? `&lang=${encodeURIComponent(language)}` : '');

  const html = `<!doctype html>
<meta charset="utf-8">
<title>Module demo — ${integration.application.name}</title>
<style>
  body { margin:0; font:16px system-ui; background:#eef2f7; }
  header { padding:12px 16px; background:#fff; border-bottom:1px solid #e2e8f0; }
  h1 { margin:0 0 2px; font-size:0.95rem; }
  p { margin:0; font-size:0.8125rem; color:#64748b; }
  iframe { display:block; width:100%; max-width:430px; height:calc(100vh - 66px); border:0; margin:0 auto; background:#fff; }
</style>
<header>
  <h1>${integration.application.name} — pretend host app</h1>
  <p>Signed in as ${reporter.name}. The module is the framed part; this bar is not.</p>
</header>
<iframe id="f" src="${moduleUrl}"></iframe>
<script>
  // What a Lersha app's page does: wait to be asked, then hand over the token
  // its backend signed. The token is never put in the iframe URL.
  var TOKEN = ${JSON.stringify(token)};
  var LANGUAGE = ${JSON.stringify(language || null)};
  window.addEventListener('message', function (e) {
    if (e.data && e.data.type === 'issue-tracker:ready') {
      e.source.postMessage(
        { type: 'issue-tracker:identity', token: TOKEN, language: LANGUAGE },
        '*'
      );
    }
  });
</script>
`;

  const target = path.resolve(process.cwd(), '..', 'web', 'public', HOST_FILE);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, html);

  console.log('');
  console.log('  Open this:');
  console.log(`      http://localhost:${PORT}/${HOST_FILE}`);
  console.log('');
  console.log(`  App:      ${integration.application.name}`);
  console.log(`  Reporter: ${reporter.name} (${reporter.externalUserId})`);
  console.log(`  Language: ${language || 'chosen from your browser, falling back to English'}`);
  console.log('');
  console.log('  The language picker is top right, inside the framed part.');
  console.log('  Both dev servers need to be running (npm run dev).');
  console.log('');
  console.log(`  Delete web/public/${HOST_FILE} when you are done; it holds a live token.`);
  console.log('');
}

main()
  .catch((error: unknown) => {
    console.error('Could not prepare the demo:', error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
