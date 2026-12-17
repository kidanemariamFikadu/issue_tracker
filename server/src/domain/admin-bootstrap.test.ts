import { describe, expect, it } from 'vitest';
import { buildSetupLink, normaliseEmail, parseArgs, planBootstrap, validateInput } from './admin-bootstrap.js';

describe('parseArgs', () => {
  it('reads flags in both spellings', () => {
    expect(parseArgs(['--email', 'a@b.org', '--name=Ada Lovelace'])).toEqual({
      ok: true, email: 'a@b.org', name: 'Ada Lovelace', reissue: false, fromEnv: false,
    });
    expect(parseArgs(['--reissue', '--from-env'])).toMatchObject({ ok: true, reissue: true, fromEnv: true });
  });
  it('refuses unknown or valueless flags, including a password', () => {
    expect(parseArgs(['--password', 'x']).ok).toBe(false);
    expect(parseArgs(['--email']).ok).toBe(false);
    expect(parseArgs(['--email', '--name', 'x']).ok).toBe(false);
  });
});

describe('validateInput', () => {
  it('normalises case and whitespace', () => {
    const r = validateInput({ email: '  Ada@Example.ORG ', name: '  Ada   Lovelace ' });
    expect(r).toEqual({ problems: [], email: 'ada@example.org', name: 'Ada Lovelace' });
    expect(normaliseEmail(' X@Y.Z ')).toBe('x@y.z');
  });
  it('reports a bad address and a missing name', () => {
    expect(validateInput({ email: 'nope', name: '' }).problems).toHaveLength(2);
    expect(validateInput({ email: 'a b@c.org', name: 'x' }).problems).toHaveLength(1);
  });
});

describe('planBootstrap', () => {
  const input = { name: 'Ada', email: 'ada@example.org', reissue: false };
  it('creates when there is no active admin', () => {
    expect(planBootstrap({ activeAdmins: [], emailOwner: null }, input)).toEqual({ action: 'create' });
  });
  it('refuses when an active admin exists', () => {
    const plan = planBootstrap({ activeAdmins: [{ email: 'x@y.org', hasPassword: true }], emailOwner: null }, input);
    expect(plan.action).toBe('refuse');
  });
  it('hints at --reissue when an admin has never set a password', () => {
    const plan = planBootstrap({ activeAdmins: [{ email: 'x@y.org', hasPassword: false }], emailOwner: null }, input);
    expect(plan).toMatchObject({ action: 'refuse' });
    expect((plan as { message: string }).message).toContain('--reissue');
  });
  it('refuses an address that belongs to a non-admin account', () => {
    const plan = planBootstrap({ activeAdmins: [], emailOwner: { role: 'user', status: 'active', hasPassword: true } }, input);
    expect(plan.action).toBe('refuse');
  });
  it('reissues only for an admin with no password yet', () => {
    const re = { ...input, reissue: true };
    expect(planBootstrap({ activeAdmins: [{ email: input.email, hasPassword: false }], emailOwner: null }, re))
      .toEqual({ action: 'reissue', email: input.email });
    expect(planBootstrap({ activeAdmins: [{ email: input.email, hasPassword: true }], emailOwner: null }, re).action).toBe('refuse');
    expect(planBootstrap({ activeAdmins: [], emailOwner: null }, re).action).toBe('refuse');
  });
});

describe('buildSetupLink', () => {
  it('joins the public URL and the token without a double slash', () => {
    expect(buildSetupLink('https://t.example.org/', 'abc')).toBe('https://t.example.org/invite/abc');
    expect(buildSetupLink('https://t.example.org', 'abc')).toBe('https://t.example.org/invite/abc');
  });
});
