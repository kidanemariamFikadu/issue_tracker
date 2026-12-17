import { describe, expect, it } from 'vitest';
import {
  accountSummary,
  backupSummary,
  describeAccount,
  describeBackup,
  isAccountNotification,
  isBackupNotification,
  isIssueNotification,
} from './notification-kinds';
import type { AccountNotification, AnyNotification, BackupNotification } from './types';

const base = { id: 'n1', readAt: null, createdAt: '2026-12-17T10:00:00Z' };

const account: AccountNotification = {
  ...base,
  type: 'account.recovered',
  data: {
    accountId: 'u1',
    accountName: 'Ada Admin',
    accountEmail: 'ada@example.org',
    actorName: 'the server operator (recover-account command)',
  },
};

const backup: BackupNotification = {
  ...base,
  type: 'backup.failed',
  data: { failureKind: 'backup', summary: 'pg_dump failed (exit 1): connection refused' },
};

const issue = {
  ...base,
  type: 'issue.created',
  data: { issueId: 'i1', issueNumber: 'IR-00001', title: 'Broken', application: 'App', actorName: 'Bo' },
} as AnyNotification;

const incident = {
  ...base,
  type: 'incident.reported',
  data: { incidentId: 'x', incidentNumber: 'INC-00001', incidentClass: 'service', severity: 'sev2', status: 'reported', actorName: 'Bo' },
} as AnyNotification;

describe('notification kinds', () => {
  it('tells account, issue and incident notifications apart', () => {
    expect(isAccountNotification(account)).toBe(true);
    expect(isIssueNotification(account)).toBe(false);
    expect(isAccountNotification(issue)).toBe(false);
    expect(isIssueNotification(issue)).toBe(true);
    expect(isIssueNotification(incident)).toBe(false);
    expect(isAccountNotification(incident)).toBe(false);
    expect(isBackupNotification(backup)).toBe(true);
    expect(isIssueNotification(backup)).toBe(false);
    expect(isAccountNotification(backup)).toBe(false);
    expect(isBackupNotification(account)).toBe(false);
    expect(isBackupNotification(issue)).toBe(false);
  });

  it('describes each kind of backup failure and shows the recorded reason', () => {
    expect(describeBackup(backup)).toMatch(/nightly backup failed/);
    expect(describeBackup({ ...backup, data: { ...backup.data, failureKind: 'restore_test' } })).toMatch(/restore test failed/);
    expect(describeBackup({ ...backup, data: { ...backup.data, failureKind: 'overdue' } })).toMatch(/36 hours/);
    expect(backupSummary(backup)).toContain('connection refused');
  });

  it('describes a recovered account with who did it and what happens next', () => {
    const text = describeAccount(account);
    expect(text).toContain('Ada Admin');
    expect(text).toContain('recover-account');
    expect(text).toMatch(/enrol two-factor again/);
    expect(accountSummary(account)).toBe('Ada Admin <ada@example.org>');
  });
});
