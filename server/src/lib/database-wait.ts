import { describeTarget, parseDatabaseUrl, scrubPassword } from './database-url.js';

/**
 * Waiting for the database at start (bounded), and saying clearly why it failed.
 *
 * The retry loop is pure: the clock, the sleep and the connection attempt are
 * passed in, so the policy is unit-tested without a database.
 */

export type RetryPolicy = { totalMs: number; intervalMs: number };
export const DEFAULT_POLICY: RetryPolicy = { totalMs: 60_000, intervalMs: 2_000 };

/** Prisma error codes that retrying cannot fix. */
const PERMANENT: Record<string, string> = {
  P1000: 'The database refused the user name or password in DATABASE_URL.',
  P1003: 'The server answered, but the database named in DATABASE_URL does not exist.',
  P1011: 'The TLS connection failed (certificate not trusted, host name mismatch, missing CA file, or the server does not offer TLS).',
  P1013: 'The database URL is not valid.',
};
const TRANSIENT: Record<string, string> = {
  P1001: 'The database server cannot be reached (wrong host or port, server down, or a firewall).',
  P1002: 'The database server was reached but did not answer in time.',
};

export type Failure = { code: string | null; permanent: boolean; message: string };

/** Reads the Prisma code off either error class (`code` or `errorCode`). */
export function classifyFailure(error: unknown): Failure {
  const e = error as { code?: unknown; errorCode?: unknown } | null;
  const raw = [e?.errorCode, e?.code].find((c) => typeof c === 'string' && /^P\d{4}$/.test(c)) as
    | string
    | undefined;
  if (raw && PERMANENT[raw]) return { code: raw, permanent: true, message: PERMANENT[raw] };
  if (raw && TRANSIENT[raw]) return { code: raw, permanent: false, message: TRANSIENT[raw] };
  // Prisma 6.3.1 often leaves the code empty for connection problems at start, so the
  // text of the error is read too. It is only matched, never printed.
  const text = String((error as { message?: unknown } | null)?.message ?? '');
  const byText: Array<[RegExp, string]> = [
    [/Authentication failed|credentials .* are not valid/i, 'P1000'],
    [/Database `[^`]*` does not exist/i, 'P1003'],
    [/TLS connection|certificate verify failed|cert file not found/i, 'P1011'],
    [/Can't reach database server/i, 'P1001'],
    [/Timed out|timed out/i, 'P1002'],
  ];
  for (const [pattern, code] of byText) {
    if (pattern.test(text)) {
      return PERMANENT[code]
        ? { code, permanent: true, message: PERMANENT[code]! }
        : { code, permanent: false, message: TRANSIENT[code]! };
    }
  }
  return { code: raw ?? null, permanent: false, message: 'The database did not accept the connection.' };
}

export type WaitResult =
  | { ok: true; attempts: number; elapsedMs: number }
  | { ok: false; attempts: number; elapsedMs: number; failure: Failure };

/**
 * Tries `attempt` until it succeeds, a permanent failure shows up or `totalMs` has
 * passed. The last failure is reported.
 */
export async function waitFor(
  attempt: () => Promise<unknown>,
  policy: RetryPolicy = DEFAULT_POLICY,
  io: { now?: () => number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<WaitResult> {
  const now = io.now ?? Date.now;
  const sleep = io.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const started = now();
  let attempts = 0;
  for (;;) {
    attempts += 1;
    try {
      await attempt();
      return { ok: true, attempts, elapsedMs: now() - started };
    } catch (error) {
      const failure = classifyFailure(error);
      const elapsedMs = now() - started;
      if (failure.permanent || elapsedMs + policy.intervalMs > policy.totalMs) {
        return { ok: false, attempts, elapsedMs, failure };
      }
      await sleep(policy.intervalMs);
    }
  }
}

/** The text printed when the wait gave up. Host and port yes; password never. */
export function failureReport(result: Extract<WaitResult, { ok: false }>, rawUrl: string | undefined): string[] {
  const parsed = parseDatabaseUrl(rawUrl);
  const where = parsed.ok ? describeTarget(parsed.target) : '(DATABASE_URL could not be read)';
  const seconds = Math.round(result.elapsedMs / 1000);
  const lines = [
    `Cannot use the database at ${where} (gave up after ${result.attempts} attempt${result.attempts === 1 ? '' : 's'} over ${seconds}s${result.failure.code ? `, ${result.failure.code}` : ''}).`,
    result.failure.message,
  ];
  if (parsed.ok && result.failure.code === 'P1001') {
    lines.push(
      'Check: the server is running; the host name resolves from inside the container; the port is open to this machine in the firewall and in pg_hba.conf; for the bundled database, that the db container is up.',
    );
  }
  return lines.map((l) => scrubPassword(l, rawUrl));
}
