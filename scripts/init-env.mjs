#!/usr/bin/env node
// Writes .env.production from .env.production.example with fresh random secrets.
// Plain Node, no dependencies. Never overwrites an existing file and never prints
// a secret. Usage:
//   node scripts/init-env.mjs [--url https://tracker.example.org] [--out .env.production]
//        [--admin-email you@example.org --admin-name "Your Name"] [--external-db]
//
// --external-db writes the "external PostgreSQL" variant: no POSTGRES_PASSWORD is
// generated and DATABASE_URL is taken from the environment variable
// INIT_DATABASE_URL (so the password never lands in your shell history or in the
// process list). Without that variable a placeholder line is written for you to
// edit. There is deliberately no --database-url option.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function parse(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (!a.startsWith('--')) fail(`Unexpected argument "${a}".`);
    if (a === '--external-db') {
      out['external-db'] = true;
      continue;
    }
    if (a.startsWith('--database-url')) {
      fail('There is no --database-url option (a password on the command line ends up in shell history). Put the URL in the environment variable INIT_DATABASE_URL, or edit DATABASE_URL in the file afterwards.');
    }
    const eq = a.indexOf('=');
    const key = eq > 0 ? a.slice(2, eq) : a.slice(2);
    const val = eq > 0 ? a.slice(eq + 1) : argv[++i];
    if (val === undefined) fail(`--${key} needs a value.`);
    out[key] = val;
  }
  return out;
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

const args = parse(process.argv.slice(2));
const known = new Set(['url', 'out', 'admin-email', 'admin-name', 'external-db']);
for (const k of Object.keys(args)) if (!known.has(k)) fail(`Unknown option --${k}.`);

const target = path.resolve(process.cwd(), args.out ?? path.join(root, '.env.production'));
if (fs.existsSync(target)) {
  fail(`${target} already exists; not overwriting it. Delete it first if you really want new secrets (that would lock you out of an existing database and its encrypted app secrets).`);
}

const template = fs.readFileSync(path.join(root, '.env.production.example'), 'utf8');

// Hex only: safe inside the DATABASE_URL that compose builds from the password.
const hex = (bytes) => crypto.randomBytes(bytes).toString('hex');
const external = args['external-db'] === true;
const values = {
  JWT_SECRET: hex(32),
  INTEGRATION_SECRET_KEY: hex(32),
};
if (!external) values.POSTGRES_PASSWORD = hex(24);

let databaseNote = null;
let databaseUrlLine = null;
if (external) {
  const supplied = process.env.INIT_DATABASE_URL;
  if (supplied) {
    let u;
    try {
      u = new URL(supplied.trim());
    } catch {
      fail('INIT_DATABASE_URL is not a valid URL (it is not shown). Expected postgresql://USER:PASSWORD@HOST:5432/DATABASE?sslmode=require, with special characters in the password percent-encoded.');
    }
    if (u.protocol !== 'postgresql:' && u.protocol !== 'postgres:') fail('INIT_DATABASE_URL must start with postgresql://');
    if (/[\s"'$#]/.test(supplied)) fail('INIT_DATABASE_URL contains a space, quote, $ or # (not shown). Percent-encode them in the password (%24 for $, %23 for #) so the env file reads it as written.');
    databaseUrlLine = `DATABASE_URL=${supplied.trim()}`;
    databaseNote = `DATABASE_URL: taken from INIT_DATABASE_URL (host ${u.hostname}:${u.port || 5432}, not shown further).`;
    if (!u.searchParams.has('sslmode') && !u.searchParams.has('sslaccept')) {
      databaseNote += ' It has no sslmode: add sslmode=require (or sslaccept=strict with a CA file) unless this is a trusted private network.';
    }
  } else {
    databaseUrlLine = 'DATABASE_URL=postgresql://issuetracker:CHANGE_ME@db.example.org:5432/issuetracker?schema=public&sslmode=require';
    databaseNote = 'DATABASE_URL is a placeholder: edit it (host, password, database) before you start the stack.';
  }
}
if (args.url) {
  let url;
  try {
    url = new URL(args.url);
  } catch {
    fail('--url is not a valid URL.');
  }
  if (url.protocol !== 'https:' || url.pathname !== '/' || url.search || url.hash) {
    fail('--url must be an https origin such as https://tracker.example.org (no path).');
  }
  values.PUBLIC_URL = url.origin;
}
if (args['admin-email']) values.ADMIN_EMAIL = args['admin-email'];
if (args['admin-name']) values.ADMIN_NAME = args['admin-name'];

let text = template;
for (const [key, value] of Object.entries(values)) {
  const line = new RegExp(`^${key}=.*$`, 'm');
  if (!line.test(text)) fail(`Template has no ${key} line.`);
  text = text.replace(line, () => `${key}=${value}`);
}

if (external) {
  // The bundled-database lines do not apply; DATABASE_URL replaces the commented placeholder.
  const placeholder = /^# DATABASE_URL=.*$/m;
  if (!placeholder.test(text)) fail('Template has no "# DATABASE_URL=" line.');
  text = text.replace(placeholder, () => databaseUrlLine);
  text = text.replace(/^(POSTGRES_USER|POSTGRES_DB|POSTGRES_PASSWORD)=.*$/gm, '# $1= (not used with an external database)');
}

// 0600: readable by the owner only (ignored on Windows).
fs.writeFileSync(target, text, { mode: 0o600, flag: 'wx' });

console.log(`Wrote ${target}`);
console.log(`Generated: ${external ? '' : 'POSTGRES_PASSWORD, '}JWT_SECRET, INTEGRATION_SECRET_KEY (not shown).`);
if (external) {
  console.log(databaseNote);
  console.log('Start with BOTH compose files (docker-compose.prod.yml and docker-compose.external-db.yml); see docs/DEPLOYMENT.md, "External PostgreSQL".');
}
if (!values.PUBLIC_URL) console.log('Next: edit PUBLIC_URL (the https address people will use).');
console.log('Keep this file private and back it up with your database backups. Do not commit it.');
