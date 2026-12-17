import { describe, expect, it } from 'vitest';
import {
  hasSecondFactor,
  issuesRecoveryCodes,
  mayRemoveFactor,
  mustEnrollSecondFactor,
  secondFactorMethods,
} from './second-factor.js';

const none = { twoFactorConfirmedAt: null, passkeyCount: 0 };
const totpOnly = { twoFactorConfirmedAt: new Date(), passkeyCount: 0 };
const passkeyOnly = { twoFactorConfirmedAt: null, passkeyCount: 1 };
const both = { twoFactorConfirmedAt: new Date(), passkeyCount: 2 };

describe('NFR-2 - what counts as two-factor', () => {
  it('counts a confirmed authenticator app or at least one passkey', () => {
    expect(hasSecondFactor(none)).toBe(false);
    expect(hasSecondFactor(totpOnly)).toBe(true);
    expect(hasSecondFactor(passkeyOnly)).toBe(true);
    expect(hasSecondFactor(both)).toBe(true);
  });

  it('lists the methods, passkey first', () => {
    expect(secondFactorMethods(none)).toEqual([]);
    expect(secondFactorMethods(totpOnly)).toEqual(['totp']);
    expect(secondFactorMethods(passkeyOnly)).toEqual(['passkey']);
    expect(secondFactorMethods(both)).toEqual(['passkey', 'totp']);
  });

  it('makes admins and developers with no factor enrol, never reporters', () => {
    expect(mustEnrollSecondFactor('admin', none)).toBe(true);
    expect(mustEnrollSecondFactor('dev', none)).toBe(true);
    expect(mustEnrollSecondFactor('user', none)).toBe(false);
    expect(mustEnrollSecondFactor('admin', passkeyOnly)).toBe(false);
    expect(mustEnrollSecondFactor('dev', totpOnly)).toBe(false);
  });
});

describe('removing a factor', () => {
  it('refuses to leave an admin or developer with none', () => {
    expect(mayRemoveFactor('admin', passkeyOnly, { passkeys: 1 })).toBe(false);
    expect(mayRemoveFactor('dev', totpOnly, { totp: true })).toBe(false);
  });

  it('allows it while another factor remains', () => {
    expect(mayRemoveFactor('admin', both, { totp: true })).toBe(true);
    expect(mayRemoveFactor('admin', both, { passkeys: 1 })).toBe(true);
    expect(mayRemoveFactor('admin', { twoFactorConfirmedAt: null, passkeyCount: 2 }, { passkeys: 1 })).toBe(true);
  });

  it('lets a reporter remove the last one', () => {
    expect(mayRemoveFactor('user', passkeyOnly, { passkeys: 1 })).toBe(true);
    expect(mayRemoveFactor('user', totpOnly, { totp: true })).toBe(true);
  });
});

describe('recovery codes', () => {
  it('are issued at the first factor of any kind, not for later ones', () => {
    expect(issuesRecoveryCodes(none)).toBe(true);
    expect(issuesRecoveryCodes(totpOnly)).toBe(false);
    expect(issuesRecoveryCodes(passkeyOnly)).toBe(false);
  });
});
