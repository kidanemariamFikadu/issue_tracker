import { describe, expect, it } from 'vitest';
import jwt from 'jsonwebtoken';
import {
  MAX_TOKEN_LIFETIME_SECONDS,
  decryptSecret,
  encryptSecret,
  generatePublicKey,
  generateSecretKey,
  normaliseOrigin,
  originAllowed,
  signIdentityToken,
  verifyIdentityToken,
} from './integrations.js';
import { AppError } from '../lib/errors.js';

/** FR-12.1 / FR-12.2 - keys, secret storage and identity tokens. */

const PUBLIC_KEY = generatePublicKey();
const SECRET = generateSecretKey();

const integration = (overrides: Partial<Parameters<typeof verifyIdentityToken>[1]> = {}) => ({
  publicKey: PUBLIC_KEY,
  secretEncrypted: encryptSecret(SECRET),
  previousSecretEncrypted: null,
  previousSecretExpiresAt: null,
  ...overrides,
});

const identity = { sub: 'lersha-user-1', name: 'Almaz Worku', email: 'almaz@example.com' };

describe('key generation', () => {
  it('prefixes the keys so they can be told apart at a glance', () => {
    expect(generatePublicKey()).toMatch(/^pk_[0-9a-f]{36}$/);
    expect(generateSecretKey()).toMatch(/^sk_[0-9a-f]{64}$/);
  });

  it('does not repeat itself', () => {
    const keys = new Set(Array.from({ length: 50 }, () => generatePublicKey()));
    expect(keys.size).toBe(50);
  });
});

describe('secret storage', () => {
  it('round-trips, because the tracker must verify signatures with it', () => {
    expect(decryptSecret(encryptSecret(SECRET))).toBe(SECRET);
  });

  it('produces a different ciphertext each time', () => {
    expect(encryptSecret(SECRET)).not.toBe(encryptSecret(SECRET));
  });

  it('refuses a tampered ciphertext rather than returning rubbish', () => {
    const stored = encryptSecret(SECRET);
    const [iv, tag, data] = stored.split('.');
    const flipped = Buffer.from(data!, 'base64url');
    flipped[0] = flipped[0]! ^ 0xff;
    expect(() => decryptSecret([iv, tag, flipped.toString('base64url')].join('.'))).toThrow();
  });

  it('rejects a malformed stored value', () => {
    expect(() => decryptSecret('not-a-secret')).toThrow(/malformed/i);
  });
});

describe('verifyIdentityToken', () => {
  it('accepts a token the app backend signed', () => {
    const token = signIdentityToken(SECRET, PUBLIC_KEY, identity);
    const result = verifyIdentityToken(token, integration());
    expect(result.externalUserId).toBe('lersha-user-1');
    expect(result.name).toBe('Almaz Worku');
    expect(result.email).toBe('almaz@example.com');
    expect(result.usedPreviousSecret).toBe(false);
  });

  it('rejects a token signed with the wrong secret', () => {
    const token = signIdentityToken(generateSecretKey(), PUBLIC_KEY, identity);
    expect(() => verifyIdentityToken(token, integration())).toThrow(AppError);
  });

  it('rejects a token meant for a different app', () => {
    const token = signIdentityToken(SECRET, generatePublicKey(), identity);
    expect(() => verifyIdentityToken(token, integration())).toThrow(/not valid for this app/i);
  });

  it('rejects an expired token', () => {
    const token = jwt.sign({ name: identity.name, email: identity.email }, SECRET, {
      algorithm: 'HS256',
      subject: identity.sub,
      audience: PUBLIC_KEY,
      expiresIn: -60,
    });
    expect(() => verifyIdentityToken(token, integration())).toThrow(AppError);
  });

  it('rejects a token valid for longer than an hour', () => {
    const token = signIdentityToken(
      SECRET,
      PUBLIC_KEY,
      identity,
      MAX_TOKEN_LIFETIME_SECONDS + 600,
    );
    expect(() => verifyIdentityToken(token, integration())).toThrow(/longer than an hour/i);
  });

  it('refuses an unsigned token', () => {
    const token = jwt.sign({ name: 'x' }, '', { algorithm: 'none' as jwt.Algorithm });
    expect(() => verifyIdentityToken(token, integration())).toThrow(AppError);
  });

  it('requires a user id and a name', () => {
    const noName = jwt.sign({ email: 'a@example.com' }, SECRET, {
      algorithm: 'HS256',
      subject: 'user-1',
      audience: PUBLIC_KEY,
      expiresIn: 300,
    });
    expect(() => verifyIdentityToken(noName, integration())).toThrow(/no name/i);
  });

  it('requires at least one of email and phone', () => {
    const neither = signIdentityToken(SECRET, PUBLIC_KEY, { sub: 'user-1', name: 'Almaz' });
    expect(() => verifyIdentityToken(neither, integration())).toThrow(
      /neither an email address nor a phone number/i,
    );
  });

  it('accepts a phone with no email', () => {
    const token = signIdentityToken(SECRET, PUBLIC_KEY, {
      sub: 'user-1',
      name: 'Getnet',
      phone: '+251911000000',
    });
    const result = verifyIdentityToken(token, integration());
    expect(result.phone).toBe('+251911000000');
    expect(result.email).toBeNull();
  });

  describe('claim hygiene', () => {
    const sign = (claims: Record<string, unknown>, extra: jwt.SignOptions = {}) =>
      jwt.sign(claims, SECRET, {
        algorithm: 'HS256',
        subject: 'user-1',
        audience: PUBLIC_KEY,
        expiresIn: 300,
        ...extra,
      });

    it('answers a non-string claim with a clean 401, not a crash', () => {
      for (const claims of [
        { name: { a: 1 }, email: 'a@example.com' },
        { name: 'Almaz', email: ['a@example.com'] },
        { name: 'Almaz', phone: 251911000000 },
      ]) {
        try {
          verifyIdentityToken(sign(claims), integration());
          expect.unreachable();
        } catch (e) {
          expect(e).toBeInstanceOf(AppError);
          expect((e as AppError).status).toBe(401);
        }
      }
    });

    it('caps claim lengths', () => {
      expect(() => verifyIdentityToken(sign({ name: 'n'.repeat(121), email: 'a@example.com' }), integration())).toThrow(AppError);
      expect(() => verifyIdentityToken(sign({ name: 'n', email: `${'e'.repeat(250)}@x.co` }), integration())).toThrow(AppError);
      expect(() => verifyIdentityToken(sign({ name: 'n', phone: '1'.repeat(41) }), integration())).toThrow(AppError);
      expect(() => verifyIdentityToken(sign({ name: 'n', email: 'a@example.com' }, { subject: 's'.repeat(201) }), integration())).toThrow(AppError);
      expect(verifyIdentityToken(sign({ name: 'n'.repeat(120), email: 'a@example.com' }), integration()).name).toHaveLength(120);
    });

    it('rejects an iat more than a minute in the future', () => {
      const now = new Date();
      const future = Math.floor(now.getTime() / 1000) + 600;
      const token = jwt.sign({ name: 'n', email: 'a@example.com', iat: future, exp: future + 300 }, SECRET, {
        algorithm: 'HS256',
        subject: 'user-1',
        audience: PUBLIC_KEY,
      });
      expect(() => verifyIdentityToken(token, integration(), now)).toThrow();
    });
  });

  describe('rotation (FR-12.1)', () => {
    const OLD = generateSecretKey();
    const NEW = generateSecretKey();

    const rotated = (expiresAt: Date | null) => ({
      publicKey: PUBLIC_KEY,
      secretEncrypted: encryptSecret(NEW),
      previousSecretEncrypted: encryptSecret(OLD),
      previousSecretExpiresAt: expiresAt,
    });

    it('accepts the new secret', () => {
      const token = signIdentityToken(NEW, PUBLIC_KEY, identity);
      expect(verifyIdentityToken(token, rotated(new Date(Date.now() + 3_600_000))).usedPreviousSecret)
        .toBe(false);
    });

    it('still accepts the old one inside the overlap', () => {
      const token = signIdentityToken(OLD, PUBLIC_KEY, identity);
      const result = verifyIdentityToken(token, rotated(new Date(Date.now() + 3_600_000)));
      expect(result.usedPreviousSecret).toBe(true);
    });

    it('stops accepting the old one once the overlap has passed', () => {
      const token = signIdentityToken(OLD, PUBLIC_KEY, identity);
      expect(() => verifyIdentityToken(token, rotated(new Date(Date.now() - 1000)))).toThrow(
        AppError,
      );
    });
  });
});

describe('allowed origins (FR-12.4)', () => {
  it('normalises away paths, queries and trailing slashes', () => {
    expect(normaliseOrigin('https://app.example.com/report?x=1')).toBe('https://app.example.com');
    expect(normaliseOrigin('  https://app.example.com/  ')).toBe('https://app.example.com');
  });

  it('keeps a non-default port, which is part of the origin', () => {
    expect(normaliseOrigin('https://app.example.com:8443')).toBe('https://app.example.com:8443');
  });

  it('insists on https, except for local development', () => {
    expect(() => normaliseOrigin('http://app.example.com')).toThrow(/must use https/i);
    expect(normaliseOrigin('http://localhost:5173')).toBe('http://localhost:5173');
  });

  it('accepts only http(s) URLs and never returns "null"', () => {
    for (const bad of ['javascript://localhost/%0aalert(1)', 'data://localhost/x', 'file://localhost/etc/passwd', 'ftp://localhost']) {
      expect(() => normaliseOrigin(bad)).toThrow(AppError);
    }
  });

  it('rejects nonsense', () => {
    expect(() => normaliseOrigin('app.example.com')).toThrow(/not a valid origin/i);
  });

  it('matches only exact origins', () => {
    const allowed = ['https://app.example.com'];
    expect(originAllowed('https://app.example.com', allowed)).toBe(true);
    expect(originAllowed('https://evil.example.com', allowed)).toBe(false);
    // A lookalike host must not pass.
    expect(originAllowed('https://app.example.com.evil.test', allowed)).toBe(false);
    expect(originAllowed(undefined, allowed)).toBe(false);
    expect(originAllowed('https://app.example.com', [])).toBe(false);
  });
});
