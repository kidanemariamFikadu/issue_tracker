import { describe, expect, it } from 'vitest';
import {
  attachmentsFileName,
  backupHealth,
  backupStamp,
  backupWarning,
  checkRestoreTarget,
  dbFileName,
  errorSummary,
  newestBackup,
  parseBackupFileName,
  parseKeepDays,
  partialName,
  quoteIdent,
  restoreCheckDatabaseName,
  restoreProblems,
  restoreTestDue,
  selectExpired,
  selectStalePartials,
  withDatabaseName,
} from './backup.js';

const at = new Date('2026-12-17T01:30:05.123Z');
const day = (n: number) => new Date(at.getTime() - n * 86_400_000);

describe('file names', () => {
  it('uses a UTC stamp and round-trips', () => {
    expect(backupStamp(at)).toBe('20261217T013005Z');
    expect(dbFileName(at)).toBe('issue-tracker-db-20261217T013005Z.dump');
    expect(attachmentsFileName(at)).toBe('issue-tracker-attachments-20261217T013005Z.tar.gz');
    const parsed = parseBackupFileName(dbFileName(at))!;
    expect(parsed.kind).toBe('db');
    expect(parsed.at.toISOString()).toBe('2026-12-17T01:30:05.000Z');
    expect(parseBackupFileName(attachmentsFileName(at))!.kind).toBe('attachments');
  });

  it('does not recognise other files, partial files or impossible dates', () => {
    for (const name of [
      'notes.txt',
      'issue-tracker-db-20261217T013005Z.sql.gz',
      'issue-tracker-db-20261217T013005Z.tar.gz',
      'issue-tracker-attachments-20261217T013005Z.dump',
      'issue-tracker-db-20260231T013005Z.dump',
      'my-issue-tracker-db-20261217T013005Z.dump',
      partialName(dbFileName(at)),
      '../issue-tracker-db-20261217T013005Z.dump',
    ]) {
      expect(parseBackupFileName(name)).toBeNull();
    }
  });
});

describe('retention', () => {
  const names = (days: number[], make: (d: Date) => string) => days.map((d) => make(day(d)));

  it('removes only our files older than the keep days', () => {
    const files = [
      ...names([0, 1, 29, 31, 45], dbFileName),
      ...names([0, 31], attachmentsFileName),
      'README.txt',
      'important-db-20200101T000000Z.dump',
    ];
    const expired = selectExpired(files, at, 30);
    expect(expired).toEqual(
      [dbFileName(day(31)), dbFileName(day(45)), attachmentsFileName(day(31))].sort(),
    );
    expect(expired).not.toContain('README.txt');
    expect(expired).not.toContain('important-db-20200101T000000Z.dump');
  });

  it('always keeps the newest file of each kind, even when it is old', () => {
    const files = [dbFileName(day(40)), dbFileName(day(50)), attachmentsFileName(day(60))];
    expect(selectExpired(files, at, 30)).toEqual([dbFileName(day(50))]);
  });

  it('judges by the name, not by any modified time', () => {
    expect(selectExpired([dbFileName(day(2)), dbFileName(day(40))], at, 30)).toEqual([dbFileName(day(40))]);
  });

  it('finds the newest of a kind', () => {
    const files = [dbFileName(day(3)), dbFileName(day(1)), attachmentsFileName(day(0))];
    expect(newestBackup(files, 'db')!.name).toBe(dbFileName(day(1)));
    expect(newestBackup([], 'db')).toBeNull();
  });

  it('clears our unfinished files after a day, and no others', () => {
    const entries = [
      { name: partialName(dbFileName(day(3))), mtime: day(2) },
      { name: partialName(dbFileName(day(0))), mtime: new Date(at.getTime() - 3_600_000) },
      { name: '.something.partial', mtime: day(5) },
      { name: dbFileName(day(5)), mtime: day(5) },
    ];
    expect(selectStalePartials(entries, at)).toEqual([partialName(dbFileName(day(3)))]);
  });

  it('reads BACKUP_KEEP_DAYS', () => {
    expect(parseKeepDays(undefined)).toEqual({ ok: true, days: 30 });
    expect(parseKeepDays(' ')).toEqual({ ok: true, days: 30 });
    expect(parseKeepDays('14')).toEqual({ ok: true, days: 14 });
    for (const bad of ['0', '-3', '1.5', 'abc', '99999', '30d']) expect(parseKeepDays(bad).ok).toBe(false);
  });
});

describe('freshness', () => {
  it('is stale after 36 hours, based on the last success', () => {
    const hoursAgo = (h: number) => new Date(at.getTime() - h * 3_600_000);
    expect(backupHealth(hoursAgo(1), at)).toBe('ok');
    expect(backupHealth(hoursAgo(36), at)).toBe('ok');
    expect(backupHealth(hoursAgo(36.1), at)).toBe('stale');
    expect(backupHealth(null, at)).toBe('never');
    expect(backupWarning('ok', hoursAgo(1), at)).toBeNull();
    expect(backupWarning('stale', hoursAgo(50), at)).toMatch(/36 hours.*50 hours/);
    expect(backupWarning('never', null, at)).toMatch(/No backup/);
  });
});

describe('restore test schedule', () => {
  it('waits for a backup, then runs every 90 days, retrying a failure after a week', () => {
    expect(restoreTestDue(null, false, at)).toBe(false);
    expect(restoreTestDue(null, true, at)).toBe(true);
    expect(restoreTestDue({ finishedAt: day(89), ok: true }, true, at)).toBe(false);
    expect(restoreTestDue({ finishedAt: day(90), ok: true }, true, at)).toBe(true);
    expect(restoreTestDue({ finishedAt: day(3), ok: false }, true, at)).toBe(false);
    expect(restoreTestDue({ finishedAt: day(7), ok: false }, true, at)).toBe(true);
  });
});

describe('the throwaway database', () => {
  it('is named after the live one and refuses anything that could be it', () => {
    expect(restoreCheckDatabaseName('issuetracker')).toBe('issuetracker_restore_check');
    expect(checkRestoreTarget('issuetracker', 'issuetracker_restore_check')).toEqual({ ok: true });
    expect(checkRestoreTarget('issue-tracker', 'issue-tracker_restore_check').ok).toBe(true);
    expect(checkRestoreTarget('issuetracker', 'issuetracker').ok).toBe(false);
    expect(checkRestoreTarget('Issuetracker_restore_check', 'issuetracker_restore_check').ok).toBe(false);
    expect(checkRestoreTarget('issuetracker', 'other').ok).toBe(false);
    expect(checkRestoreTarget('issuetracker', 'x"; DROP DATABASE y; --_restore_check').ok).toBe(false);
    expect(checkRestoreTarget('weird name', 'weird name_restore_check').ok).toBe(false);
    const long = 'a'.repeat(55);
    expect(checkRestoreTarget(long, restoreCheckDatabaseName(long)).ok).toBe(false);
  });

  it('quotes identifiers and swaps the database in a URL', () => {
    expect(quoteIdent('a"b')).toBe('"a""b"');
    const url = withDatabaseName('postgresql://u:p%40ss@db.example.org:5433/live?schema=public&sslmode=require', 'live_restore_check');
    expect(url).toBe('postgresql://u:p%40ss@db.example.org:5433/live_restore_check?schema=public&sslmode=require');
  });
});

describe('restore sanity checks', () => {
  const live = { users: 10, issues: 100, migrations: 30 };
  it('accepts a slightly older copy', () => {
    expect(restoreProblems({ users: 10, issues: 97, migrations: 29 }, live)).toEqual([]);
  });
  it('names each thing that is wrong', () => {
    expect(restoreProblems({ users: 0, issues: 0, migrations: 0 }, live)).toHaveLength(3);
    expect(restoreProblems({ users: 10, issues: 20, migrations: 30 }, live)[0]).toMatch(/20 issues against 100/);
    expect(restoreProblems({ users: 10, issues: 100, migrations: 31 }, live)[0]).toMatch(/more migrations/);
  });
  it('does not demand issues when there are none live', () => {
    expect(restoreProblems({ users: 1, issues: 0, migrations: 30 }, { users: 1, issues: 0, migrations: 30 })).toEqual([]);
  });
});

describe('error summaries', () => {
  it('removes the password, urls and control characters, and caps the length', () => {
    const text = 'pg_dump: error: connection to server failed for postgresql://u:S3cret!@h:5432/db\nFATAL: password S3cret! rejected\t(S3cret%21)';
    const out = errorSummary(text, ['S3cret!']);
    expect(out).not.toContain('S3cret');
    expect(out).not.toMatch(/[\n\t]/);
    expect(out).toContain('(database url removed)');
    expect(errorSummary('x'.repeat(2000)).length).toBe(500);
  });
});
