import { authenticator } from 'otplib';
import { describe, expect, it } from 'vitest';
import { prisma } from '../../prisma.js';
import { api, makeUser } from '../../test/factories.js';
import { bootstrapAdmin } from './bootstrap.js';

/**
 * The first administrator at deployment time: created with no password, reached
 * through a one-time link, and forced through two-factor enrolment.
 */
const first = { name: 'First Admin', email: 'first@example.org', reissue: false };
const PASSWORD = 'A-Long-Setup-Pass-1';

function follow(token: string) {
  return api().post(`/api/auth/invite/${token}`).send({ password: PASSWORD, passwordConfirmation: PASSWORD });
}

describe('create-admin bootstrap', () => {
  it('creates the first admin in the invited state, with no password', async () => {
    const r = await bootstrapAdmin(first);
    expect(r.status).toBe('created');
    const user = await prisma.user.findUniqueOrThrow({ where: { email: first.email } });
    expect(user).toMatchObject({ role: 'admin', status: 'active', passwordHash: null, emailVerifiedAt: null });
    expect(user.invitedAt).not.toBeNull();
    const token = await prisma.inviteToken.findFirstOrThrow({ where: { userId: user.id } });
    expect(token.purpose).toBe('invite');
    const hours = (token.expiresAt.getTime() - Date.now()) / 3_600_000;
    expect(hours).toBeGreaterThan(71.9);
    expect(hours).toBeLessThanOrEqual(72);
  });

  it('refuses a second admin, whatever the address', async () => {
    await bootstrapAdmin(first);
    const again = await bootstrapAdmin({ ...first, email: 'other@example.org' });
    expect(again.status).toBe('refused');
    expect(await prisma.user.count({ where: { role: 'admin' } })).toBe(1);
  });

  it('refuses when an admin already exists from the Users screen', async () => {
    await makeUser({ role: 'admin' });
    expect((await bootstrapAdmin(first)).status).toBe('refused');
  });

  it('reissues a link for an admin who has not set a password, and the old link dies', async () => {
    const created = await bootstrapAdmin(first);
    const fresh = await bootstrapAdmin({ ...first, reissue: true });
    expect(fresh.status).toBe('reissued');
    if (created.status === 'refused' || fresh.status === 'refused') throw new Error('unexpected');
    expect(fresh.token).not.toBe(created.token);
    await api().get(`/api/auth/invite/${created.token}`).expect(422);
    await api().get(`/api/auth/invite/${fresh.token}`).expect(200);
  });

  it('will not reissue for an admin who already has a password', async () => {
    const created = await bootstrapAdmin(first);
    if (created.status === 'refused') throw new Error('unexpected');
    await follow(created.token).expect(200);
    expect((await bootstrapAdmin({ ...first, reissue: true })).status).toBe('refused');
  });

  it('the link works once, signs the new admin in, and demands two-factor enrolment', async () => {
    const created = await bootstrapAdmin(first);
    if (created.status === 'refused') throw new Error('unexpected');

    const info = await api().get(`/api/auth/invite/${created.token}`).expect(200);
    expect(info.body).toMatchObject({ email: first.email, role: 'admin', twoFactorRequired: true });

    const res = await follow(created.token).expect(200);
    expect(res.body.mustEnrollTwoFactor).toBe(true);
    const cookie = (res.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;

    // Single use.
    await follow(created.token).expect(422);

    // Until a second factor exists, the rest of the app is closed.
    await api().get('/api/admin/users').set('Cookie', cookie).expect(403);

    // Enrol an authenticator app, as the setup screen does.
    const start = await api()
      .post('/api/auth/two-factor/start')
      .set('Cookie', cookie)
      .send({ currentPassword: PASSWORD })
      .expect(200);
    const confirm = await api()
      .post('/api/auth/two-factor/confirm')
      .set('Cookie', cookie)
      .send({ code: authenticator.generate(start.body.secret) })
      .expect(200);
    expect(confirm.body.recoveryCodes?.length ?? 0).toBeGreaterThan(0);

    await api().get('/api/admin/users').set('Cookie', cookie).expect(200);
  });

  it('only one of two concurrent runs creates an admin', async () => {
    const results = await Promise.allSettled([bootstrapAdmin(first), bootstrapAdmin({ ...first, email: 'b@example.org' })]);
    expect(await prisma.user.count({ where: { role: 'admin' } })).toBe(1);
    expect(results.some((r) => r.status === 'fulfilled')).toBe(true);
  });
});
