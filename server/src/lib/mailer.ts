import nodemailer from 'nodemailer';
import { env } from '../env.js';

/**
 * FR-13.19 and NFR-10 - the only connection to a mail server. It is always
 * encrypted (TLS from the first byte on port 465, otherwise STARTTLS, which is
 * required rather than hoped for) and the server's certificate is always
 * checked. Nothing here logs, and nothing it reports carries a credential.
 */

export type MailMessage = { to: string; subject: string; text: string };
export type SendMail = (message: MailMessage) => Promise<void>;

export type SmtpSettings = {
  SMTP_HOST?: string | undefined;
  SMTP_PORT: number;
  SMTP_USER?: string | undefined;
  SMTP_PASSWORD?: string | undefined;
  SMTP_FROM?: string | undefined;
};

const IMPLICIT_TLS_PORT = 465;

/** Null when mail is not configured: it needs at least a host and a sender. */
export function smtpOptions(settings: SmtpSettings) {
  if (!settings.SMTP_HOST || !settings.SMTP_FROM) return null;
  const implicit = settings.SMTP_PORT === IMPLICIT_TLS_PORT;
  return {
    host: settings.SMTP_HOST,
    port: settings.SMTP_PORT,
    secure: implicit,
    requireTLS: !implicit,
    tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2' as const },
    ...(settings.SMTP_USER
      ? { auth: { user: settings.SMTP_USER, pass: settings.SMTP_PASSWORD ?? '' } }
      : {}),
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 30_000,
    logger: false,
    debug: false,
    disableFileAccess: true,
    disableUrlAccess: true,
  };
}

export function createMailer(settings: SmtpSettings = env): SendMail | null {
  const options = smtpOptions(settings);
  if (!options) return null;
  const transport = nodemailer.createTransport(options);
  const from = settings.SMTP_FROM!;
  return async ({ to, subject, text }) => {
    await transport.sendMail({ from, to, subject, text });
  };
}

const FAILURES: Record<string, string> = {
  EAUTH: 'Sign-in to the mail server failed',
  ECONNECTION: 'Could not connect to the mail server',
  ESOCKET: 'The secure connection to the mail server failed',
  ETLS: 'The mail server did not accept an encrypted connection',
  ETIMEDOUT: 'The mail server did not answer in time',
  EDNS: 'The mail server name could not be found',
  EENVELOPE: 'The mail server refused the sender or recipient',
  EMESSAGE: 'The mail server refused the message',
};

/**
 * A short reason that is safe to store and show to admins. Built from the error
 * codes only: a server reply or a library message may echo a user name, an
 * address or other detail of the sign-in.
 */
export function describeMailError(error: unknown): string {
  const { code, responseCode } = (error ?? {}) as { code?: unknown; responseCode?: unknown };
  const known = typeof code === 'string' && /^[A-Z_]{1,30}$/.test(code) ? code : null;
  const detail = [known, typeof responseCode === 'number' ? responseCode : null]
    .filter((part) => part !== null)
    .join(' ');
  const summary = (known && FAILURES[known]) || 'Sending failed';
  return detail ? `${summary} (${detail})` : summary;
}
