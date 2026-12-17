import { describe, expect, it } from 'vitest';
import {
  accountSummary,
  describeAccount,
  isAccountNotification,
  isIssueNotification,
} from './notification-kinds';
import type { AccountNotification, AnyNotification } from './types';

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
  });

  it('describes a recovered account with who did it and what happens next', () => {
    const text = describeAccount(account);
    expect(text).toContain('Ada Admin');
    expect(text).toContain('recover-account');
    expect(text).toMatch(/enrol two-factor again/);
    expect(accountSummary(account)).toBe('Ada Admin <ada@example.org>');
  });
});
