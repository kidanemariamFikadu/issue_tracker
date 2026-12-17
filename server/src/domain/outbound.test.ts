import { describe, expect, it } from 'vitest';
import { productionSecretProblems } from '../lib/secrets-check.js';
import { assertSafeWebhookUrl, checkWebhookUrlShape, isBlockedAddress } from './outbound.js';

const publicDns = async () => ['93.184.216.34'];

describe('which addresses the server may call', () => {
  it('blocks private, loopback, link-local, metadata and reserved ranges', () => {
    for (const ip of [
      '127.0.0.1',
      '10.0.0.5',
      '172.16.0.1',
      '172.31.255.255',
      '192.168.1.1',
      '169.254.169.254', // cloud metadata
      '100.64.0.1',
      '0.0.0.0',
      '224.0.0.1',
      '::1',
      '::',
      'fc00::1',
      'fd12:3456::1',
      'fe80::1',
      '::ffff:127.0.0.1', // IPv4 inside IPv6
      '::ffff:10.1.2.3',
      '64:ff9b::192.168.0.1',
      '[::1]',
    ]) {
      expect(isBlockedAddress(ip), ip).toBe(true);
    }
  });

  it('allows ordinary public addresses', () => {
    for (const ip of ['93.184.216.34', '8.8.8.8', '172.32.0.1', '2606:4700:4700::1111']) {
      expect(isBlockedAddress(ip), ip).toBe(false);
    }
  });

  it('refuses something that is not an address', () => {
    expect(isBlockedAddress('example.com')).toBe(true);
    expect(isBlockedAddress('')).toBe(true);
  });
});

describe('webhook URL shape', () => {
  it('needs https and no credentials', () => {
    expect(() => checkWebhookUrlShape('http://hooks.example.com/x')).toThrow(/https/);
    expect(() => checkWebhookUrlShape('ftp://hooks.example.com/x')).toThrow(/https/);
    expect(() => checkWebhookUrlShape('https://user:pw@hooks.example.com/x')).toThrow(/user name/);
    expect(() => checkWebhookUrlShape('not a url')).toThrow(/valid/);
    expect(checkWebhookUrlShape('https://hooks.example.com/x?a=1').hostname).toBe('hooks.example.com');
  });

  it('refuses internal names and literal internal addresses', () => {
    for (const url of [
      'https://localhost/x',
      'https://api.internal/x',
      'https://printer.local/x',
      'https://intranet/x', // single label
      'https://127.0.0.1/x',
      'https://169.254.169.254/latest/meta-data',
      'https://[::1]/x',
      'https://2130706433/x', // 127.0.0.1 written as one number
      'https://0x7f.0.0.1/x', // and in hex
    ]) {
      expect(() => checkWebhookUrlShape(url), url).toThrow();
    }
  });

  it('lets a receiver on this machine be used outside production only', () => {
    expect(checkWebhookUrlShape('http://localhost:9000/hook', { allowLocal: true }).port).toBe('9000');
    expect(checkWebhookUrlShape('http://127.0.0.1:9000/hook', { allowLocal: true }).hostname).toBe('127.0.0.1');
    expect(() => checkWebhookUrlShape('http://localhost:9000/hook', { allowLocal: false })).toThrow();
    // Even in development a private address that is not this machine stays refused.
    expect(() => checkWebhookUrlShape('https://10.0.0.5/hook', { allowLocal: true })).toThrow();
  });
});

describe('webhook URL after DNS', () => {
  it('accepts a name that resolves to public addresses only', async () => {
    await expect(
      assertSafeWebhookUrl('https://hooks.example.com/x', { resolve: publicDns }),
    ).resolves.toBeInstanceOf(URL);
  });

  it('refuses a public-looking name that resolves inside the network', async () => {
    await expect(
      assertSafeWebhookUrl('https://hooks.example.com/x', { resolve: async () => ['10.0.0.8'] }),
    ).rejects.toThrow(/public address/);
  });

  it('refuses when even one of several answers is internal (DNS rebinding mix)', async () => {
    await expect(
      assertSafeWebhookUrl('https://hooks.example.com/x', {
        resolve: async () => ['93.184.216.34', '169.254.169.254'],
      }),
    ).rejects.toThrow(/public address/);
  });

  it('refuses a name that does not resolve', async () => {
    await expect(
      assertSafeWebhookUrl('https://nope.example.com/x', {
        resolve: async () => {
          throw new Error('ENOTFOUND');
        },
      }),
    ).rejects.toThrow(/could not be found/);
    await expect(
      assertSafeWebhookUrl('https://nope.example.com/x', { resolve: async () => [] }),
    ).rejects.toThrow(/could not be found/);
  });
});

describe('production secrets', () => {
  const good = {
    JWT_SECRET: 'k3Jx9vQm2LpRt7YbN4wZs8HdGf6UcA1e',
    INTEGRATION_SECRET_KEY: '9f2c5bde3a3e4b6e9b832a2f0d2e9c119f2c5bde3a3e4b6e9b832a2f0d2e9c11',
  };

  it('accepts real values', () => {
    expect(productionSecretProblems(good)).toEqual([]);
  });

  it('refuses the development defaults and the .env.example placeholders', () => {
    expect(productionSecretProblems({ ...good, INTEGRATION_SECRET_KEY: '0'.repeat(64) })).toHaveLength(1);
    expect(productionSecretProblems({ ...good, INTEGRATION_SECRET_KEY: 'a'.repeat(64) })).toHaveLength(1);
    expect(productionSecretProblems({ ...good, JWT_SECRET: 'change-me-to-a-32-byte-hex-string' }).join()).toMatch(
      /placeholder/,
    );
  });

  it('refuses a short or reused JWT secret', () => {
    expect(productionSecretProblems({ ...good, JWT_SECRET: 'tooshort1234567' }).join()).toMatch(/32/);
    expect(productionSecretProblems({ ...good, JWT_SECRET: good.INTEGRATION_SECRET_KEY }).join()).toMatch(
      /different/,
    );
  });
});

describe('IPv6 forms that carry an IPv4 address (SSRF)', () => {
  const blockedForms = {
    'NAT64, dotted': '64:ff9b::10.0.0.1',
    'NAT64, hex (what a URL parser produces)': '64:ff9b::a00:1',
    'NAT64, bracketed hex': '[64:ff9b::a00:1]',
    'NAT64, expanded': '0064:ff9b:0000:0000:0000:0000:c0a8:0001',
    'NAT64 to metadata': '64:ff9b::a9fe:a9fe',
    'NAT64 local-use prefix': '64:ff9b:1::1',
    'IPv4-mapped, hex': '::ffff:a00:1',
    'IPv4-mapped, dotted': '::ffff:192.168.0.1',
    'IPv4-compatible': '::10.0.0.1',
    '6to4 of 10.0.0.1': '2002:a00:1::1',
    '6to4 of loopback': '2002:7f00:1::',
    'Teredo, private server': '2001:0:a00:1:0:0:0:0',
    'Teredo, private client (bits flipped), public server': '2001:0:5db8:d822:0:0:f5ff:fffe',
  };
  for (const [name, ip] of Object.entries(blockedForms)) {
    it(`blocks ${name}`, () => expect(isBlockedAddress(ip), ip).toBe(true));
  }

  it('also blocks them as the host of a webhook URL', () => {
    expect(() => checkWebhookUrlShape('https://[64:ff9b::10.0.0.1]/x')).toThrow(/public address/);
    expect(() => checkWebhookUrlShape('https://[2002:a00:1::1]/x')).toThrow(/public address/);
  });

  it('allows the same forms when they carry a public IPv4 address', () => {
    for (const ip of ['64:ff9b::5db8:d822', '::ffff:5db8:d822', '2002:5db8:d822::1', '::ffff:93.184.216.34']) {
      expect(isBlockedAddress(ip), ip).toBe(false);
    }
  });
});
