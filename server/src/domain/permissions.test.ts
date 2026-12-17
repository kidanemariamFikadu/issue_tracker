import { describe, expect, it } from 'vitest';
import { can, checkReportEdit, permissionsFor, twoFactorRequired } from './permissions.js';
import { formatIssueNumber, parseIssueNumber } from './issue-number.js';

describe('FR-1.5 - who may rewrite a report', () => {
  const issue = { createdById: 'me', status: 'open' as const };

  it('allows only the person who filed it, whatever their role', () => {
    for (const role of ['user', 'dev', 'admin'] as const) {
      expect(checkReportEdit({ id: 'me', role }, issue).ok).toBe(true);
      expect(checkReportEdit({ id: 'someone', role }, issue)).toMatchObject({ ok: false, why: 'not_yours' });
    }
  });

  it('allows nobody on staff to rewrite a module-filed issue', () => {
    expect(checkReportEdit({ id: 'me', role: 'admin' }, { createdById: null, status: 'open' }).ok).toBe(false);
  });

  it('stops once the issue is resolved or closed', () => {
    for (const status of ['open', 'in_progress'] as const) {
      expect(checkReportEdit({ id: 'me', role: 'user' }, { createdById: 'me', status }).ok).toBe(true);
    }
    for (const status of ['resolved', 'closed'] as const) {
      expect(checkReportEdit({ id: 'me', role: 'user' }, { createdById: 'me', status })).toMatchObject({
        ok: false,
        why: 'status',
      });
    }
  });
});

describe('FR-3.6 - who may speak to the external reporter', () => {
  it('is developers and administrators', () => {
    expect(can('user', 'issue.comment.to_reporter')).toBe(false);
    expect(can('dev', 'issue.comment.to_reporter')).toBe(true);
    expect(can('admin', 'issue.comment.to_reporter')).toBe(true);
  });
});

/** Chapter 2 - the capability matrix, as a table rather than prose. */
describe('role capabilities', () => {
  it('lets every role file, comment on and follow issues', () => {
    for (const role of ['user', 'dev', 'admin'] as const) {
      expect(can(role, 'issue.create')).toBe(true);
      expect(can(role, 'issue.comment')).toBe(true);
      expect(can(role, 'issue.follow')).toBe(true);
      expect(can(role, 'manual.read')).toBe(true);
    }
  });

  it('keeps triage away from reporters', () => {
    expect(can('user', 'issue.triage')).toBe(false);
    expect(can('dev', 'issue.triage')).toBe(true);
    expect(can('admin', 'issue.triage')).toBe(true);
  });

  it('keeps assignment, export, reports and settings to admins', () => {
    for (const permission of [
      'issue.assign',
      'issue.export',
      'report.view',
      'settings.manage',
      'user.manage',
    ] as const) {
      expect(can('user', permission)).toBe(false);
      expect(can('dev', permission)).toBe(false);
      expect(can('admin', permission)).toBe(true);
    }
  });

  it('gives developers, not reporters, the all-issues view', () => {
    expect(can('user', 'issue.view.all')).toBe(false);
    expect(can('dev', 'issue.view.all')).toBe(true);
  });

  it('gives an admin every permission a developer has', () => {
    const devPermissions = permissionsFor('dev');
    const adminPermissions = permissionsFor('admin');
    for (const permission of devPermissions) {
      expect(adminPermissions).toContain(permission);
    }
  });

  it('gives a developer every permission a reporter has', () => {
    for (const permission of permissionsFor('user')) {
      expect(permissionsFor('dev')).toContain(permission);
    }
  });
});

/** NFR-2 - 2FA is required for admins and developers, optional for reporters. */
describe('twoFactorRequired', () => {
  it('requires it for staff and not for reporters', () => {
    expect(twoFactorRequired('admin')).toBe(true);
    expect(twoFactorRequired('dev')).toBe(true);
    expect(twoFactorRequired('user')).toBe(false);
  });
});

/** FR-1.3 - the IR-00000 format. */
describe('issue numbers', () => {
  it('pads to five digits', () => {
    expect(formatIssueNumber(1)).toBe('IR-00001');
    expect(formatIssueNumber(42)).toBe('IR-00042');
    expect(formatIssueNumber(99999)).toBe('IR-99999');
  });

  it('does not truncate past five digits', () => {
    expect(formatIssueNumber(100000)).toBe('IR-100000');
  });

  it('parses both the full form and a bare number', () => {
    expect(parseIssueNumber('IR-00042')).toBe(42);
    expect(parseIssueNumber('ir-00042')).toBe(42);
    expect(parseIssueNumber('42')).toBe(42);
    expect(parseIssueNumber('  IR-7 ')).toBe(7);
  });

  it('returns null for anything else', () => {
    expect(parseIssueNumber('crash on save')).toBeNull();
    expect(parseIssueNumber('')).toBeNull();
    expect(parseIssueNumber('IR-')).toBeNull();
  });

  it('round-trips', () => {
    for (const n of [1, 9, 10, 500, 99999]) {
      expect(parseIssueNumber(formatIssueNumber(n))).toBe(n);
    }
  });
});

/** C2a - routes ask the matrix, not the role name; these pin what each capability means today. */
describe('capabilities that stand in for literal role tests', () => {
  const table = {
    'issue.view.all': { user: false, dev: true, admin: true },
    'issue.delete': { user: false, dev: false, admin: true },
    'issue.filter.assigned': { user: false, dev: true, admin: true },
  } as const;
  for (const [capability, expected] of Object.entries(table)) {
    it(`${capability} is ${JSON.stringify(expected)}`, () => {
      for (const role of ['user', 'dev', 'admin'] as const) {
        expect(can(role, capability as keyof typeof table)).toBe(expected[role]);
      }
    });
  }

  it('has no agent.manage capability any more', () => {
    expect(permissionsFor('admin')).not.toContain('agent.manage');
  });
});
