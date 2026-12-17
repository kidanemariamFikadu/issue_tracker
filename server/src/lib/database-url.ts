/**
 * The database connection string, read for people and never for the database.
 *
 * Pure and dependency-free so it can be unit-tested and used before anything else
 * is loaded. Nothing here returns or prints the password: the only things that
 * leave this module are the host, the port, the database and the user name.
 *
 * What Prisma 6.3.1 does with the URL (verified against a TLS server, see
 * docs/DEPLOYMENT.md "TLS to an external database"):
 *   - no sslmode / sslmode=prefer : TLS is used when the server offers it, with NO
 *     certificate check, and falls back to plain text when it does not;
 *   - sslmode=require             : TLS is mandatory, still NO certificate check;
 *   - sslmode=disable             : plain text;
 *   - sslmode=verify-ca / verify-full are accepted but behave like `require`;
 *   - sslaccept=strict            : the chain AND the host name are verified;
 *   - sslcert=<file>              : a CA certificate (PEM) to trust, used with sslaccept=strict.
 */

export type DatabaseTarget = {
  protocol: string;
  user: string;
  host: string;
  port: number;
  database: string;
  sslmode: string | null;
  sslaccept: string | null;
  hasCaFile: boolean;
  /** The password, only so that other text can be scrubbed of it. Never print this. */
  password: string;
};

export type ParsedDatabaseUrl = { ok: true; target: DatabaseTarget } | { ok: false; reason: string };

const SCHEMES = new Set(['postgresql:', 'postgres:']);

export function parseDatabaseUrl(raw: string | undefined): ParsedDatabaseUrl {
  const value = (raw ?? '').trim();
  if (!value) return { ok: false, reason: 'DATABASE_URL is empty.' };
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    // The message of the URL parser may quote the input, so it is not passed on.
    return {
      ok: false,
      reason:
        'DATABASE_URL is not a valid URL. Expected postgresql://USER:PASSWORD@HOST:5432/DATABASE (percent-encode special characters in the password).',
    };
  }
  if (!SCHEMES.has(url.protocol)) {
    return { ok: false, reason: 'DATABASE_URL must start with postgresql:// (or postgres://).' };
  }
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  const host = url.hostname.replace(/^\[|\]$/g, '') || (url.searchParams.get('host') ?? '');
  if (!host) return { ok: false, reason: 'DATABASE_URL has no host name.' };
  if (!database) return { ok: false, reason: 'DATABASE_URL has no database name (the part after the last "/").' };
  const port = url.port ? Number(url.port) : 5432;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { ok: false, reason: 'DATABASE_URL has an invalid port.' };
  }
  const q = url.searchParams;
  return {
    ok: true,
    target: {
      protocol: url.protocol,
      user: decodeURIComponent(url.username),
      host,
      port,
      database,
      sslmode: q.get('sslmode')?.toLowerCase() ?? null,
      sslaccept: q.get('sslaccept')?.toLowerCase() ?? null,
      hasCaFile: q.has('sslcert'),
      password: decodeURIComponent(url.password),
    },
  };
}

/** `host:port/database` - safe to print. */
export function describeTarget(target: DatabaseTarget): string {
  const host = target.host.includes(':') ? `[${target.host}]` : target.host;
  return `${host}:${target.port}/${target.database}`;
}

/**
 * The URL with the password replaced, for a log line. Query parameters are kept
 * (they carry sslmode and the like) except any whose name suggests a secret.
 */
export function redactDatabaseUrl(raw: string): string {
  const parsed = parseDatabaseUrl(raw);
  if (!parsed.ok) return '(unreadable DATABASE_URL)';
  const url = new URL(raw.trim());
  if (url.password) url.password = '***';
  for (const key of [...url.searchParams.keys()]) {
    if (/pass|secret|key|token/i.test(key)) url.searchParams.set(key, '***');
  }
  return url.toString();
}

/** Removes the password (raw and percent-encoded) from any text, such as a driver error. */
export function scrubPassword(text: string, rawUrl: string | undefined): string {
  const parsed = parseDatabaseUrl(rawUrl);
  if (!parsed.ok || !parsed.target.password) return text;
  const pw = parsed.target.password;
  let out = text.split(pw).join('***');
  out = out.split(encodeURIComponent(pw)).join('***');
  return out;
}

/**
 * Hosts that mean "this machine or this compose network": loopback, a socket path
 * and the bundled service name `db`. Everything else is treated as a remote host.
 * Private addresses (10.x, 172.16-31.x, 192.168.x) are deliberately NOT local: a
 * private network is still a network, and the check cannot know the topology.
 */
export function isLocalHost(host: string): boolean {
  const h = host.toLowerCase();
  return (
    h === 'localhost' ||
    h === 'db' ||
    h === '::1' ||
    /^127\.\d+\.\d+\.\d+$/.test(h) ||
    h.startsWith('/')
  );
}

/**
 * One-line warnings about how the connection is protected. They never block:
 * the operator may have a private network or a tunnel that this cannot see.
 */
export function databaseUrlWarnings(raw: string | undefined): string[] {
  const parsed = parseDatabaseUrl(raw);
  if (!parsed.ok) return [`${parsed.reason}`];
  const t = parsed.target;
  const where = describeTarget(t);
  const warnings: string[] = [];
  const remote = !isLocalHost(t.host);
  const encrypted = t.sslmode === 'require' || t.sslmode === 'verify-ca' || t.sslmode === 'verify-full';

  if (remote && t.sslmode === 'disable') {
    warnings.push(
      `DATABASE_URL: ${where} is not on this machine and sslmode=disable sends the data, including the password exchange, unencrypted. Use sslmode=require (or sslaccept=strict with a CA file).`,
    );
  } else if (remote && !encrypted) {
    warnings.push(
      `DATABASE_URL: ${where} is not on this machine and the URL has no sslmode, so a connection that cannot use TLS silently falls back to plain text. Add sslmode=require (or sslaccept=strict with sslcert=<CA file> to also verify the server).`,
    );
  }
  if ((t.sslmode === 'verify-ca' || t.sslmode === 'verify-full') && t.sslaccept !== 'strict') {
    warnings.push(
      `DATABASE_URL: sslmode=${t.sslmode} does not verify the server certificate with this version of Prisma; it only encrypts. Add sslaccept=strict (and sslcert=<CA file> for a private CA) to verify it.`,
    );
  }
  if (t.sslaccept === 'strict' && t.sslmode === 'disable') {
    warnings.push('DATABASE_URL: sslmode=disable overrides sslaccept=strict; the connection is not encrypted.');
  }
  return warnings;
}

/**
 * The same connection as libpq (psql, pg_dump) environment variables, for the backup
 * script: libpq rejects the Prisma-only URL parameters (schema, sslaccept, sslcert),
 * so the URL cannot be handed to pg_dump as it is. `sslaccept=strict` becomes
 * `verify-full`, and `sslcert` (Prisma's name for the CA file) is mapped to the path
 * given as `caFilePath`, where the script mounts it. CONTAINS THE PASSWORD.
 */
export function libpqEnv(target: DatabaseTarget, caFilePath = '/certs/db-ca.crt'): Record<string, string> {
  const env: Record<string, string> = {
    PGHOST: target.host,
    PGPORT: String(target.port),
    PGDATABASE: target.database,
    PGUSER: target.user,
    PGPASSWORD: target.password,
  };
  if (target.sslmode === 'disable') env.PGSSLMODE = 'disable';
  else if (target.sslaccept === 'strict') env.PGSSLMODE = 'verify-full';
  else if (target.sslmode === 'require' || target.sslmode === 'verify-ca' || target.sslmode === 'verify-full') {
    env.PGSSLMODE = 'require';
  } else env.PGSSLMODE = 'prefer';
  if (target.hasCaFile) env.PGSSLROOTCERT = caFilePath;
  return env;
}
