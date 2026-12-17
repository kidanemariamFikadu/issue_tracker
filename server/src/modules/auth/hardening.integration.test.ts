import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { authenticator } from 'otplib';
import { describe, expect, it } from 'vitest';
import { env } from '../../env.js';
import { prisma } from '../../prisma.js';
import { hashToken } from '../../middleware/auth.js';
import { api, makeApplication, makeUser, signIn, TEST_PASSWORD } from '../../test/factories.js';
import { hashRecoveryCodes } from './two-factor.js';

/**
 * NFR-2 - the account-security rules a stolen link, cookie or token must not get
 * around. Staff made by the factory have the two-factor secret below.
 */

const SECRET = 'JBSWY3DPEHPK3PXP';
const code = () => authenticator.generate(SECRET);
const NEW_PASSWORD = 'BrandNewPass456';

async function inviteFor(userId: string, purpose = 'reset') {
  const raw = crypto.randomBytes(32).toString('hex');
  await prisma.inviteToken.create({
    data: { userId, tokenHash: hashToken(raw), purpose, expiresAt: new Date(Date.now() + 3_600_000) },
  });
  return raw;
}

async function apiToken(userId: string) {
  const raw = `it_${crypto.randomBytes(32).toString('hex')}`;
  await prisma.apiToken.create({ data: { userId, name: 'ci', tokenHash: hashToken(raw) } });
  return raw;
}

const login = (email: string, extra: Record<string, unknown> = {}) =>
  api().post('/api/auth/login').send({ email, password: TEST_PASSWORD, ...extra });

describe('a reset link is not a way around two-factor', () => {
  it('sets the password but does NOT sign an enrolled admin in', async () => {
    const admin = await makeUser({ role: 'admin' });
    const raw = await inviteFor(admin.id);

    const res = await api()
      .post(`/api/auth/invite/${raw}`)
      .send({ password: NEW_PASSWORD, passwordConfirmation: NEW_PASSWORD })
      .expect(200);

    expect(res.body).toEqual({ passwordSet: true, mustSignIn: true });
    expect(res.headers['set-cookie']).toBeUndefined();

    // The new password works, but only together with the authenticator code.
    const noCode = await api().post('/api/auth/login').send({ email: admin.email, password: NEW_PASSWORD });
    expect(noCode.body).toEqual({ twoFactorRequired: true, methods: ['totp'] });
    await api()
      .post('/api/auth/login')
      .send({ email: admin.email, password: NEW_PASSWORD, twoFactorCode: code() })
      .expect(200);
  });

  it('revokes API tokens on a reset', async () => {
    const dev = await makeUser({ role: 'dev' });
    const token = await apiToken(dev.id);
    await api().get('/api/auth/me').set('Authorization', `Bearer ${token}`).expect(200);

    const raw = await inviteFor(dev.id);
    await api()
      .post(`/api/auth/invite/${raw}`)
      .send({ password: NEW_PASSWORD, passwordConfirmation: NEW_PASSWORD })
      .expect(200);
    await api().get('/api/auth/me').set('Authorization', `Bearer ${token}`).expect(401);
  });

  it('still signs a brand-new account in, so it can enrol its second factor', async () => {
    const fresh = await makeUser({ role: 'admin', twoFactor: false });
    await prisma.user.update({ where: { id: fresh.id }, data: { passwordHash: null, emailVerifiedAt: null } });
    const raw = await inviteFor(fresh.id, 'invite');

    const res = await api()
      .post(`/api/auth/invite/${raw}`)
      .send({ password: NEW_PASSWORD, passwordConfirmation: NEW_PASSWORD })
      .expect(200);
    expect(String(res.headers['set-cookie'])).toContain('it_session=');
    expect(res.body.mustEnrollTwoFactor).toBe(true);
  });
});

describe('the second factor is single-use', () => {
  it('refuses a six-digit code that was already used', async () => {
    const admin = await makeUser({ role: 'admin' });
    const c = code();
    await login(admin.email, { twoFactorCode: c }).expect(200);
    const again = await login(admin.email, { twoFactorCode: c }).expect(401);
    expect(again.body.error.message).toMatch(/already used/);
  });

  it('accepts a recovery code once, then refuses it', async () => {
    const admin = await makeUser({ role: 'admin' });
    const codes = ['AAAAA11111', 'BBBBB22222'];
    await prisma.user.update({
      where: { id: admin.id },
      data: { twoFactorRecoveryCodes: hashRecoveryCodes(codes) },
    });

    const ok = await login(admin.email, { twoFactorCode: 'aaaaa-11111' }).expect(200); // as typed, with a dash
    expect(ok.body.recoveryCodesLeft).toBe(1);
    await login(admin.email, { twoFactorCode: 'AAAAA11111' }).expect(401);
    await login(admin.email, { twoFactorCode: 'CCCCC33333' }).expect(401);
    await login(admin.email, { twoFactorCode: 'BBBBB22222' }).expect(200);
  });

  it('refuses a wrong code and an empty one without revealing which part was wrong', async () => {
    const admin = await makeUser({ role: 'admin' });
    await login(admin.email, { twoFactorCode: '000000' }).expect(401);
    const none = await login(admin.email).expect(200);
    expect(none.body).toEqual({ twoFactorRequired: true, methods: ['totp'] });
  });
});

describe('changing or removing two-factor needs more than a session', () => {
  it('needs the password and a current code, and keeps the old secret until the new one is confirmed', async () => {
    const admin = await makeUser({ role: 'admin' });
    const a = await signIn(admin);

    await a.post('/api/auth/two-factor/start').send({}).expect(422);
    await a.post('/api/auth/two-factor/start').send({ currentPassword: 'wrong' }).expect(422);
    // Right password, but an enrolled account also needs a current code.
    await a.post('/api/auth/two-factor/start').send({ currentPassword: TEST_PASSWORD }).expect(422);

    const start = await a
      .post('/api/auth/two-factor/start')
      .send({ currentPassword: TEST_PASSWORD, code: code() })
      .expect(200);
    const during = await prisma.user.findUniqueOrThrow({ where: { id: admin.id } });
    expect(during.twoFactorSecret).toBe(SECRET); // still the old one, still in force
    expect(during.twoFactorPendingSecret).toBe(start.body.secret);
    expect(during.twoFactorConfirmedAt).not.toBeNull();

    const confirm = await a
      .post('/api/auth/two-factor/confirm')
      .send({ code: authenticator.generate(start.body.secret) })
      .expect(200);
    expect(confirm.body.recoveryCodes).toHaveLength(8);
    const after = await prisma.user.findUniqueOrThrow({ where: { id: admin.id } });
    expect(after.twoFactorSecret).toBe(start.body.secret);
    expect(after.twoFactorPendingSecret).toBeNull();
  });

  it('cannot be done with an API token', async () => {
    const admin = await makeUser({ role: 'admin' });
    const token = await apiToken(admin.id);
    const as = (path: string) =>
      api().post(path).set('Authorization', `Bearer ${token}`).send({ currentPassword: TEST_PASSWORD, code: code() });
    await as('/api/auth/two-factor/start').expect(403);
    await as('/api/auth/two-factor/confirm').expect(403);
    await as('/api/auth/two-factor/disable').expect(403);
    await as('/api/auth/tokens').expect(403);
    await api()
      .put('/api/auth/password')
      .set('Authorization', `Bearer ${token}`)
      .send({ currentPassword: TEST_PASSWORD, password: NEW_PASSWORD, passwordConfirmation: NEW_PASSWORD })
      .expect(403);
  });

  it('lets a reporter switch it off only with the password and a code; admins never', async () => {
    const reporter = await makeUser({ role: 'user' });
    await prisma.user.update({
      where: { id: reporter.id },
      data: { twoFactorSecret: SECRET, twoFactorConfirmedAt: new Date() },
    });
    const a = await signIn(reporter);

    await a.post('/api/auth/two-factor/disable').send({ currentPassword: TEST_PASSWORD, code: '000000' }).expect(422);
    await a.post('/api/auth/two-factor/disable').send({ currentPassword: 'wrong', code: code() }).expect(422);
    await a.post('/api/auth/two-factor/disable').send({ currentPassword: TEST_PASSWORD, code: code() }).expect(204);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: reporter.id } })).twoFactorConfirmedAt).toBeNull();

    const admin = await signIn(await makeUser({ role: 'admin' }));
    await admin.post('/api/auth/two-factor/disable').send({ currentPassword: TEST_PASSWORD, code: code() }).expect(403);
  });
});

describe('changing the email address', () => {
  it('needs the current password, and an API token cannot do it', async () => {
    const user = await makeUser({ role: 'user' });
    const a = await signIn(user);

    await a.patch('/api/auth/profile').send({ email: 'new@example.test' }).expect(422);
    await a.patch('/api/auth/profile').send({ email: 'new@example.test', currentPassword: 'wrong' }).expect(422);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).email).toBe(user.email);

    await a.patch('/api/auth/profile').send({ name: 'New Name' }).expect(200); // a name needs no password
    await a.patch('/api/auth/profile').send({ email: 'New@Example.test', currentPassword: TEST_PASSWORD }).expect(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).email).toBe('new@example.test');

    const token = await apiToken(user.id);
    await api()
      .patch('/api/auth/profile')
      .set('Authorization', `Bearer ${token}`)
      .send({ email: 'other@example.test', currentPassword: TEST_PASSWORD })
      .expect(403);
  });
});

describe('FR-10.2 - the step-up for tokens, email and password', () => {
  it('creating an API token needs the current password, and a code where two-factor is on', async () => {
    const dev = await makeUser({ role: 'dev' });
    const a = await signIn(dev);

    await a.post('/api/auth/tokens').send({ name: 'ci' }).expect(422);
    await a.post('/api/auth/tokens').send({ name: 'ci', currentPassword: 'wrong', code: code() }).expect(422);
    const noCode = await a.post('/api/auth/tokens').send({ name: 'ci', currentPassword: TEST_PASSWORD }).expect(422);
    expect(noCode.body.error.message).toMatch(/authenticator/);
    await a.post('/api/auth/tokens').send({ name: 'ci', currentPassword: TEST_PASSWORD, code: '000000' }).expect(422);
    expect(await prisma.apiToken.count({ where: { userId: dev.id } })).toBe(0);

    const made = await a
      .post('/api/auth/tokens')
      .send({ name: 'ci', currentPassword: TEST_PASSWORD, code: code() })
      .expect(201);
    expect(made.body.token).toMatch(/^it_/);

    // The code is single-use: the same one cannot make a second token.
    const again = await a
      .post('/api/auth/tokens')
      .send({ name: 'ci2', currentPassword: TEST_PASSWORD, code: code() })
      .expect(422);
    expect(again.body.error.message).toMatch(/already used/);
  });

  it('accepts a recovery code in place of the authenticator code, once', async () => {
    const admin = await makeUser({ role: 'admin' });
    await prisma.user.update({
      where: { id: admin.id },
      data: { twoFactorRecoveryCodes: hashRecoveryCodes(['AAAAA11111']) },
    });
    const a = await signIn(admin);
    const body = { name: 'ci', currentPassword: TEST_PASSWORD, code: 'AAAAA-11111' };
    await a.post('/api/auth/tokens').send(body).expect(201);
    await a.post('/api/auth/tokens').send(body).expect(422);
  });

  it('a reporter without two-factor needs only the password for a token', async () => {
    const a = await signIn(await makeUser({ role: 'user' }));
    await a.post('/api/auth/tokens').send({ name: 'ci', currentPassword: TEST_PASSWORD }).expect(201);
  });

  it('changing the email needs a code where two-factor is on', async () => {
    const admin = await makeUser({ role: 'admin' });
    const a = await signIn(admin);
    await a.patch('/api/auth/profile').send({ email: 'moved@example.test', currentPassword: TEST_PASSWORD }).expect(422);
    await a
      .patch('/api/auth/profile')
      .send({ email: 'moved@example.test', currentPassword: TEST_PASSWORD, code: '000000' })
      .expect(422);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: admin.id } })).email).toBe(admin.email);
    await a
      .patch('/api/auth/profile')
      .send({ email: 'moved@example.test', currentPassword: TEST_PASSWORD, code: code() })
      .expect(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: admin.id } })).email).toBe('moved@example.test');
    // A name alone is not a sensitive change.
    await a.patch('/api/auth/profile').send({ name: 'Renamed' }).expect(200);
  });

  it('changing the password needs a code where two-factor is on', async () => {
    const dev = await makeUser({ role: 'dev' });
    const a = await signIn(dev);
    const change = { currentPassword: TEST_PASSWORD, password: NEW_PASSWORD, passwordConfirmation: NEW_PASSWORD };
    await a.put('/api/auth/password').send(change).expect(422);
    await a.put('/api/auth/password').send({ ...change, code: '000000' }).expect(422);
    await a.put('/api/auth/password').send({ ...change, code: code() }).expect(204);
    await login(dev.email, { twoFactorCode: undefined }).expect(401); // the old password is gone
  });

  it('a reporter without two-factor changes the password with the password alone', async () => {
    const a = await signIn(await makeUser({ role: 'user' }));
    await a
      .put('/api/auth/password')
      .send({ currentPassword: TEST_PASSWORD, password: NEW_PASSWORD, passwordConfirmation: NEW_PASSWORD })
      .expect(204);
  });
});

describe('a half-enrolled admin', () => {
  it('can enrol, but cannot use the rest of the account API', async () => {
    const admin = await makeUser({ role: 'admin', twoFactor: false });
    const a = await signIn(admin);
    await a.get('/api/auth/me').expect(200);
    await a.get('/api/auth/tokens').expect(403);
    await a.get('/api/auth/sessions').expect(403);
    await a.post('/api/auth/tokens').send({ name: 'x', currentPassword: TEST_PASSWORD }).expect(403);
    // Nor the profile photo routes (NFR-2): only /me, two-factor, logout and invite/login.
    await a.delete('/api/auth/profile/photo').expect(403);
    await a.get(`/api/auth/users/${admin.id}/photo`).expect(403);
    await a.post('/api/auth/profile/photo').attach('photo', Buffer.from('x'), 'a.png').expect(403);
    await a.post('/api/auth/two-factor/start').send({ currentPassword: TEST_PASSWORD }).expect(200);
  });
});

describe('writes from another site', () => {
  it('are refused on both the account and the guarded API, and reads are not', async () => {
    const user = await makeUser({ role: 'user' });
    await makeApplication('Shop');
    const a = await signIn(user);
    const evil = { Origin: 'https://evil.example' };

    await api().post('/api/auth/logout').set('Cookie', a.cookie).set(evil).expect(403);
    await api()
      .put('/api/auth/password')
      .set('Cookie', a.cookie)
      .set(evil)
      .send({ currentPassword: TEST_PASSWORD, password: NEW_PASSWORD, passwordConfirmation: NEW_PASSWORD })
      .expect(403);
    await api().post('/api/issues').set('Cookie', a.cookie).set(evil).send({}).expect(403);
    await api().get('/api/issues').set('Cookie', a.cookie).set(evil).expect(200);

    // The real site, and a client that sends no Origin, are fine.
    await api().post('/api/issues').set('Cookie', a.cookie).set({ Origin: env.WEB_ORIGIN }).send({}).expect(422);
    await api().post('/api/issues').set('Cookie', a.cookie).send({}).expect(422);
  });
});

describe('the session token', () => {
  it('is accepted only when signed with HS256', async () => {
    const user = await makeUser({ role: 'user' });
    const a = await signIn(user);
    const good = a.cookie.replace('it_session=', '');
    const claims = jwt.decode(good) as { sub: string; sid: string };

    await api().get('/api/auth/me').set('Cookie', `it_session=${good}`).expect(200);
    const hs384 = jwt.sign({ sub: claims.sub, sid: claims.sid }, env.JWT_SECRET, {
      algorithm: 'HS384',
      expiresIn: '1h',
    });
    await api().get('/api/auth/me').set('Cookie', `it_session=${hs384}`).expect(401);
  });
});

describe('sign-in does not reveal which emails exist', () => {
  it('answers an unknown email and a wrong password identically', async () => {
    const user = await makeUser({ role: 'user' });
    const wrong = await api().post('/api/auth/login').send({ email: user.email, password: 'not-the-password' });
    const unknown = await api().post('/api/auth/login').send({ email: 'nobody@example.test', password: 'whatever12345' });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(unknown.body).toEqual(wrong.body);
  });
});
