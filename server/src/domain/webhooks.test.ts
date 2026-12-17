import { describe, expect, it } from 'vitest';
import {
  MAX_DELIVERY_AGE_MS,
  PREVIOUS_SIGNATURE_HEADER,
  SIGNATURE_HEADER,
  signatureHeaders,
  RETRY_SCHEDULE_MINUTES,
  signWebhook,
  verifyWebhook,
  webhookAllowed,
} from './webhooks.js';

/** FR-12.10 - the signature a receiving app checks, and the retry window. */

const SECRET = 'sk_0123456789abcdef0123456789abcdef';
const BODY = JSON.stringify({ event: 'issue.resolved', issueNumber: 'IR-00042' });
const TS = '1763200000';

describe('signWebhook', () => {
  it('is a 64-character hex digest', () => {
    expect(signWebhook(SECRET, TS, BODY)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('is stable for the same inputs', () => {
    expect(signWebhook(SECRET, TS, BODY)).toBe(signWebhook(SECRET, TS, BODY));
  });

  it('changes when the body changes', () => {
    expect(signWebhook(SECRET, TS, BODY)).not.toBe(
      signWebhook(SECRET, TS, BODY.replace('42', '43')),
    );
  });

  /**
   * The timestamp is inside the signed material, so a captured request cannot
   * be replayed later under a fresh timestamp.
   */
  it('changes when only the timestamp changes', () => {
    expect(signWebhook(SECRET, TS, BODY)).not.toBe(signWebhook(SECRET, '1763200001', BODY));
  });

  it('changes when the secret changes', () => {
    expect(signWebhook(SECRET, TS, BODY)).not.toBe(signWebhook(`${SECRET}x`, TS, BODY));
  });
});

describe('verifyWebhook', () => {
  it('accepts a signature it produced', () => {
    expect(verifyWebhook(SECRET, TS, BODY, signWebhook(SECRET, TS, BODY))).toBe(true);
  });

  it('rejects a tampered body', () => {
    const signature = signWebhook(SECRET, TS, BODY);
    expect(verifyWebhook(SECRET, TS, `${BODY} `, signature)).toBe(false);
  });

  it('rejects a replay under a different timestamp', () => {
    const signature = signWebhook(SECRET, TS, BODY);
    expect(verifyWebhook(SECRET, '1763209999', BODY, signature)).toBe(false);
  });

  it('rejects the wrong secret', () => {
    const signature = signWebhook(SECRET, TS, BODY);
    expect(verifyWebhook('sk_wrong', TS, BODY, signature)).toBe(false);
  });

  it('rejects a signature of the wrong length without throwing', () => {
    expect(verifyWebhook(SECRET, TS, BODY, 'abc')).toBe(false);
    expect(verifyWebhook(SECRET, TS, BODY, '')).toBe(false);
  });
});

describe('the retry schedule', () => {
  it('backs off rather than hammering a failing endpoint', () => {
    for (let i = 1; i < RETRY_SCHEDULE_MINUTES.length; i += 1) {
      expect(RETRY_SCHEDULE_MINUTES[i]!).toBeGreaterThan(RETRY_SCHEDULE_MINUTES[i - 1]!);
    }
  });

  it('starts quickly, for the common case of a brief blip', () => {
    expect(RETRY_SCHEDULE_MINUTES[0]).toBeLessThanOrEqual(5);
  });

  /** FR-12.10 - "retried with increasing delays for up to 24 hours". */
  it('spans about 24 hours in total', () => {
    const totalMs = RETRY_SCHEDULE_MINUTES.reduce((sum, m) => sum + m, 0) * 60_000;
    expect(totalMs).toBeGreaterThanOrEqual(MAX_DELIVERY_AGE_MS);
    expect(MAX_DELIVERY_AGE_MS).toBe(24 * 60 * 60 * 1000);
  });

  it('gives up rather than retrying forever', () => {
    expect(RETRY_SCHEDULE_MINUTES.length).toBeLessThan(20);
  });
});

describe('webhookAllowed (FR-12.10)', () => {
  const base = {
    source: 'embed',
    issueApplicationId: 1,
    reporterApplicationId: 1,
    externalReporterId: 'r1',
    actorExternalReporterId: null,
  };

  it('tells the app a module-filed issue came from', () => {
    expect(webhookAllowed(base)).toBe(true);
  });

  it("never tells an application other than the reporter's own", () => {
    expect(webhookAllowed({ ...base, issueApplicationId: 2 })).toBe(false);
  });

  it('has nobody to tell about a staff-filed issue', () => {
    expect(webhookAllowed({ ...base, source: 'staff' })).toBe(false);
    expect(webhookAllowed({ ...base, externalReporterId: null, reporterApplicationId: null })).toBe(false);
  });

  it('does not tell the app what its own user just did', () => {
    expect(webhookAllowed({ ...base, actorExternalReporterId: 'r1' })).toBe(false);
    expect(webhookAllowed({ ...base, actorExternalReporterId: 'r2' })).toBe(true);
  });
});

describe('FR-12.1 - signatures during a secret rotation', () => {
  const NEW = 'sk_new_new_new_new_new_new_new_new_';
  const now = new Date('2026-12-17T10:00:00Z');
  const later = new Date('2026-12-18T10:00:00Z');

  it('signs with the current secret alone when nothing was rotated', () => {
    const h = signatureHeaders({ current: NEW }, TS, BODY, now);
    expect(Object.keys(h)).toEqual([SIGNATURE_HEADER]);
    expect(h[SIGNATURE_HEADER]).toBe(signWebhook(NEW, TS, BODY));
  });

  it('adds a signature made with the previous secret while the overlap lasts', () => {
    const h = signatureHeaders({ current: NEW, previous: SECRET, previousExpiresAt: later }, TS, BODY, now);
    expect(h[SIGNATURE_HEADER]).toBe(signWebhook(NEW, TS, BODY));
    expect(h[PREVIOUS_SIGNATURE_HEADER]).toBe(signWebhook(SECRET, TS, BODY));
  });

  it('stops sending it once the overlap has ended', () => {
    const h = signatureHeaders({ current: NEW, previous: SECRET, previousExpiresAt: now }, TS, BODY, later);
    expect(h[PREVIOUS_SIGNATURE_HEADER]).toBeUndefined();
  });
});
