import { describe, expect, it } from 'vitest';
import { createMailer, describeMailError, smtpOptions } from './mailer.js';

const settings = {
  SMTP_HOST: 'smtp.example.org',
  SMTP_PORT: 587,
  SMTP_USER: 'tracker',
  SMTP_PASSWORD: 'hunter2-very-secret',
  SMTP_FROM: 'tracker@example.org',
};

describe('mail configuration', () => {
  it('is optional: without a host or a sender there is no mailer', () => {
    expect(createMailer({ SMTP_PORT: 587 })).toBeNull();
    expect(createMailer({ ...settings, SMTP_HOST: undefined })).toBeNull();
    expect(createMailer({ ...settings, SMTP_FROM: undefined })).toBeNull();
    expect(createMailer(settings)).toBeTypeOf('function');
  });

  it('requires STARTTLS with certificate checks (NFR-10)', () => {
    expect(smtpOptions(settings)).toMatchObject({
      secure: false,
      requireTLS: true,
      tls: { rejectUnauthorized: true },
    });
  });

  it('uses TLS from the start on port 465', () => {
    expect(smtpOptions({ ...settings, SMTP_PORT: 465 })).toMatchObject({
      secure: true,
      tls: { rejectUnauthorized: true },
    });
  });

  it('signs in only when a user is set', () => {
    expect(smtpOptions({ ...settings, SMTP_USER: undefined })).not.toHaveProperty('auth');
  });
});

describe('describeMailError', () => {
  it('reports codes and never the message, which may echo credentials', () => {
    const error = Object.assign(new Error('535 bad password hunter2-very-secret for tracker'), {
      code: 'EAUTH',
      responseCode: 535,
    });
    expect(describeMailError(error)).toBe('Sign-in to the mail server failed (EAUTH 535)');
    expect(describeMailError(new Error('hunter2-very-secret'))).toBe('Sending failed');
    expect(describeMailError(undefined)).toBe('Sending failed');
  });
});
