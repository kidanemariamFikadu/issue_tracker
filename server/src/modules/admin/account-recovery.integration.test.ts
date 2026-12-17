import crypto from 'node:crypto';
import { authenticator } from 'otplib';
import { describe, expect, it } from 'vitest';
import { prisma } from '../../prisma.js';
import { hashToken } from '../../middleware/auth.js';
import { hashRecoveryCodes, generateRecoveryCodes } from '../auth/two-factor.js';
import { api, makeUser, signIn, TEST_PASSWORD } from '../../test/factories.js';
import { previewRecovery, recoverAccount } from './account-recovery.js';

/**
 * The emergency `recover-account` operator command (domain/account-recovery.ts):
 * every second factor, session and API token goes, the old password stops working,
 * a one-time reset link is issued that does NOT sign anyone in, and the account is
 * forced to enrol a new second factor before anything else. The audit row and the
 * administrators' notification are written with no signed-in user.
 */

const NEW_PASSWORD = 'A-Fresh-Recovered-Pass-9';

async function apiToken(userId: string) {
  const raw = `it_${crypto.randomBytes(32).toString('hex')}`;
  await prisma.apiToken.create({ data: { userId, name: 'ci', tokenHash: hashToken(raw) } });
  return raw;
}

/** An admin with everything a recovery must remove. */
async function fullyEnrolledAdmin() {
  const admin = await makeUser({ role: 'admin', email: 'locked.out@example.test', name: 'Locked Out' });
  await prisma.user.update({
    where: { id: admin.id },
    data: {
      twoFactorPendingSecret: authenticator.generateSecret(),
      twoFactorLastStep: 123,
      twoFactorRecoveryCodes: hashRecoveryCodes(generateRecoveryCodes()),
    },
  });
  await prisma.passkey.createMany({
    data: [1, 2].map((n) => ({
      userId: admin.id,
      credentialId: `cred-${n}-${crypto.randomUUID()}`,
      publicKey: Buffer.from([n]),
      name: `Phone ${n}`,
    })),
  });
  await prisma.webauthnChallenge.create({
    data: { userId: admin.id, purpose: 'login', challenge: crypto.randomUUID(), expiresAt: new Date(Date.now() + 300_000) },
  });
  const oldInvite = crypto.randomBytes(32).toString('hex');
  await prisma.inviteToken.create({
    data: { userId: admin.id, tokenHash: hashToken(oldInvite), purpose: 'password_reset', expiresAt: new Date(Date.now() + 3_600_000) },
  });
  const session = await signIn(admin);
  const token = await apiToken(admin.id);
  return { admin, session, token, oldInvite };
}

async function recover(email: string) {
  const result = await recoverAccount(email, { performedOn: 'test-host' });
  if (result.status !== 'recovered') throw new Error(`expected a recovery, got: ${result.message}`);
  return result;
}

const setPassword = (token: string) =>
  api().post(`/api/auth/invite/${token}`).send({ password: NEW_PASSWORD, passwordConfirmation: NEW_PASSWORD });

describe('recover-account: what it removes', () => {
  it('clears every second factor, session, API token, pending challenge and old link', async () => {
    const { admin, session, token, oldInvite } = await fullyEnrolledAdmin();
    // Both work before.
    await session.get('/api/auth/me').expect(200);
    await api().get('/api/auth/me').set('Authorization', `Bearer ${token}`).expect(200);

    const result = await recover('  Locked.Out@Example.TEST ');
    expect(result.counts).toEqual({
      authenticatorRemoved: true,
      passkeysRemoved: 2,
      recoveryCodesCleared: true,
      sessionsRevoked: 1,
      apiTokensRevoked: 1,
    });

    const after = await prisma.user.findUniqueOrThrow({ where: { id: admin.id } });
    expect(after).toMatchObject({
      twoFactorSecret: null,
      twoFactorConfirmedAt: null,
      twoFactorPendingSecret: null,
      twoFactorLastStep: null,
      twoFactorRecoveryCodes: null,
      status: 'active',
      role: 'admin',
    });
    expect(after.passwordHash).not.toBeNull();
    expect(after.passwordHash).not.toBe(admin.passwordHash);
    expect(await prisma.passkey.count({ where: { userId: admin.id } })).toBe(0);
    expect(await prisma.webauthnChallenge.count({ where: { userId: admin.id } })).toBe(0);
    expect(await prisma.session.count({ where: { userId: admin.id, revokedAt: null } })).toBe(0);
    expect(await prisma.apiToken.count({ where: { userId: admin.id, revokedAt: null } })).toBe(0);

    // A stolen device is signed out, and the old token is dead.
    await session.get('/api/auth/me').expect(401);
    await api().get('/api/auth/me').set('Authorization', `Bearer ${token}`).expect(401);
    // An earlier link stops working; only the new one is live.
    await api().get(`/api/auth/invite/${oldInvite}`).expect(422);
    expect(await prisma.inviteToken.count({ where: { userId: admin.id, usedAt: null } })).toBe(1);
  });

  it('retires the old password, so whoever knows it cannot sign in and enrol their own factor', async () => {
    const { admin } = await fullyEnrolledAdmin();
    await recover(admin.email);
    await api().post('/api/auth/login').send({ email: admin.email, password: TEST_PASSWORD }).expect(401);
  });

  it('stores only the hash of the link, with the same 72-hour lifetime as an invite', async () => {
    const { admin } = await fullyEnrolledAdmin();
    const result = await recover(admin.email);
    const row = await prisma.inviteToken.findFirstOrThrow({ where: { userId: admin.id, usedAt: null } });
    expect(row.tokenHash).toBe(hashToken(result.token));
    expect(row.tokenHash).not.toContain(result.token);
    expect(row.purpose).toBe('password_reset');
    const hours = (row.expiresAt.getTime() - Date.now()) / 3_600_000;
    expect(hours).toBeGreaterThan(71.9);
    expect(hours).toBeLessThanOrEqual(72);
  });
});

describe('recover-account: the link and re-enrolment', () => {
  it('the link sets a password once, signs nobody in, and the admin must enrol before anything else', async () => {
    const { admin } = await fullyEnrolledAdmin();
    const { token } = await recover(admin.email);

    const info = await api().get(`/api/auth/invite/${token}`).expect(200);
    expect(info.body).toMatchObject({ email: admin.email, purpose: 'password_reset', twoFactorRequired: true });

    const set = await setPassword(token).expect(200);
    expect(set.body).toEqual({ passwordSet: true, mustSignIn: true });
    expect(set.headers['set-cookie']).toBeUndefined();
    expect(await prisma.session.count({ where: { userId: admin.id, revokedAt: null } })).toBe(0);

    // Single use.
    await setPassword(token).expect(422);

    // Sign in with the new password: no second factor is asked for, because none is left...
    const login = await api().post('/api/auth/login').send({ email: admin.email, password: NEW_PASSWORD }).expect(200);
    expect(login.body.twoFactorRequired).toBeUndefined();
    expect(login.body.mustEnrollTwoFactor).toBe(true);
    expect(login.body.user.twoFactorEnabled).toBe(false);
    const cookie = (login.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;

    // ...but nothing else opens until one is enrolled (requireTwoFactor).
    await api().get('/api/admin/users').set('Cookie', cookie).expect(403);
    await api().get('/api/issues').set('Cookie', cookie).expect(403);
    await api().post('/api/auth/tokens').set('Cookie', cookie).send({ name: 'x', currentPassword: NEW_PASSWORD }).expect(403);

    const start = await api()
      .post('/api/auth/two-factor/start')
      .set('Cookie', cookie)
      .send({ currentPassword: NEW_PASSWORD })
      .expect(200);
    const confirm = await api()
      .post('/api/auth/two-factor/confirm')
      .set('Cookie', cookie)
      .send({ code: authenticator.generate(start.body.secret) })
      .expect(200);
    expect(confirm.body.recoveryCodes).toHaveLength(8);

    await api().get('/api/admin/users').set('Cookie', cookie).expect(200);
  });

  it('an expired link is refused', async () => {
    const { admin } = await fullyEnrolledAdmin();
    const { token } = await recover(admin.email);
    await prisma.inviteToken.updateMany({
      where: { tokenHash: hashToken(token) },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await api().get(`/api/auth/invite/${token}`).expect(422);
    await setPassword(token).expect(422);
  });
});

describe('recover-account: audit and notification', () => {
  it('writes an audit row with no secret and tells the other active admins only', async () => {
    const { admin } = await fullyEnrolledAdmin();
    const other = await makeUser({ role: 'admin' });
    const inactiveAdmin = await makeUser({ role: 'admin', status: 'inactive' });
    const dev = await makeUser({ role: 'dev' });

    const result = await recover(admin.email);
    expect(result.adminsNotified).toBe(1);

    const rows = await prisma.accountRecoveryLog.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      userId: admin.id,
      userEmail: admin.email,
      userRole: 'admin',
      via: 'operator_command',
      performedOn: 'test-host',
      authenticatorRemoved: true,
      passkeysRemoved: 2,
      recoveryCodesCleared: true,
      sessionsRevoked: 1,
      apiTokensRevoked: 1,
      adminsNotified: 1,
    });
    expect(JSON.stringify(rows[0], (_k, v) => (typeof v === 'bigint' ? String(v) : v))).not.toContain(result.token);

    const notes = await prisma.notification.findMany();
    expect(notes.map((n) => n.notifiableId)).toEqual([other.id]);
    expect(notes[0]!.type).toBe('account.recovered');
    expect(notes[0]!.data).toMatchObject({ accountId: admin.id, accountEmail: admin.email, actorId: null });
    expect(JSON.stringify(notes[0]!.data)).not.toContain(result.token);
    for (const u of [admin, inactiveAdmin, dev]) {
      expect(await prisma.notification.count({ where: { notifiableId: u.id } })).toBe(0);
    }

    // Listed to the admin; and hidden again once they can no longer manage users.
    const otherAgent = await signIn(other);
    const listed = await otherAgent.get('/api/notifications').expect(200);
    expect(listed.body.data.map((n: { type: string }) => n.type)).toEqual(['account.recovered']);
    await prisma.user.update({ where: { id: other.id }, data: { role: 'dev' } });
    const demoted = await otherAgent.get('/api/notifications/summary').expect(200);
    expect(demoted.body.unreadCount).toBe(0);
    expect(demoted.body.recent).toEqual([]);
  });

  it('with no other admin there is nobody to tell, and it still recovers and audits', async () => {
    const { admin } = await fullyEnrolledAdmin();
    const result = await recover(admin.email);
    expect(result.adminsNotified).toBe(0);
    expect(await prisma.notification.count()).toBe(0);
    expect(await prisma.accountRecoveryLog.count()).toBe(1);
  });

  it('the audit trail is append-only', async () => {
    const { admin } = await fullyEnrolledAdmin();
    await recover(admin.email);
    await expect(prisma.accountRecoveryLog.updateMany({ data: { userEmail: 'x@y.z' } })).rejects.toThrow(/append-only/);
    await expect(prisma.accountRecoveryLog.deleteMany()).rejects.toThrow(/append-only/);
    expect(await prisma.accountRecoveryLog.count()).toBe(1);
  });
});

describe('recover-account: refusals', () => {
  it('refuses an unknown, inactive or deleted account and changes nothing', async () => {
    const inactive = await makeUser({ role: 'admin', status: 'inactive' });
    const deleted = await makeUser({ role: 'dev' });
    await prisma.user.update({ where: { id: deleted.id }, data: { deletedAt: new Date() } });

    for (const email of ['nobody@example.test', inactive.email, deleted.email]) {
      expect((await previewRecovery(email)).status).toBe('refused');
      const r = await recoverAccount(email);
      expect(r.status).toBe('refused');
      if (r.status === 'refused') expect(r.message).toMatch(/Nothing was changed/);
    }
    for (const u of [inactive, deleted]) {
      const after = await prisma.user.findUniqueOrThrow({ where: { id: u.id } });
      expect(after.twoFactorConfirmedAt).not.toBeNull();
      expect(after.passwordHash).toBe(u.passwordHash);
    }
    expect(await prisma.inviteToken.count()).toBe(0);
    expect(await prisma.accountRecoveryLog.count()).toBe(0);
    expect(await prisma.notification.count()).toBe(0);
  });

  it('the preview names the account and changes nothing', async () => {
    const { admin } = await fullyEnrolledAdmin();
    expect(await previewRecovery(admin.email.toUpperCase())).toEqual({
      status: 'found',
      name: 'Locked Out',
      email: admin.email,
      role: 'admin',
    });
    expect(await prisma.passkey.count({ where: { userId: admin.id } })).toBe(2);
    expect(await prisma.accountRecoveryLog.count()).toBe(0);
  });
});
