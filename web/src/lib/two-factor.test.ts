import { describe, expect, it } from 'vitest';
import { compactCode, defaultPasskeyName, describePasskeyError, groupKey, isSixDigitCode } from './two-factor';

describe('groupKey', () => {
  it('splits an authenticator key into groups of four', () => {
    expect(groupKey('JBSWY3DPEHPK3PXP')).toBe('JBSW Y3DP EHPK 3PXP');
    expect(groupKey('abcdefghij')).toBe('ABCD EFGH IJ');
    expect(groupKey('')).toBe('');
  });
});

describe('codes', () => {
  it('accepts six digits with spaces or a dash', () => {
    expect(isSixDigitCode('123456')).toBe(true);
    expect(isSixDigitCode('123 456')).toBe(true);
    expect(isSixDigitCode('123-456')).toBe(true);
    expect(isSixDigitCode('12345')).toBe(false);
    expect(isSixDigitCode('AAAAA-11111')).toBe(false);
    expect(compactCode(' AAAAA-11111 ')).toBe('AAAAA11111');
  });
});

describe('defaultPasskeyName', () => {
  it('names the device from the user agent', () => {
    expect(defaultPasskeyName('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)')).toBe('iPhone');
    expect(defaultPasskeyName('Mozilla/5.0 (Linux; Android 15; Pixel 9) Mobile Safari/537.36')).toBe('Android phone');
    expect(defaultPasskeyName('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('Windows computer');
    expect(defaultPasskeyName('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)')).toBe('Mac');
    expect(defaultPasskeyName('')).toBe('Passkey');
  });
});

describe('describePasskeyError', () => {
  it('says what to do next rather than quoting the browser', () => {
    expect(describePasskeyError({ name: 'NotAllowedError' })).toMatch(/cancelled or timed out/);
    expect(describePasskeyError({ code: 'ERROR_CEREMONY_ABORTED' })).toMatch(/cancelled/);
    expect(describePasskeyError({ code: 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED' })).toMatch(/already has a passkey/);
    expect(describePasskeyError({ code: 'ERROR_INVALID_RP_ID' })).toMatch(/web address/);
    expect(describePasskeyError({ code: 'ERROR_AUTHENTICATOR_MISSING_USER_VERIFICATION_SUPPORT' })).toMatch(
      /fingerprint/,
    );
    expect(describePasskeyError(new Error('boom'))).toMatch(/did not work/);
    expect(describePasskeyError(null)).toMatch(/did not work/);
  });
});
