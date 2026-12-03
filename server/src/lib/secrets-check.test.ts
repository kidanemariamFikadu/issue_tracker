import { describe, expect, it } from 'vitest';
import { productionSecretProblems } from './secrets-check.js';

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
