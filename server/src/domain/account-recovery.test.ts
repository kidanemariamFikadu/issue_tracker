import { describe, expect, it } from 'vitest';
import {
  CLEARED_FACTOR_FIELDS,
  confirmationMatches,
  confirmationMode,
  describeRecovery,
  factorStateAfterRecovery,
  parseRecoveryArgs,
  planRecovery,
} from './account-recovery.js';
import { hasSecondFactor, mustEnrollSecondFactor } from './second-factor.js';

describe('parseRecoveryArgs', () => {
  it('reads the email in both spellings and --yes', () => {
    expect(parseRecoveryArgs(['--email', 'a@b.org'])).toEqual({ ok: true, email: 'a@b.org', yes: false, help: false });
    expect(parseRecoveryArgs(['--email=a@b.org', '--yes'])).toEqual({ ok: true, email: 'a@b.org', yes: true, help: false });
    expect(parseRecoveryArgs(['-y', '--email', 'a@b.org'])).toMatchObject({ ok: true, yes: true });
    expect(parseRecoveryArgs(['--help'])).toMatchObject({ ok: true, help: true });
  });

  it('refuses a password, unknown flags and a missing value', () => {
    expect(parseRecoveryArgs(['--password', 'x']).ok).toBe(false);
    expect(parseRecoveryArgs(['--email']).ok).toBe(false);
    expect(parseRecoveryArgs(['--email', '--yes']).ok).toBe(false);
    expect(parseRecoveryArgs(['--email=']).ok).toBe(false);
    expect(parseRecoveryArgs(['--yes=no']).ok).toBe(false);
    expect(parseRecoveryArgs(['a@b.org']).ok).toBe(false);
  });
});

describe('planRecovery', () => {
  const active = { email: 'a@b.org', role: 'admin', status: 'active', deleted: false };

  it('recovers an active account of any role', () => {
    expect(planRecovery(active)).toEqual({ action: 'recover' });
    expect(planRecovery({ ...active, role: 'dev' })).toEqual({ action: 'recover' });
    expect(planRecovery({ ...active, role: 'user' })).toEqual({ action: 'recover' });
  });

  it('refuses an unknown, deleted or inactive account, saying nothing changed', () => {
    for (const target of [null, { ...active, deleted: true }, { ...active, status: 'inactive' }]) {
      const plan = planRecovery(target);
      expect(plan.action).toBe('refuse');
      if (plan.action === 'refuse') expect(plan.message).toMatch(/Nothing was changed/);
    }
    const inactive = planRecovery({ ...active, status: 'inactive' });
    expect(inactive.action === 'refuse' && inactive.message).toMatch(/inactive/);
  });
});

describe('confirmation', () => {
  it('asks on a terminal, skips with --yes, refuses without either', () => {
    expect(confirmationMode({ yes: true, interactive: false })).toBe('skip');
    expect(confirmationMode({ yes: true, interactive: true })).toBe('skip');
    expect(confirmationMode({ yes: false, interactive: true })).toBe('ask');
    expect(confirmationMode({ yes: false, interactive: false })).toBe('refuse');
  });

  it('accepts only the account address, ignoring case and spaces', () => {
    expect(confirmationMatches('  A@B.org ', 'a@b.org')).toBe(true);
    expect(confirmationMatches('yes', 'a@b.org')).toBe(false);
    expect(confirmationMatches('', 'a@b.org')).toBe(false);
    expect(confirmationMatches('a@b.org.evil', 'a@b.org')).toBe(false);
  });
});

describe('what a recovery clears', () => {
  it('clears every second-factor column of the user, including the pending secret and the replay guard', () => {
    expect(CLEARED_FACTOR_FIELDS).toEqual({
      twoFactorSecret: null,
      twoFactorConfirmedAt: null,
      twoFactorPendingSecret: null,
      twoFactorLastStep: null,
      twoFactorRecoveryCodes: null,
    });
  });

  it('leaves no second factor, so an admin or developer must enrol again', () => {
    const after = factorStateAfterRecovery();
    expect(hasSecondFactor(after)).toBe(false);
    expect(mustEnrollSecondFactor('admin', after)).toBe(true);
    expect(mustEnrollSecondFactor('dev', after)).toBe(true);
  });

  it('describes counts only', () => {
    const lines = describeRecovery({
      authenticatorRemoved: true,
      passkeysRemoved: 2,
      recoveryCodesCleared: false,
      sessionsRevoked: 1,
      apiTokensRevoked: 0,
    });
    expect(lines.join('\n')).toMatch(/removed/);
    expect(lines.join('\n')).toMatch(/Passkeys removed: 2/);
    expect(lines.join('\n')).toMatch(/1 session revoked, 0 API tokens revoked/);
  });
});
