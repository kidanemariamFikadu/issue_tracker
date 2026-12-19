import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { env } from '../env.js';
import { prisma } from '../prisma.js';
import { describeTarget, libpqEnv, parseDatabaseUrl, type DatabaseTarget } from '../lib/database-url.js';
import {
  attachmentsFileName,
  checkRestoreTarget,
  dbFileName,
  errorSummary,
  newestBackup,
  partialName,
  quoteIdent,
  restoreCheckDatabaseName,
  restoreProblems,
  restoreTestDue,
  selectExpired,
  selectStalePartials,
  backupHealth,
  withDatabaseName,
} from '../domain/backup.js';
import { notifyBackupFailure } from '../domain/notifications.js';
import { recordFailure, recordRun, type RunKind } from '../modules/admin/backup-runs.js';

/**
 * NFR-6 - the work of the daily backup and the quarterly restore test. The rules (names,
 * retention, staleness, the throwaway database) are in domain/backup.ts; this file runs
 * pg_dump, pg_restore and tar, writes the files and records the result.
 *
 * Secrets: the database password reaches the tools only in PGPASSWORD in their own
 * environment, never on a command line. Logs and stored summaries carry the host, port,
 * database, file name, size and duration, and tool messages scrubbed of the password.
 */

const HOUR = 3_600_000;
const stamp = () => `[${new Date().toISOString()}]`;

type Connection = { target: DatabaseTarget; env: Record<string, string> };

function connection(): Connection {
  const parsed = parseDatabaseUrl(env.DATABASE_URL);
  if (!parsed.ok) throw new Error(parsed.reason);
  // Prisma calls the CA file `sslcert`; libpq calls it PGSSLROOTCERT. Use the path as given.
  const ca = new URL(env.DATABASE_URL.trim()).searchParams.get('sslcert') ?? undefined;
  return {
    target: parsed.target,
    env: { ...libpqEnv(parsed.target, ca), PGCONNECT_TIMEOUT: '20', PGAPPNAME: 'issue-tracker-backup' },
  };
}

type ToolResult = { code: number | null; stderr: string; missing: boolean };

/** Runs a tool with only PATH and the given variables; stdout is discarded, stderr kept (tail only). */
function runTool(command: string, args: string[], toolEnv: Record<string, string>, timeoutMs: number): Promise<ToolResult> {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      env: { PATH: process.env.PATH ?? '', LANG: 'C.UTF-8', ...toolEnv },
      stdio: ['ignore', 'ignore', 'pipe'],
      timeout: timeoutMs,
    });
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString('utf8')).slice(-4000);
    });
    child.on('error', (error: NodeJS.ErrnoException) => {
      resolve({ code: null, stderr: error.message, missing: error.code === 'ENOENT' });
    });
    child.on('close', (code) => resolve({ code, stderr, missing: false }));
  });
}

function toolFailure(name: string, result: ToolResult, secrets: string[]): Error {
  if (result.missing) {
    return new Error(`${name} was not found. The image must include the PostgreSQL client (see the Dockerfile).`);
  }
  const reason = errorSummary(result.stderr, secrets) || 'no message';
  return new Error(`${name} failed (exit ${result.code ?? 'killed'}): ${reason}`);
}

async function sizeOf(file: string): Promise<number> {
  return (await fs.stat(file)).size;
}

async function removeQuietly(file: string) {
  await fs.rm(file, { force: true }).catch(() => undefined);
}

/* ------------------------------------------------------------------------- */
/* Daily backup                                                                */
/* ------------------------------------------------------------------------- */

export type BackupResult = {
  ok: boolean;
  fileName?: string;
  sizeBytes?: number;
  durationMs: number;
  pruned?: number;
  error?: string;
};

export async function runBackup(): Promise<BackupResult> {
  const started = new Date();
  const dir = env.backupDir;
  let conn: Connection | null = null;
  const dumpName = dbFileName(started);
  const attName = attachmentsFileName(started);
  const partials = [partialName(dumpName), partialName(attName)].map((n) => path.join(dir, n));
  let dumpDone = false;
  let secrets: string[] = [];

  try {
    conn = connection();
    secrets = [conn.target.password];
    // Private files: nothing here is readable by other accounts on the machine.
    process.umask(0o077);
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    // mkdir leaves an existing directory alone (a fresh named volume starts at 0755), so tighten it.
    await fs.chmod(dir, 0o700).catch(() => undefined);
    await fs.access(dir, 2 /* W_OK */);

    // 1. The database, custom format. Written under a temporary name, checked, then renamed.
    const dumpTmp = partials[0]!;
    const dump = await runTool(
      'pg_dump',
      ['--format=custom', '--no-owner', '--no-acl', '--file', dumpTmp],
      conn.env,
      4 * HOUR,
    );
    if (dump.code !== 0) throw toolFailure('pg_dump', dump, secrets);
    await fs.chmod(dumpTmp, 0o600);
    // A truncated archive would not list; catch that now rather than at restore time.
    const listed = await runTool('pg_restore', ['--list', dumpTmp], {}, 10 * 60_000);
    if (listed.code !== 0) throw toolFailure('pg_restore --list', listed, secrets);
    await fs.rename(dumpTmp, path.join(dir, dumpName));
    dumpDone = true;
    const dbBytes = await sizeOf(path.join(dir, dumpName));

    // 2. The attachments directory. Exit 1 from tar means a file changed while it was read
    // (an upload during the run); the archive is still complete for everything else.
    const attTmp = partials[1]!;
    try {
      await fs.access(env.storageRoot);
    } catch {
      throw new Error('The attachments directory (STORAGE_ROOT) was not found, so the attachments could not be archived.');
    }
    const tar = await runTool('tar', ['--force-local', '-czf', attTmp, '-C', env.storageRoot, '.'], {}, 4 * HOUR);
    if (tar.code !== 0 && tar.code !== 1) throw toolFailure('tar', tar, secrets);
    await fs.chmod(attTmp, 0o600);
    await fs.rename(attTmp, path.join(dir, attName));
    const attBytes = await sizeOf(path.join(dir, attName));

    // 3. Retention, only after a complete success, and only of files with our own names.
    const names = await fs.readdir(dir);
    const expired = selectExpired(names, started, env.backupKeepDays);
    for (const name of expired) await removeQuietly(path.join(dir, name));
    const entries = await Promise.all(
      names
        .filter((n) => n.startsWith('.'))
        .map(async (name) => ({ name, mtime: (await fs.stat(path.join(dir, name)).catch(() => null))?.mtime ?? new Date() })),
    );
    for (const name of selectStalePartials(entries, started)) await removeQuietly(path.join(dir, name));

    const finished = new Date();
    const sizeBytes = dbBytes + attBytes;
    await recordRun({ kind: 'backup', startedAt: started, finishedAt: finished, ok: true, sizeBytes, fileName: dumpName });
    const durationMs = finished.getTime() - started.getTime();
    console.log(
      `${stamp()} backup: ok ${describeTarget(conn.target)} file=${dumpName} attachments=${attName} size=${sizeBytes} bytes duration=${durationMs}ms pruned=${expired.length}`,
    );
    return { ok: true, fileName: dumpName, sizeBytes, durationMs, pruned: expired.length };
  } catch (error) {
    for (const file of partials) await removeQuietly(file);
    const raw = error instanceof Error ? error.message : String(error);
    let summary = errorSummary(raw, secrets);
    if (dumpDone) summary = `The database dump ${dumpName} was written, but the run did not finish: ${summary}`;
    const where = conn ? describeTarget(conn.target) : '(database unknown)';
    console.error(`${stamp()} backup: FAILED ${where}: ${summary}`);
    try {
      await recordFailure({ kind: 'backup', startedAt: started, finishedAt: new Date(), errorSummary: summary, fileName: dumpDone ? dumpName : null });
    } catch {
      // The database is probably what is wrong; the log line above is then the only record.
      console.error(`${stamp()} backup: the failure could not be recorded or the administrators told (database unreachable?).`);
    }
    return { ok: false, durationMs: Date.now() - started.getTime(), error: summary };
  }
}

/* ------------------------------------------------------------------------- */
/* Quarterly restore test                                                      */
/* ------------------------------------------------------------------------- */

export type RestoreTestResult = {
  ok: boolean;
  fileName?: string;
  durationMs: number;
  counts?: { users: number; issues: number; migrations: number };
  error?: string;
};

async function liveCounts() {
  const [users, issues, migrations] = await Promise.all([
    prisma.user.count(),
    prisma.issueReport.count(),
    prisma.$queryRaw<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM _prisma_migrations WHERE finished_at IS NOT NULL`,
  ]);
  return { users, issues, migrations: migrations[0]?.n ?? 0 };
}

async function restoredCounts(url: string) {
  const client = new PrismaClient({ datasourceUrl: url, log: [] });
  try {
    const [users, issues, migrations] = await Promise.all([
      client.user.count(),
      client.issueReport.count(),
      client.$queryRaw<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM _prisma_migrations WHERE finished_at IS NOT NULL`,
    ]);
    return { users, issues, migrations: migrations[0]?.n ?? 0 };
  } finally {
    await client.$disconnect().catch(() => undefined);
  }
}

/**
 * Restores the newest dump into `<database>_restore_check`, checks it, drops it and
 * records the result. The live database is only read (counts); it is never written.
 */
export async function runRestoreTest(): Promise<RestoreTestResult> {
  const started = new Date();
  let conn: Connection | null = null;
  let secrets: string[] = [];
  let dumpName: string | undefined;
  let scratch: string | null = null;

  try {
    conn = connection();
    secrets = [conn.target.password];
    const live = conn.target.database;
    scratch = restoreCheckDatabaseName(live);
    const safe = checkRestoreTarget(live, scratch);
    if (!safe.ok) {
      scratch = null; // never drop anything we did not vet
      throw new Error(safe.message);
    }

    let names: string[];
    try {
      names = await fs.readdir(env.backupDir);
    } catch {
      throw new Error('The backup directory could not be read, so there is nothing to restore.');
    }
    const dump = newestBackup(names, 'db');
    if (!dump) throw new Error('There is no database backup to test yet.');
    dumpName = dump.name;
    const dumpPath = path.join(env.backupDir, dump.name);

    // The role must be able to create a database; say what to do if it cannot.
    const [role] = await prisma.$queryRaw<{ name: string; can: boolean }[]>`
      SELECT rolname AS name, (rolcreatedb OR rolsuper) AS can FROM pg_roles WHERE rolname = current_user`;
    if (!role?.can) {
      throw new Error(
        `The database user "${role?.name ?? conn.target.user}" may not create databases, which the restore test needs. ` +
          `Grant it once, as a database administrator: ALTER ROLE "${role?.name ?? conn.target.user}" CREATEDB; ` +
          'or run the restore test by hand on a spare server (docs/DEPLOYMENT.md, section 9).',
      );
    }

    // A leftover from an interrupted run is ours (vetted name) and safe to replace.
    await prisma.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${quoteIdent(scratch)} WITH (FORCE)`);
    await prisma.$executeRawUnsafe(`CREATE DATABASE ${quoteIdent(scratch)}`);

    const restore = await runTool(
      'pg_restore',
      ['--no-owner', '--no-acl', '--exit-on-error', '--dbname', scratch, dumpPath],
      conn.env,
      4 * HOUR,
    );
    if (restore.code !== 0) throw toolFailure('pg_restore', restore, secrets);

    const restored = await restoredCounts(withDatabaseName(env.DATABASE_URL, scratch));
    const problems = restoreProblems(restored, await liveCounts());

    // The newest attachments archive must be readable end to end.
    const att = newestBackup(names, 'attachments');
    if (!att) problems.push('there is no attachments archive');
    else {
      const listed = await runTool('tar', ['--force-local', '-tzf', path.join(env.backupDir, att.name)], {}, 30 * 60_000);
      if (listed.code !== 0) problems.push(`the attachments archive ${att.name} cannot be read`);
    }
    if (problems.length > 0) throw new Error(`Sanity check failed: ${problems.join('; ')}.`);

    const finished = new Date();
    await recordRun({
      kind: 'restore_test',
      startedAt: started,
      finishedAt: finished,
      ok: true,
      sizeBytes: await sizeOf(dumpPath),
      fileName: dump.name,
    });
    const durationMs = finished.getTime() - started.getTime();
    console.log(
      `${stamp()} restore-test: ok ${describeTarget(conn.target)} file=${dump.name} users=${restored.users} issues=${restored.issues} migrations=${restored.migrations} duration=${durationMs}ms`,
    );
    return { ok: true, fileName: dump.name, durationMs, counts: restored };
  } catch (error) {
    const summary = errorSummary(error instanceof Error ? error.message : String(error), secrets);
    const where = conn ? describeTarget(conn.target) : '(database unknown)';
    console.error(`${stamp()} restore-test: FAILED ${where}: ${summary}`);
    try {
      await recordFailure({ kind: 'restore_test', startedAt: started, finishedAt: new Date(), errorSummary: summary, fileName: dumpName ?? null });
    } catch {
      console.error(`${stamp()} restore-test: the failure could not be recorded or the administrators told.`);
    }
    return { ok: false, fileName: dumpName, durationMs: Date.now() - started.getTime(), error: summary };
  } finally {
    // Always remove the throwaway database; the name was vetted above and is never the live one.
    if (scratch) {
      try {
        await prisma.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${quoteIdent(scratch)} WITH (FORCE)`);
      } catch (error) {
        const why = errorSummary(error instanceof Error ? error.message : String(error), secrets);
        console.error(`${stamp()} restore-test: could not drop ${scratch}: ${why}. Drop it by hand.`);
      }
    }
  }
}

/* ------------------------------------------------------------------------- */
/* Scheduler entry points                                                      */
/* ------------------------------------------------------------------------- */

/** Daily: log an error and tell the administrators when there has been no good backup for 36 hours. */
export async function checkBackupFreshness(now = new Date()) {
  const lastGood = await prisma.backupRun.findFirst({
    where: { kind: 'backup', ok: true },
    orderBy: { finishedAt: 'desc' },
    select: { finishedAt: true },
  });
  const health = backupHealth(lastGood?.finishedAt ?? null, now);
  if (health === 'stale') {
    const hours = Math.floor((now.getTime() - lastGood!.finishedAt.getTime()) / HOUR);
    const summary = `No successful backup for about ${hours} hours. Check the scheduler log.`;
    console.error(`${stamp()} backup-freshness: ${summary}`);
    const told = await notifyBackupFailure({ kind: 'overdue', summary });
    return { health, told };
  }
  if (health === 'never') console.warn(`${stamp()} backup-freshness: no backup has been recorded yet.`);
  return { health, told: 0 };
}

/** Daily: run the restore test when one is due (every 90 days; a week after a failure). */
export async function restoreTestIfDue(now = new Date()) {
  const last = await prisma.backupRun.findFirst({
    where: { kind: 'restore_test' satisfies RunKind },
    orderBy: { finishedAt: 'desc' },
    select: { finishedAt: true, ok: true },
  });
  let haveBackup = false;
  try {
    haveBackup = newestBackup(await fs.readdir(env.backupDir), 'db') !== null;
  } catch {
    haveBackup = false;
  }
  if (!restoreTestDue(last, haveBackup, now)) return { ran: false };
  const result = await runRestoreTest();
  return { ran: true, ok: result.ok };
}
