/**
 * NFR-6 - automatic daily backups and a quarterly restore test.
 *
 * Pure rules only, so they are unit-tested without a database, a disk or pg_dump:
 * file names, which files retention may delete, how old is too old, when the next
 * restore test is due, the name of the throwaway database and the checks on what
 * was restored. The work itself (running pg_dump, writing files) is in
 * commands/backup-jobs.ts; the record of each run is in modules/admin/backup-runs.ts.
 *
 * What a backup is: ONE run writes two files that belong together,
 *   issue-tracker-db-YYYYMMDDTHHMMSSZ.dump             pg_dump custom format (-Fc) of the application database
 *   issue-tracker-attachments-YYYYMMDDTHHMMSSZ.tar.gz  the attachments directory (STORAGE_ROOT)
 * The time in the name is UTC and is what retention reads, never the file's modified time
 * (copying a file changes that).
 */

export const BACKUP_PREFIX = 'issue-tracker';
export const DEFAULT_KEEP_DAYS = 30;
/** NFR-6 - the dashboard warns when the last good backup is older than this. */
export const STALE_AFTER_HOURS = 36;
/** NFR-6 - a restore test every quarter. */
export const RESTORE_TEST_EVERY_DAYS = 90;
/** After a failed restore test the next try is this soon, not a quarter later. */
export const RESTORE_TEST_RETRY_DAYS = 7;
/** An unfinished file (a crashed run) is removed after this long. */
export const PARTIAL_MAX_AGE_HOURS = 24;
export const RESTORE_CHECK_SUFFIX = '_restore_check';
const ERROR_SUMMARY_MAX = 500;

export type BackupFileKind = 'db' | 'attachments';

/** `20261217T013000Z` */
export function backupStamp(at: Date): string {
  return at.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

export function dbFileName(at: Date): string {
  return `${BACKUP_PREFIX}-db-${backupStamp(at)}.dump`;
}

export function attachmentsFileName(at: Date): string {
  return `${BACKUP_PREFIX}-attachments-${backupStamp(at)}.tar.gz`;
}

/** A file being written; renamed to its final name only when complete. */
export function partialName(finalName: string): string {
  return `.${finalName}.partial`;
}

const FINAL_RE = /^issue-tracker-(db|attachments)-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z\.(?:dump|tar\.gz)$/;
const PARTIAL_RE = /^\.issue-tracker-(?:db|attachments)-\d{8}T\d{6}Z\.(?:dump|tar\.gz)\.partial$/;

export type BackupFile = { name: string; kind: BackupFileKind; at: Date };

/** Reads one of OUR file names. Anything else in the directory is not ours and returns null. */
export function parseBackupFileName(name: string): BackupFile | null {
  const m = FINAL_RE.exec(name);
  if (!m) return null;
  const at = new Date(Date.UTC(+m[2]!, +m[3]! - 1, +m[4]!, +m[5]!, +m[6]!, +m[7]!));
  // Reject impossible dates (Date.UTC rolls 31 February over).
  if (backupStamp(at) !== `${m[2]}${m[3]}${m[4]}T${m[5]}${m[6]}${m[7]}Z`) return null;
  const ext = name.endsWith('.dump') ? 'db' : 'attachments';
  if (ext !== m[1]) return null;
  return { name, kind: m[1] as BackupFileKind, at };
}

export function isPartialName(name: string): boolean {
  return PARTIAL_RE.test(name);
}

/** The newest file of a kind, by the time in its name. */
export function newestBackup(names: readonly string[], kind: BackupFileKind): BackupFile | null {
  let best: BackupFile | null = null;
  for (const name of names) {
    const file = parseBackupFileName(name);
    if (file && file.kind === kind && (!best || file.at > best.at)) best = file;
  }
  return best;
}

/**
 * What retention may delete: our own files older than `keepDays`, except that the newest
 * file of each kind is always kept (a long outage of the job must not delete the last
 * backup there is). Files that do not match our pattern are never listed.
 */
export function selectExpired(names: readonly string[], now: Date, keepDays: number): string[] {
  const cutoff = now.getTime() - keepDays * 86_400_000;
  const keep = new Set<string>();
  for (const kind of ['db', 'attachments'] as const) {
    const newest = newestBackup(names, kind);
    if (newest) keep.add(newest.name);
  }
  const expired: string[] = [];
  for (const name of names) {
    const file = parseBackupFileName(name);
    if (file && !keep.has(name) && file.at.getTime() < cutoff) expired.push(name);
  }
  return expired.sort();
}

/** Unfinished files of ours older than a day (by modified time, as they have no final name). */
export function selectStalePartials(
  entries: readonly { name: string; mtime: Date }[],
  now: Date,
): string[] {
  const cutoff = now.getTime() - PARTIAL_MAX_AGE_HOURS * 3_600_000;
  return entries.filter((e) => isPartialName(e.name) && e.mtime.getTime() < cutoff).map((e) => e.name);
}

/** BACKUP_KEEP_DAYS: a whole number of days from 1 to 3650; empty means the default. */
export function parseKeepDays(raw: string | undefined): { ok: true; days: number } | { ok: false; message: string } {
  const text = (raw ?? '').trim();
  if (!text) return { ok: true, days: DEFAULT_KEEP_DAYS };
  if (!/^\d+$/.test(text)) return { ok: false, message: 'BACKUP_KEEP_DAYS must be a whole number of days.' };
  const days = Number(text);
  if (days < 1 || days > 3650) return { ok: false, message: 'BACKUP_KEEP_DAYS must be between 1 and 3650.' };
  return { ok: true, days };
}

/* ------------------------------------------------------------------------- */
/* How fresh is the last backup                                                */
/* ------------------------------------------------------------------------- */

export type BackupHealth = 'ok' | 'stale' | 'never';

export type RunSummary = { finishedAt: Date; ok: boolean };

/** Based on the last SUCCESSFUL backup only: a failure does not refresh it. */
export function backupHealth(lastSuccessAt: Date | null, now: Date): BackupHealth {
  if (!lastSuccessAt) return 'never';
  return now.getTime() - lastSuccessAt.getTime() > STALE_AFTER_HOURS * 3_600_000 ? 'stale' : 'ok';
}

/** The sentence an administrator reads, or null when nothing needs attention. */
export function backupWarning(health: BackupHealth, lastSuccessAt: Date | null, now: Date): string | null {
  if (health === 'ok') return null;
  if (health === 'never') {
    return 'No backup has been recorded yet. The scheduler takes one every night; if this stays, check that the scheduler is running (docs/DEPLOYMENT.md, section 9).';
  }
  const hours = lastSuccessAt ? Math.floor((now.getTime() - lastSuccessAt.getTime()) / 3_600_000) : 0;
  return `The last successful backup is more than ${STALE_AFTER_HOURS} hours old (about ${hours} hours). Check the scheduler log (docs/DEPLOYMENT.md, section 9).`;
}

/**
 * Whether the scheduler should run a restore test now: never tested and there is a backup
 * to test, or the last one was a quarter ago (or, after a failure, a week ago).
 */
export function restoreTestDue(
  last: RunSummary | null,
  haveBackup: boolean,
  now: Date,
): boolean {
  if (!haveBackup) return false;
  if (!last) return true;
  const days = last.ok ? RESTORE_TEST_EVERY_DAYS : RESTORE_TEST_RETRY_DAYS;
  return now.getTime() - last.finishedAt.getTime() >= days * 86_400_000;
}

/* ------------------------------------------------------------------------- */
/* The throwaway database of the restore test                                  */
/* ------------------------------------------------------------------------- */

const IDENT = /^[A-Za-z0-9_-]+$/;

export function restoreCheckDatabaseName(liveName: string): string {
  return `${liveName}${RESTORE_CHECK_SUFFIX}`;
}

/**
 * The restore test drops the database it restores into, so it must be impossible for that to
 * be the live one: the name must differ from it, end in `_restore_check`, use only plain
 * characters (it is quoted into SQL) and fit PostgreSQL's 63-byte limit.
 */
export function checkRestoreTarget(
  liveName: string,
  targetName: string,
): { ok: true } | { ok: false; message: string } {
  if (!IDENT.test(liveName)) {
    return { ok: false, message: 'The database name has characters other than letters, digits, "_" and "-"; the restore test refuses to run.' };
  }
  if (!IDENT.test(targetName)) return { ok: false, message: 'The restore-test database name is not a plain name.' };
  if (targetName.length > 63) {
    return { ok: false, message: `The restore-test database name would be longer than 63 characters (${liveName.length} + ${RESTORE_CHECK_SUFFIX.length}).` };
  }
  if (targetName.toLowerCase() === liveName.toLowerCase()) {
    return { ok: false, message: 'Refusing to restore into the live database.' };
  }
  if (!targetName.endsWith(RESTORE_CHECK_SUFFIX)) {
    return { ok: false, message: `The restore-test database name must end in ${RESTORE_CHECK_SUFFIX}.` };
  }
  return { ok: true };
}

/** A double-quoted SQL identifier. Only call it after checkRestoreTarget. */
export function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

/** The same URL pointing at another database on the same server (the password is not printed or logged). */
export function withDatabaseName(rawUrl: string, database: string): string {
  const url = new URL(rawUrl.trim());
  url.pathname = `/${encodeURIComponent(database)}`;
  return url.toString();
}

export type RestoreCounts = { users: number; issues: number; migrations: number };

/**
 * Sanity checks on a restored copy against the live database. A dump is up to a day old, so
 * counts may differ a little; what must hold: the schema is there, there are users, the number
 * of issues is not wildly below the live one (half or more of it), and the restored copy has
 * no migration the live database lacks (it may have fewer: an upgrade since the dump).
 */
export function restoreProblems(restored: RestoreCounts, live: RestoreCounts): string[] {
  const problems: string[] = [];
  if (restored.migrations < 1) problems.push('the restored copy has no applied migrations');
  else if (restored.migrations > live.migrations) {
    problems.push(`the backup has more migrations (${restored.migrations}) than the live database (${live.migrations})`);
  }
  if (restored.users < 1) problems.push('the restored copy has no users');
  else if (restored.users < Math.floor(live.users / 2)) {
    problems.push(`the restored copy has ${restored.users} users against ${live.users} live`);
  }
  if (live.issues > 0 && restored.issues < Math.floor(live.issues / 2)) {
    problems.push(`the restored copy has ${restored.issues} issues against ${live.issues} live`);
  }
  return problems;
}

/* ------------------------------------------------------------------------- */
/* Error text that is safe to store and show                                   */
/* ------------------------------------------------------------------------- */

/**
 * Cuts a tool's or driver's error text down to something an administrator may read in the
 * tracker: the secrets given are removed (raw and percent-encoded), control characters become
 * spaces, and the length is capped.
 */
export function errorSummary(text: string, secrets: readonly string[] = []): string {
  let out = text;
  for (const secret of secrets) {
    if (!secret) continue;
    out = out.split(secret).join('***');
    out = out.split(encodeURIComponent(secret)).join('***');
    // Every non-alphanumeric byte as %XX (a URL library may encode more than encodeURIComponent does).
    const strict = [...Buffer.from(secret)].map((b) => (/[A-Za-z0-9]/.test(String.fromCharCode(b)) ? String.fromCharCode(b) : `%${b.toString(16).toUpperCase().padStart(2, '0')}`)).join('');
    out = out.split(strict).join('***');
  }
  out = out.replace(/postgres(?:ql)?:\/\/[^\s]*/gi, '(database url removed)');
  out = out.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return out.length > ERROR_SUMMARY_MAX ? `${out.slice(0, ERROR_SUMMARY_MAX - 3)}...` : out;
}
