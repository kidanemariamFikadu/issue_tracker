import { describe, expect, it } from 'vitest';
import { composeIncidentEmail } from './incident-mail.js';

const fields = {
  id: '3f0c2a52-0000-4000-8000-000000000001',
  number: 'INC-00042',
  class: 'security' as const,
  severity: 'sev1' as const,
  status: 'investigating' as const,
};

/** Everything an incident holds that must never leave in an email (FR-13.19). */
const secrets = {
  title: 'SECRET-TITLE',
  description: 'SECRET-DESCRIPTION',
  resolutionSummary: 'SECRET-SUMMARY',
  region: 'SECRET-REGION',
  location: 'SECRET-LOCATION',
  details: { discovered: 'SECRET-DETAILS' },
  reporter: { name: 'SECRET-REPORTER', email: 'SECRET-EMAIL@example.test' },
  lead: { name: 'SECRET-LEAD' },
  people: [{ name: 'SECRET-PERSON', contact: 'SECRET-PHONE' }],
  attachments: [{ originalName: 'SECRET-FILE.png' }],
  // FR-13.20 - per-audience records and the audiences still outstanding.
  externalNotices: [
    { audience: 'SECRET-AUDIENCE', recipient: 'SECRET-RECIPIENT', reference: 'SECRET-REFERENCE', noneReason: 'SECRET-REASON' },
  ],
  outstandingAudiences: ['SECRET-OUTSTANDING'],
};

const KINDS = ['reported', 'raised', 'status', 'lead', 'external_reminder', 'external_overdue'];

describe('composeIncidentEmail', () => {
  it('carries only the number, class, severity, status, a fixed line and the link', () => {
    const mail = composeIncidentEmail(fields, 'reported', 'https://tracker.example.org/');
    expect(mail.subject).toBe('INC-00042: SEV1 Critical - Security incident');
    expect(mail.text).toBe(
      [
        'A serious incident has been reported.',
        '',
        'Incident: INC-00042',
        'Class: Security',
        'Severity: SEV1 Critical',
        'Status: Investigating',
        '',
        'Sign in to see it:',
        `https://tracker.example.org/incidents/${fields.id}`,
        '',
      ].join('\n'),
    );
  });

  it.each(KINDS)('leaks nothing else for %s, even when handed a whole record', (kind) => {
    const mail = composeIncidentEmail({ ...fields, ...secrets }, kind, 'https://tracker.example.org');
    expect(`${mail.subject}\n${mail.text}`).not.toContain('SECRET');
    // Identical to what the bare fields produce: no other property is read.
    expect(mail).toEqual(composeIncidentEmail(fields, kind, 'https://tracker.example.org'));
  });

  it('gives each kind its own line and never echoes an unknown one', () => {
    const lines = KINDS.map((k) => composeIncidentEmail(fields, k, 'https://x.test').text.split('\n')[0]);
    expect(new Set(lines).size).toBe(KINDS.length);
    const unknown = composeIncidentEmail(fields, 'toString', 'https://x.test').text;
    expect(unknown.split('\n')[0]).toBe('This incident has an update.');
  });
});
