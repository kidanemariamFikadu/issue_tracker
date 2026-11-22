import { describe, expect, it } from 'vitest';
import type { Request } from 'express';
import { appLimiterKey, ipLimiterKey } from './context.js';

const req = (ip: string, key?: string) =>
  ({ ip, header: (n: string) => (n.toLowerCase() === 'x-app-key' ? key : undefined) }) as unknown as Request;

describe('embed rate-limit keys (NFR-9)', () => {
  it('keys the per-app bucket on app key and address, so a stranger cannot spend it', () => {
    expect(appLimiterKey(req('1.1.1.1', 'pk_victim'))).not.toBe(appLimiterKey(req('2.2.2.2', 'pk_victim')));
    expect(appLimiterKey(req('1.1.1.1', 'pk_a'))).not.toBe(appLimiterKey(req('1.1.1.1', 'pk_b')));
    expect(appLimiterKey(req('1.1.1.1', 'pk_a'))).toBe(appLimiterKey(req('1.1.1.1', 'pk_a')));
  });

  it('keys the first limiter on the address alone, whatever key is sent', () => {
    expect(ipLimiterKey(req('1.1.1.1', 'pk_a'))).toBe(ipLimiterKey(req('1.1.1.1', 'pk_b')));
  });
});
