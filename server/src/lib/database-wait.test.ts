import { describe, expect, it } from 'vitest';
import { classifyFailure, failureReport, waitFor } from './database-wait.js';

const fakeClock = () => {
  let t = 0;
  return { now: () => t, sleep: async (ms: number) => void (t += ms) };
};
const prismaError = (errorCode: string) => Object.assign(new Error('boom'), { errorCode });

describe('classifyFailure', () => {
  it('knows retryable and permanent Prisma codes, on either error class', () => {
    expect(classifyFailure(prismaError('P1001'))).toMatchObject({ code: 'P1001', permanent: false });
    expect(classifyFailure({ code: 'P1000' })).toMatchObject({ code: 'P1000', permanent: true });
    expect(classifyFailure(prismaError('P1003')).permanent).toBe(true);
    expect(classifyFailure(prismaError('P1011')).permanent).toBe(true);
  });
  it('reads the message when Prisma leaves the code empty', () => {
    expect(classifyFailure(new Error("Can't reach database server at `h:5432`"))).toMatchObject({ code: 'P1001', permanent: false });
    expect(classifyFailure(new Error('Authentication failed against database server at `h`, the provided database credentials for `u` are not valid.'))).toMatchObject({ code: 'P1000', permanent: true });
    expect(classifyFailure(new Error('Database `nope` does not exist on the database server at `h:5432`.'))).toMatchObject({ code: 'P1003', permanent: true });
    expect(classifyFailure(new Error('Error opening a TLS connection: certificate verify failed')).code).toBe('P1011');
  });
  it('treats driver TLS text as permanent and anything else as retryable', () => {
    expect(classifyFailure(new Error('Error opening a TLS connection: certificate verify failed')).permanent).toBe(true);
    expect(classifyFailure(new Error('something else')).permanent).toBe(false);
  });
});

describe('waitFor', () => {
  it('returns at once on success', async () => {
    const c = fakeClock();
    const r = await waitFor(async () => 1, { totalMs: 60_000, intervalMs: 2000 }, c);
    expect(r).toMatchObject({ ok: true, attempts: 1 });
  });
  it('retries until the database comes up', async () => {
    const c = fakeClock();
    let n = 0;
    const r = await waitFor(async () => { if (++n < 4) throw prismaError('P1001'); }, { totalMs: 60_000, intervalMs: 2000 }, c);
    expect(r).toMatchObject({ ok: true, attempts: 4, elapsedMs: 6000 });
  });
  it('gives up after the bounded time with the last failure', async () => {
    const c = fakeClock();
    const r = await waitFor(async () => { throw prismaError('P1001'); }, { totalMs: 60_000, intervalMs: 2000 }, c);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.elapsedMs).toBeLessThanOrEqual(60_000);
      expect(r.attempts).toBe(31);
      expect(r.failure.code).toBe('P1001');
    }
  });
  it('does not retry a permanent failure', async () => {
    const c = fakeClock();
    const r = await waitFor(async () => { throw prismaError('P1000'); }, { totalMs: 60_000, intervalMs: 2000 }, c);
    expect(r).toMatchObject({ ok: false, attempts: 1 });
  });
});

describe('failureReport', () => {
  it('names host, port and database but never the password', () => {
    const url = 'postgresql://app:TopSecretPw@db.example.org:5432/tracker?sslmode=require';
    const lines = failureReport({ ok: false, attempts: 31, elapsedMs: 60_000, failure: classifyFailure(prismaError('P1001')) }, url);
    const text = lines.join('\n');
    expect(text).toContain('db.example.org:5432/tracker');
    expect(text).toContain('60s');
    expect(text).not.toContain('TopSecretPw');
  });
});
