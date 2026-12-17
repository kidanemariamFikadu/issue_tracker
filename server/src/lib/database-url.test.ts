import { describe, expect, it } from 'vitest';
import {
  databaseUrlWarnings,
  describeTarget,
  isLocalHost,
  libpqEnv,
  parseDatabaseUrl,
  redactDatabaseUrl,
  scrubPassword,
} from './database-url.js';
import { productionConfigWarnings } from './secrets-check.js';

const URL1 = 'postgresql://app:S3cret%2Fpw@db.example.org:6432/tracker?schema=public&sslmode=require';

describe('parseDatabaseUrl', () => {
  it('reads host, port, database and user, decoding the password only internally', () => {
    const r = parseDatabaseUrl(URL1);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.target).toMatchObject({ host: 'db.example.org', port: 6432, database: 'tracker', user: 'app', sslmode: 'require' });
    expect(r.target.password).toBe('S3cret/pw');
    expect(describeTarget(r.target)).toBe('db.example.org:6432/tracker');
  });
  it('defaults the port and accepts postgres://', () => {
    const r = parseDatabaseUrl('postgres://u:p@host/d');
    expect(r.ok && r.target.port).toBe(5432);
  });
  it('brackets an IPv6 host when describing it', () => {
    const r = parseDatabaseUrl('postgresql://u:p@[::1]:5432/d');
    expect(r.ok && describeTarget(r.target)).toBe('[::1]:5432/d');
  });
  it.each([
    ['', 'empty'],
    ['not a url', 'valid URL'],
    ['mysql://u:p@h/d', 'postgresql://'],
    ['postgresql://u:p@h:99999/d', 'valid URL'],
    ['postgresql://u:p@h/', 'database name'],
  ])('rejects %j', (input, word) => {
    const r = parseDatabaseUrl(input);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toContain(word);
      expect(r.reason).not.toContain('p@h');
    }
  });
});

describe('redaction', () => {
  it('hides the password and secret-like parameters, keeps the rest', () => {
    const out = redactDatabaseUrl(`${URL1}&sslpassword=hunter2`);
    expect(out).not.toContain('S3cret');
    expect(out).not.toContain('hunter2');
    expect(out).toContain('app:***@db.example.org:6432');
    expect(out).toContain('sslmode=require');
  });
  it('does not echo an unreadable URL', () => {
    expect(redactDatabaseUrl('garbage with pw')).toBe('(unreadable DATABASE_URL)');
  });
  it('scrubs the raw and the encoded password from other text', () => {
    const text = 'failed for S3cret/pw and S3cret%2Fpw';
    expect(scrubPassword(text, URL1)).toBe('failed for *** and ***');
  });
});

describe('isLocalHost', () => {
  it.each(['localhost', '127.0.0.1', '127.1.2.3', '::1', 'db', '/var/run/postgresql'])('%s is local', (h) => {
    expect(isLocalHost(h)).toBe(true);
  });
  it.each(['db.example.org', '10.0.0.5', '192.168.1.2', 'host.docker.internal', 'database'])('%s is remote', (h) => {
    expect(isLocalHost(h)).toBe(false);
  });
});

describe('databaseUrlWarnings', () => {
  const warn = (u: string) => databaseUrlWarnings(u);
  it('is quiet for the bundled database and for a required-TLS remote one', () => {
    expect(warn('postgresql://u:p@db:5432/d?schema=public')).toEqual([]);
    expect(warn('postgresql://u:p@db.example.org:5432/d?sslmode=require')).toEqual([]);
    expect(warn('postgresql://u:p@db.example.org:5432/d?sslaccept=strict&sslcert=/certs/db-ca.crt&sslmode=require')).toEqual([]);
  });
  it('warns when a remote host has no sslmode, or prefer, or disable', () => {
    expect(warn('postgresql://u:p@db.example.org/d')).toHaveLength(1);
    expect(warn('postgresql://u:p@db.example.org/d?sslmode=prefer')).toHaveLength(1);
    expect(warn('postgresql://u:p@10.0.0.5/d?sslmode=disable')[0]).toContain('unencrypted');
  });
  it('warns that verify-full does not verify with this Prisma unless sslaccept=strict', () => {
    expect(warn('postgresql://u:p@h.example.org/d?sslmode=verify-full')[0]).toContain('sslaccept=strict');
    expect(warn('postgresql://u:p@h.example.org/d?sslmode=verify-full&sslaccept=strict')).toEqual([]);
  });
  it('never contains the password and names host and port', () => {
    const [w] = warn('postgresql://u:TopSecretPw@db.example.org:6543/d');
    expect(w).toContain('db.example.org:6543/d');
    expect(w).not.toContain('TopSecretPw');
  });
  it('reports an unreadable URL without echoing it', () => {
    const [w] = warn('postgresql://u:pw@h:99999/d');
    expect(w).toContain('valid URL');
    expect(w).not.toContain('pw@');
  });
  it('is exposed through the production config checks', () => {
    expect(productionConfigWarnings({ DATABASE_URL: 'postgresql://u:p@db.example.org/d' })).toHaveLength(1);
    expect(productionConfigWarnings({})).toHaveLength(1);
  });
});

describe('libpqEnv', () => {
  const env = (u: string) => {
    const p = parseDatabaseUrl(u);
    if (!p.ok) throw new Error('bad url');
    return libpqEnv(p.target);
  };
  it('maps the parts and drops the Prisma-only parameters', () => {
    expect(env('postgresql://app:p%40ss@db.example.org:6432/tracker?schema=public&sslmode=require')).toEqual({
      PGHOST: 'db.example.org', PGPORT: '6432', PGDATABASE: 'tracker', PGUSER: 'app', PGPASSWORD: 'p@ss', PGSSLMODE: 'require',
    });
  });
  it('turns sslaccept=strict plus sslcert into verify-full with the mounted CA', () => {
    const e = env('postgresql://a:b@h/d?sslaccept=strict&sslcert=/certs/db-ca.crt');
    expect(e.PGSSLMODE).toBe('verify-full');
    expect(e.PGSSLROOTCERT).toBe('/certs/db-ca.crt');
  });
  it('maps disable and a missing sslmode', () => {
    expect(env('postgresql://a:b@h/d?sslmode=disable').PGSSLMODE).toBe('disable');
    expect(env('postgresql://a:b@h/d').PGSSLMODE).toBe('prefer');
  });
});
