import crypto from 'node:crypto';
import { authenticator } from 'otplib';
import { describe, expect, it } from 'vitest';
import type { User } from '@prisma/client';
import { prisma } from '../../prisma.js';
import { hashToken } from '../../middleware/auth.js';
import { pruneExpiredSessions } from '../../commands/jobs.js';
import { api, makeUser, signIn, TEST_PASSWORD, type Agent } from '../../test/factories.js';
import { TestAuthenticator } from '../../test/webauthn.js';

/**
 * FR-10.1 / NFR-2 - passkeys as a second factor, through the real routes and the
 * real WebAuthn library, with a software authenticator (test/webauthn.ts).
 */

const SECRET = 'JBSWY3DPEHPK3PXP'; // the factory's authenticator secret for staff
const login = (email: string, extra: Record<string, unknown> = {}) =>
  api().post('/api/auth/login').send({ email, password: TEST_PASSWORD, ...extra });
const loginOptions = (email: string, password = TEST_PASSWORD) =>
  api().post('/api/auth/login/passkey-options').send({ email, password });

/** Registers a passkey through the routes; returns the verify response body. */
async function enrol(
  agent: Agent,
  device: TestAuthenticator,
  proof: Record<string, unknown> = {},
  name = 'My phone',
) {
  const options = await agent
    .post('/api/auth/passkeys/register/options')
    .send({ currentPassword: TEST_PASSWORD, ...proof })
    .expect(200);
  const verified = await agent
    .post('/api/auth/passkeys/register/verify')
    .send({ name, response: device.register(options.body.options) })
    .expect(201);
  return verified.body as { passkey: { id: string; name: string }; recoveryCodes?: string[] };
}

/** A user (no authenticator app) who has one passkey. */
async function userWithPasskey(role: 'user' | 'dev' | 'admin' = 'admin', device = new TestAuthenticator()) {
  const user = await makeUser({ role, twoFactor: false });
  const agent = await signIn(user);
  const enrolled = await enrol(agent, device);
  return { user, agent, device, enrolled };
}

/** A passkey assertion for a step-up challenge. */
async function stepUpProof(agent: Agent, device: TestAuthenticator) {
  const challenge = await agent.post('/api/auth/passkeys/challenge').send({}).expect(200);
  return { passkey: device.assert(challenge.body.options) };
}

async function signInWithPasskey(user: User, device: TestAuthenticator) {
  const options = await loginOptions(user.email).expect(200);
  return login(user.email, { passkey: device.assert(options.body.options) });
}

describe('registering a passkey', () => {
  it('enrols a half-enrolled admin, with recovery codes, and asks the phone to verify the user', async () => {
    const admin = await makeUser({ role: 'admin', twoFactor: false });
    const a = await signIn(admin);
    expect((await a.get('/api/auth/me').expect(200)).body.mustEnrollTwoFactor).toBe(true);

    await a.post('/api/auth/passkeys/register/options').send({ currentPassword: 'wrong' }).expect(422);
    const options = await a
      .post('/api/auth/passkeys/register/options')
      .send({ currentPassword: TEST_PASSWORD })
      .expect(200);
    const o = options.body.options;
    expect(o.rp).toEqual({ id: 'localhost', name: 'Issue Tracker' });
    expect(o.attestation).toBe('none');
    expect(o.authenticatorSelection).toMatchObject({ userVerification: 'required', residentKey: 'preferred' });
    expect(o.authenticatorSelection.authenticatorAttachment).toBeUndefined();
    expect(o.excludeCredentials).toEqual([]);

    const device = new TestAuthenticator({ synced: true });
    const response = device.register(o);
    const verified = await a
      .post('/api/auth/passkeys/register/verify')
      .send({ name: 'Pixel', response })
      .expect(201);
    expect(verified.body.recoveryCodes).toHaveLength(8);
    expect(verified.body.passkey.name).toBe('Pixel');

    // The same response cannot be replayed: the challenge is gone.
    await a.post('/api/auth/passkeys/register/verify').send({ response }).expect(422);

    const me = await a.get('/api/auth/me').expect(200);
    expect(me.body.mustEnrollTwoFactor).toBe(false);
    expect(me.body.user.twoFactorEnabled).toBe(true);
    expect(me.body.user.twoFactorMethods).toEqual(['passkey']);
    await a.get('/api/auth/tokens').expect(200); // requireTwoFactor now passes

    const list = await a.get('/api/auth/passkeys').expect(200);
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0]).toMatchObject({ name: 'Pixel', backupEligible: true, backedUp: true });
    expect(Object.keys(list.body.data[0]).sort()).toEqual(
      ['backedUp', 'backupEligible', 'createdAt', 'id', 'lastUsedAt', 'name'].sort(),
    );

    const stored = await prisma.passkey.findFirstOrThrow({ where: { userId: admin.id } });
    expect(stored.credentialId).toBe(device.id);
    expect(stored.transports).toEqual(['internal', 'hybrid']);
  });

  it('needs an existing factor for a second passkey, excludes the first, and keeps the recovery codes', async () => {
    const { user, agent, device } = await userWithPasskey('admin');
    const codesBefore = (await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).twoFactorRecoveryCodes;

    const noFactor = await agent
      .post('/api/auth/passkeys/register/options')
      .send({ currentPassword: TEST_PASSWORD })
      .expect(422);
    expect(noFactor.body.error.message).toMatch(/passkey/);

    const proof = await stepUpProof(agent, device);
    const options = await agent
      .post('/api/auth/passkeys/register/options')
      .send({ currentPassword: TEST_PASSWORD, ...proof })
      .expect(200);
    expect(options.body.options.excludeCredentials.map((c: { id: string }) => c.id)).toEqual([device.id]);

    const second = new TestAuthenticator();
    const verified = await agent
      .post('/api/auth/passkeys/register/verify')
      .send({ name: 'Key', response: second.register(options.body.options) })
      .expect(201);
    expect(verified.body.recoveryCodes).toBeUndefined();
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).twoFactorRecoveryCodes).toBe(codesBefore);
  });

  it('refuses a response from another origin or rpID, or without user verification', async () => {
    const admin = await makeUser({ role: 'admin', twoFactor: false });
    const a = await signIn(admin);
    const device = new TestAuthenticator();
    for (const ceremony of [
      { origin: 'https://evil.example' },
      { rpId: 'evil.example' },
      { noUserVerification: true },
    ]) {
      const options = await a
        .post('/api/auth/passkeys/register/options')
        .send({ currentPassword: TEST_PASSWORD })
        .expect(200);
      await a
        .post('/api/auth/passkeys/register/verify')
        .send({ response: device.register(options.body.options, ceremony) })
        .expect(422);
    }
    expect(await prisma.passkey.count()).toBe(0);
  });

  it('cannot be done with an API token', async () => {
    const admin = await makeUser({ role: 'admin' });
    const raw = `it_${crypto.randomBytes(32).toString('hex')}`;
    await prisma.apiToken.create({ data: { userId: admin.id, name: 'ci', tokenHash: hashToken(raw) } });
    const as = (path: string) => api().post(path).set('Authorization', `Bearer ${raw}`).send({ currentPassword: TEST_PASSWORD });
    await as('/api/auth/passkeys/register/options').expect(403);
    await as('/api/auth/passkeys/register/verify').expect(403);
    await as('/api/auth/passkeys/challenge').expect(403);
  });
});

describe('signing in with a passkey', () => {
  it('lists the methods after the password, then signs in with a passkey', async () => {
    const { user, device } = await userWithPasskey('dev');

    const first = await login(user.email).expect(200);
    expect(first.body).toEqual({ twoFactorRequired: true, methods: ['passkey'] });
    expect(first.headers['set-cookie']).toBeUndefined();

    const options = await loginOptions(user.email).expect(200);
    expect(options.body.options.userVerification).toBe('required');
    expect(options.body.options.rpId).toBe('localhost');
    expect(options.body.options.allowCredentials.map((c: { id: string }) => c.id)).toEqual([device.id]);

    const ok = await login(user.email, { passkey: device.assert(options.body.options) }).expect(200);
    expect(ok.headers['set-cookie']).toBeDefined();
    expect(ok.body.user.twoFactorMethods).toEqual(['passkey']);
    expect(ok.body.mustEnrollTwoFactor).toBe(false);
    const stored = await prisma.passkey.findFirstOrThrow({ where: { userId: user.id } });
    expect(stored.lastUsedAt).not.toBeNull();
    expect(Number(stored.counter)).toBe(device.counter);
  });

  it('offers both methods when the account has both', async () => {
    const admin = await makeUser({ role: 'admin' }); // has the authenticator app
    const a = await signIn(admin);
    await enrol(a, new TestAuthenticator(), { code: authenticator.generate(SECRET) });
    expect((await login(admin.email).expect(200)).body).toEqual({
      twoFactorRequired: true,
      methods: ['passkey', 'totp'],
    });
  });

  it('never opens a session without the password', async () => {
    const { user, device } = await userWithPasskey('admin');
    const options = await loginOptions(user.email).expect(200);
    const assertion = device.assert(options.body.options);
    const wrong = await api()
      .post('/api/auth/login')
      .send({ email: user.email, password: 'not-the-password', passkey: assertion })
      .expect(401);
    expect(wrong.headers['set-cookie']).toBeUndefined();
    // No password at all is a validation error, not a session.
    await api().post('/api/auth/login').send({ email: user.email, passkey: assertion }).expect(422);
  });

  it('answers the options request for an unknown email like a wrong password', async () => {
    const { user } = await userWithPasskey('user');
    const wrong = await loginOptions(user.email, 'not-the-password');
    const unknown = await loginOptions('nobody@example.test', 'whatever12345');
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(unknown.body).toEqual(wrong.body);
  });

  it('refuses an assertion for another origin or rpID', async () => {
    const { user, device } = await userWithPasskey('admin');
    for (const ceremony of [{ origin: 'https://evil.example' }, { rpId: 'evil.example' }, { noUserVerification: true }]) {
      const options = await loginOptions(user.email).expect(200);
      const res = await login(user.email, { passkey: device.assert(options.body.options, ceremony) }).expect(401);
      expect(res.headers['set-cookie']).toBeUndefined();
    }
  });

  it('refuses a replayed challenge, an expired one, and one issued for another purpose', async () => {
    const { user, agent, device } = await userWithPasskey('admin');

    const options = await loginOptions(user.email).expect(200);
    const assertion = device.assert(options.body.options);
    await login(user.email, { passkey: assertion }).expect(200);
    await login(user.email, { passkey: assertion }).expect(401); // replay

    const late = await loginOptions(user.email).expect(200);
    await prisma.webauthnChallenge.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    await login(user.email, { passkey: device.assert(late.body.options) }).expect(401);

    // A step-up challenge does not sign anyone in.
    const stepUp = await agent.post('/api/auth/passkeys/challenge').send({}).expect(200);
    await login(user.email, { passkey: device.assert(stepUp.body.options) }).expect(401);

    // Only the newest login challenge works.
    const older = await loginOptions(user.email).expect(200);
    const newer = await loginOptions(user.email).expect(200);
    await login(user.email, { passkey: device.assert(older.body.options) }).expect(401);
    await login(user.email, { passkey: device.assert(newer.body.options) }).expect(200);
  });

  it("refuses another user's credential", async () => {
    const alice = await userWithPasskey('admin');
    const bob = await userWithPasskey('admin');
    const options = await loginOptions(bob.user.email).expect(200);
    // Bob's challenge, signed with Alice's passkey.
    await login(bob.user.email, { passkey: alice.device.assert(options.body.options) }).expect(401);
  });

  it('refuses a signature counter that went backwards, and accepts an authenticator that keeps none', async () => {
    const { user, device } = await userWithPasskey('admin');
    expect((await signInWithPasskey(user, device)).status).toBe(200); // counter 1
    expect((await signInWithPasskey(user, device)).status).toBe(200); // counter 2
    const options = await loginOptions(user.email).expect(200);
    await login(user.email, { passkey: device.assert(options.body.options, { counter: 1 }) }).expect(401);
    expect(Number((await prisma.passkey.findFirstOrThrow({ where: { userId: user.id } })).counter)).toBe(2);

    // Many phone passkeys report 0 every time; that is fine while it stays 0.
    const noCounter = await userWithPasskey('dev', new TestAuthenticator({ counterStep: 0 }));
    expect((await signInWithPasskey(noCounter.user, noCounter.device)).status).toBe(200);
    expect((await signInWithPasskey(noCounter.user, noCounter.device)).status).toBe(200);
  });

  it('still accepts a recovery code from an account that has only passkeys', async () => {
    const { user, enrolled } = await userWithPasskey('admin');
    const ok = await login(user.email, { twoFactorCode: enrolled.recoveryCodes![0] }).expect(200);
    expect(ok.body.recoveryCodesLeft).toBe(7);
    // A six-digit code means nothing without an authenticator app.
    await login(user.email, { twoFactorCode: '123456' }).expect(401);
  });
});

describe('step-up with a passkey', () => {
  it('creates an API token with a passkey instead of a code, once per challenge', async () => {
    const { agent, device } = await userWithPasskey('dev');

    const missing = await agent.post('/api/auth/tokens').send({ name: 'ci', currentPassword: TEST_PASSWORD }).expect(422);
    expect(missing.body.error.message).toMatch(/passkey/);

    const proof = await stepUpProof(agent, device);
    await agent.post('/api/auth/tokens').send({ name: 'ci', currentPassword: 'wrong', ...proof }).expect(422);
    // The wrong password was refused before the passkey was looked at, so the same proof still works.
    await agent.post('/api/auth/tokens').send({ name: 'ci', currentPassword: TEST_PASSWORD, ...proof }).expect(201);
    await agent.post('/api/auth/tokens').send({ name: 'ci2', currentPassword: TEST_PASSWORD, ...proof }).expect(422);
  });

  it('changes the password and the email with a passkey', async () => {
    const { user, agent, device } = await userWithPasskey('admin');
    await agent
      .put('/api/auth/password')
      .send({
        currentPassword: TEST_PASSWORD,
        password: 'BrandNewPass456',
        passwordConfirmation: 'BrandNewPass456',
        ...(await stepUpProof(agent, device)),
      })
      .expect(204);
    await agent
      .patch('/api/auth/profile')
      .send({ email: 'moved@example.test', currentPassword: 'BrandNewPass456', ...(await stepUpProof(agent, device)) })
      .expect(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).email).toBe('moved@example.test');
  });

  it("refuses another user's passkey and a login challenge", async () => {
    const alice = await userWithPasskey('admin');
    const bob = await userWithPasskey('admin');
    const challenge = await bob.agent.post('/api/auth/passkeys/challenge').send({}).expect(200);
    await bob.agent
      .post('/api/auth/tokens')
      .send({ name: 'x', currentPassword: TEST_PASSWORD, passkey: alice.device.assert(challenge.body.options) })
      .expect(422);

    const loginChallenge = await loginOptions(bob.user.email).expect(200);
    await bob.agent
      .post('/api/auth/tokens')
      .send({ name: 'x', currentPassword: TEST_PASSWORD, passkey: bob.device.assert(loginChallenge.body.options) })
      .expect(422);
  });

  it('starts an authenticator app for a passkey-only account, with an otpauth link', async () => {
    const { user, agent, device } = await userWithPasskey('admin');
    await agent.post('/api/auth/two-factor/start').send({ currentPassword: TEST_PASSWORD }).expect(422);
    const start = await agent
      .post('/api/auth/two-factor/start')
      .send({ currentPassword: TEST_PASSWORD, ...(await stepUpProof(agent, device)) })
      .expect(200);
    const uri = new URL(start.body.uri);
    expect(uri.protocol).toBe('otpauth:');
    expect(uri.host).toBe('totp');
    expect(decodeURIComponent(uri.pathname)).toBe(`/Issue Tracker:${user.email}`);
    expect(Object.fromEntries(uri.searchParams)).toEqual({
      secret: start.body.secret,
      issuer: 'Issue Tracker',
      algorithm: 'SHA1',
      digits: '6',
      period: '30',
    });
    expect(start.body.qrCode).toMatch(/^data:image\/png;base64,/);
  });
});

describe('managing passkeys', () => {
  it('renames only your own', async () => {
    const alice = await userWithPasskey('user');
    const bob = await userWithPasskey('user');
    await alice.agent.patch(`/api/auth/passkeys/${alice.enrolled.passkey.id}`).send({ name: 'Work laptop' }).expect(200);
    await bob.agent.patch(`/api/auth/passkeys/${alice.enrolled.passkey.id}`).send({ name: 'Mine now' }).expect(404);
    expect((await prisma.passkey.findUniqueOrThrow({ where: { id: alice.enrolled.passkey.id } })).name).toBe('Work laptop');
  });

  it('refuses to remove the last factor of an admin, and allows it once another exists', async () => {
    const { user, agent, device, enrolled } = await userWithPasskey('admin');
    const remove = async () =>
      agent
        .post(`/api/auth/passkeys/${enrolled.passkey.id}/remove`)
        .send({ currentPassword: TEST_PASSWORD, ...(await stepUpProof(agent, device)) });
    expect((await remove()).status).toBe(403);
    expect(await prisma.passkey.count({ where: { userId: user.id } })).toBe(1);

    // Disabling the authenticator app is refused for the same reason when it is the only factor.
    const appOnly = await signIn(await makeUser({ role: 'dev' }));
    await appOnly
      .post('/api/auth/two-factor/disable')
      .send({ currentPassword: TEST_PASSWORD, code: authenticator.generate(SECRET) })
      .expect(403);

    await enrol(agent, new TestAuthenticator(), await stepUpProof(agent, device), 'Backup key');
    expect((await remove()).status).toBe(204);
    expect(await prisma.passkey.count({ where: { userId: user.id } })).toBe(1);
  });

  it('lets an admin with a passkey drop the authenticator app, keeping the recovery codes', async () => {
    const admin = await makeUser({ role: 'admin' });
    const a = await signIn(admin);
    const device = new TestAuthenticator();
    await enrol(a, device, { code: authenticator.generate(SECRET) });
    await prisma.user.update({ where: { id: admin.id }, data: { twoFactorRecoveryCodes: '["x"]', twoFactorLastStep: null } });
    await a
      .post('/api/auth/two-factor/disable')
      .send({ currentPassword: TEST_PASSWORD, ...(await stepUpProof(a, device)) })
      .expect(204);
    const after = await prisma.user.findUniqueOrThrow({ where: { id: admin.id } });
    expect(after.twoFactorConfirmedAt).toBeNull();
    expect(after.twoFactorRecoveryCodes).toBe('["x"]');
    expect((await a.get('/api/auth/me').expect(200)).body.user.twoFactorMethods).toEqual(['passkey']);
  });

  it('lets a reporter remove their only passkey, which turns two-factor off', async () => {
    const { user, agent, device, enrolled } = await userWithPasskey('user');
    await agent
      .post(`/api/auth/passkeys/${enrolled.passkey.id}/remove`)
      .send({ currentPassword: TEST_PASSWORD })
      .expect(422); // the step-up still needs the passkey or a recovery code
    await agent
      .post(`/api/auth/passkeys/${enrolled.passkey.id}/remove`)
      .send({ currentPassword: TEST_PASSWORD, ...(await stepUpProof(agent, device)) })
      .expect(204);
    const after = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after.twoFactorRecoveryCodes).toBeNull();
    expect((await login(user.email).expect(200)).body.user.twoFactorEnabled).toBe(false);
  });

  it("cannot remove someone else's passkey", async () => {
    const alice = await userWithPasskey('user');
    const bob = await userWithPasskey('user');
    await bob.agent
      .post(`/api/auth/passkeys/${alice.enrolled.passkey.id}/remove`)
      .send({ currentPassword: TEST_PASSWORD, ...(await stepUpProof(bob.agent, bob.device)) })
      .expect(404);
  });

  it('shows two-factor as on in the admin Users list for a passkey-only account', async () => {
    const { user } = await userWithPasskey('dev');
    const admin = await signIn(await makeUser({ role: 'admin' }));
    const list = await admin.get(`/api/admin/users?search=${encodeURIComponent(user.email)}`).expect(200);
    const row = list.body.data.find((u: { id: string }) => u.id === user.id);
    expect(row.twoFactorEnabled).toBe(true);
    expect(row._count).toEqual({ reportedIssues: 0, assignedIssues: 0 });
  });
});

describe('housekeeping', () => {
  it('prunes expired challenges and keeps live ones', async () => {
    const { user } = await userWithPasskey('user');
    await loginOptions(user.email).expect(200);
    await prisma.webauthnChallenge.create({
      data: { userId: user.id, purpose: 'step_up', challenge: 'old', expiresAt: new Date(Date.now() - 60_000) },
    });
    await pruneExpiredSessions();
    const left = await prisma.webauthnChallenge.findMany({ where: { userId: user.id } });
    expect(left.map((c) => c.purpose)).toEqual(['login']);
  });
});
