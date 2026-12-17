import { describe, expect, it } from 'vitest';
import type { Request } from 'express';
import { appLimiterKey, ipLimiterKey } from './context.js';

const req = (ip: string, key?: string, embedKey?: string) =>
  ({
    ip,
    header: (n: string) => (n.toLowerCase() === 'x-app-key' ? key : undefined),
    ...(embedKey ? { embed: { integration: { publicKey: embedKey } } } : {}),
  }) as unknown as Request;

describe('embed rate-limit keys (NFR-9)', () => {
  it('keys the per-app bucket on the app alone, so the cap is per app whatever the address', () => {
    expect(appLimiterKey(req('1.1.1.1', 'pk_a', 'pk_a'))).toBe(appLimiterKey(req('2.2.2.2', 'pk_a', 'pk_a')));
    expect(appLimiterKey(req('1.1.1.1', 'pk_a', 'pk_a'))).not.toBe(appLimiterKey(req('1.1.1.1', 'pk_b', 'pk_b')));
  });

  it('keys the address limiter on the address alone, whatever key is sent', () => {
    expect(ipLimiterKey(req('1.1.1.1', 'pk_a'))).toBe(ipLimiterKey(req('1.1.1.1', 'pk_b')));
    expect(ipLimiterKey(req('1.1.1.1'))).not.toBe(ipLimiterKey(req('2.2.2.2')));
  });
});
