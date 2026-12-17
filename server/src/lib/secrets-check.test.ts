import { describe, expect, it } from 'vitest';
import { productionSecretProblems, resolveWebauthnConfig, webauthnConfigProblems } from './secrets-check.js';

const good = {
  JWT_SECRET: 'k3Jx9vQm2LpRt7YbN4wZs8HdGf6UcA1e',
  INTEGRATION_SECRET_KEY: '9f2c5bde3a3e4b6e9b832a2f0d2e9c119f2c5bde3a3e4b6e9b832a2f0d2e9c11',
};
const mail = { SMTP_HOST: 'smtp.provider.net', SMTP_USER: 'tracker' };

describe('production mail secrets (NFR-10)', () => {
  it('does not require mail', () => {
    expect(productionSecretProblems(good)).toEqual([]);
    // Unused leftovers do not matter while mail is off.
    expect(productionSecretProblems({ ...good, SMTP_PASSWORD: 'changeme' })).toEqual([]);
  });

  it('accepts a real password, or a relay that needs no sign-in', () => {
    expect(productionSecretProblems({ ...good, ...mail, SMTP_PASSWORD: 'vT8#qLm2xZr9Wc4n' })).toEqual([]);
    expect(productionSecretProblems({ ...good, SMTP_HOST: 'relay.internal' })).toEqual([]);
  });

  it.each(['changeme', 'change-me', 'password', 'your-example-key', 'placeholder', 'xxxxxxxx'])(
    'refuses the placeholder %s without quoting it back',
    (SMTP_PASSWORD) => {
      const problems = productionSecretProblems({ ...good, ...mail, SMTP_PASSWORD });
      expect(problems).toEqual(['SMTP_PASSWORD is still a placeholder. Set the real mail server password.']);
    },
  );

  it('refuses a user with no password', () => {
    expect(productionSecretProblems({ ...good, ...mail }).join()).toMatch(/SMTP_PASSWORD is missing/);
  });
});

describe('passkey (WebAuthn) configuration', () => {
  const resolve = (extra: Record<string, string>) =>
    resolveWebauthnConfig({ WEB_ORIGIN: 'https://tracker.example.org', ...extra });

  it('defaults the rpID and origin to WEB_ORIGIN', () => {
    expect(resolve({})).toEqual({
      origin: 'https://tracker.example.org',
      rpID: 'tracker.example.org',
      rpName: 'Issue Tracker',
    });
    expect(resolveWebauthnConfig({ WEB_ORIGIN: 'http://localhost:5173/' })).toMatchObject({
      origin: 'http://localhost:5173',
      rpID: 'localhost',
    });
  });

  it('accepts HTTPS with a matching or parent-domain rpID in production', () => {
    expect(webauthnConfigProblems(resolve({}), true)).toEqual([]);
    expect(webauthnConfigProblems(resolve({ WEBAUTHN_RP_ID: 'example.org' }), true)).toEqual([]);
  });

  it('refuses plain HTTP and localhost in production, but not in development', () => {
    const local = resolveWebauthnConfig({ WEB_ORIGIN: 'http://localhost:5173' });
    expect(webauthnConfigProblems(local, false)).toEqual([]);
    const problems = webauthnConfigProblems(local, true).join(' ');
    expect(problems).toMatch(/https/);
    expect(problems).toMatch(/localhost/);
    expect(
      webauthnConfigProblems(resolveWebauthnConfig({ WEB_ORIGIN: 'http://tracker.example.org' }), true).join(),
    ).toMatch(/https/);
  });

  it('refuses an rpID that is not the origin host or a parent of it', () => {
    for (const WEBAUTHN_RP_ID of ['other.org', 'ample.org', 'sub.tracker.example.org']) {
      expect(webauthnConfigProblems(resolve({ WEBAUTHN_RP_ID }), true).join()).toMatch(/WEBAUTHN_RP_ID/);
    }
  });

  it('refuses an origin with a path', () => {
    expect(
      webauthnConfigProblems(resolve({ WEBAUTHN_ORIGIN: 'https://tracker.example.org/app' }), true).join(),
    ).toMatch(/without a path/);
  });
});
