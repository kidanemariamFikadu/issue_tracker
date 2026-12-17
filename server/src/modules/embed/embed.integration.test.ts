import { describe, expect, it } from 'vitest';
import { prisma } from '../../prisma.js';
import { signIdentityToken } from '../../domain/integrations.js';
import {
  api,
  attachToApplication,
  ensureCounter,
  makeApplication,
  makeExternalReporter,
  makeIntegration,
  makeIssue,
  makeUser,
  signIn,
} from '../../test/factories.js';

/**
 * FR-12 / NFR-9 - the module API, which is the only surface open to people with
 * no tracker account. These tests are mostly about what it refuses.
 */

async function scenario() {
  const application = await makeApplication('Embedded App');
  const { publicKey, secret } = await makeIntegration(application, {
    allowedOrigins: ['https://app.example.com'],
  });
  const reporter = await makeExternalReporter(application, {
    externalUserId: 'user-1',
    name: 'Almaz Worku',
    email: 'almaz@example.test',
  });
  await ensureCounter(1);

  const token = signIdentityToken(secret, publicKey, {
    sub: reporter.externalUserId,
    name: reporter.name,
    email: reporter.email ?? undefined,
  });

  const call = (path: string) => api().get(`/api/embed${path}`).set('x-app-key', publicKey);
  const authed = (path: string) => call(path).set('authorization', `Bearer ${token}`);

  return { application, publicKey, secret, reporter, token, call, authed };
}

describe('FR-12.2 - the front door', () => {
  it('refuses a request with no app key', async () => {
    await scenario();
    await api().get('/api/embed/issues').expect(401);
  });

  it('refuses an unknown app key', async () => {
    const { token } = await scenario();
    await api()
      .get('/api/embed/issues')
      .set('x-app-key', 'pk_nothing')
      .set('authorization', `Bearer ${token}`)
      .expect(401);
  });

  it('refuses a valid key with no identity token', async () => {
    const { call } = await scenario();
    await call('/issues').expect(401);
  });

  it('refuses a token signed with another secret', async () => {
    const { publicKey } = await scenario();
    const forged = signIdentityToken('sk_not_the_real_secret', publicKey, {
      sub: 'user-1',
      name: 'Mallory',
      email: 'm@example.test',
    });
    await api()
      .get('/api/embed/issues')
      .set('x-app-key', publicKey)
      .set('authorization', `Bearer ${forged}`)
      .expect(401);
  });

  it('refuses a token meant for a different app', async () => {
    const { secret } = await scenario();
    const other = await makeApplication('Other App');
    const { publicKey: otherKey } = await makeIntegration(other);

    // Signed with app one's secret, but claiming app two.
    const wrongAudience = signIdentityToken(secret, otherKey, {
      sub: 'user-1',
      name: 'Almaz',
      email: 'a@example.test',
    });
    await api()
      .get('/api/embed/issues')
      .set('x-app-key', otherKey)
      .set('authorization', `Bearer ${wrongAudience}`)
      .expect(401);
  });

  it('refuses an expired token', async () => {
    const { publicKey, secret } = await scenario();
    const expired = signIdentityToken(
      secret,
      publicKey,
      { sub: 'user-1', name: 'Almaz', email: 'a@example.test' },
      -60,
    );
    await api()
      .get('/api/embed/issues')
      .set('x-app-key', publicKey)
      .set('authorization', `Bearer ${expired}`)
      .expect(401);
  });

  it('stops serving once the integration is disabled', async () => {
    const { application, authed } = await scenario();
    await authed('/issues').expect(200);

    await prisma.appIntegration.update({
      where: { applicationId: application.id },
      data: { enabled: false },
    });
    await authed('/issues').expect(401);
  });

  /** FR-12.3 - the first valid token creates the reporter, later ones refresh it. */
  it('creates an external reporter on first sight and updates it after', async () => {
    const application = await makeApplication();
    const { publicKey, secret } = await makeIntegration(application);

    const first = signIdentityToken(secret, publicKey, {
      sub: 'brand-new',
      name: 'First Name',
      email: 'first@example.test',
    });
    await api()
      .get('/api/embed/issues')
      .set('x-app-key', publicKey)
      .set('authorization', `Bearer ${first}`)
      .expect(200);

    const created = await prisma.externalReporter.findFirstOrThrow({
      where: { externalUserId: 'brand-new' },
    });
    expect(created.name).toBe('First Name');

    const second = signIdentityToken(secret, publicKey, {
      sub: 'brand-new',
      name: 'Changed Name',
      phone: '+251911000000',
    });
    await api()
      .get('/api/embed/issues')
      .set('x-app-key', publicKey)
      .set('authorization', `Bearer ${second}`)
      .expect(200);

    const updated = await prisma.externalReporter.findFirstOrThrow({
      where: { externalUserId: 'brand-new' },
    });
    expect(updated.name).toBe('Changed Name');
    expect(updated.id).toBe(created.id);
  });
});

describe('FR-12.4 - allowed origins', () => {
  it('turns away a browser calling from an unlisted site', async () => {
    const { publicKey, token } = await scenario();
    await api()
      .get('/api/embed/issues')
      .set('x-app-key', publicKey)
      .set('authorization', `Bearer ${token}`)
      .set('origin', 'https://evil.test')
      .expect(403);
  });

  it('allows a listed one, and grants it CORS', async () => {
    const { publicKey, token } = await scenario();
    const response = await api()
      .get('/api/embed/issues')
      .set('x-app-key', publicKey)
      .set('authorization', `Bearer ${token}`)
      .set('origin', 'https://app.example.com')
      .expect(200);
    expect(response.headers['access-control-allow-origin']).toBe('https://app.example.com');
  });

  it('serves the hosted page with frame-ancestors from that list', async () => {
    const { publicKey } = await scenario();
    const response = await api().get(`/api/embed/module?key=${publicKey}`).expect(200);
    expect(response.headers['content-security-policy']).toContain(
      'frame-ancestors https://app.example.com',
    );
    // The page must never carry the secret.
    expect(response.text).not.toMatch(/sk_/);
  });
});

describe('FR-12.7 / NFR-9 - a reporter reaches only their own issues', () => {
  it('lists only their own, and 404s on anyone else’s', async () => {
    const { application, reporter, authed, publicKey, secret } = await scenario();

    const mine = await makeIssue({
      application,
      externalReporterId: reporter.id,
      issue: 'My own report',
    });

    const someoneElse = await makeExternalReporter(application, { externalUserId: 'user-2' });
    const theirs = await makeIssue({
      application,
      externalReporterId: someoneElse.id,
      issue: 'Not my report',
    });

    const staffReporter = await makeUser({ role: 'user' });
    const staffIssue = await makeIssue({ application, creator: staffReporter });

    const list = await authed('/issues').expect(200);
    expect(list.body.meta.total).toBe(1);
    expect(list.body.data[0].issueNumber).toBe(mine.issueNumber);

    await authed(`/issues/${mine.issueNumber}`).expect(200);
    // 404 rather than 403: a 403 would confirm the issue exists.
    await authed(`/issues/${theirs.issueNumber}`).expect(404);
    await authed(`/issues/${staffIssue.issueNumber}`).expect(404);

    // And they cannot comment on one either.
    await api()
      .post(`/api/embed/issues/${theirs.issueNumber}/comments`)
      .set('x-app-key', publicKey)
      .set('authorization', `Bearer ${signIdentityToken(secret, publicKey, {
        sub: reporter.externalUserId,
        name: reporter.name,
        email: reporter.email ?? undefined,
      })}`)
      .send({ comment: 'Trying to reach another user issue.' })
      .expect(404);
  });

  it('cannot reach the staff API with an app key', async () => {
    const { publicKey, token } = await scenario();
    await api()
      .get('/api/issues')
      .set('x-app-key', publicKey)
      .set('authorization', `Bearer ${token}`)
      .expect(401);
    await api()
      .get('/api/admin/users')
      .set('x-app-key', publicKey)
      .set('authorization', `Bearer ${token}`)
      .expect(401);
  });
});

describe('FR-3.6 - internal comments stay internal', () => {
  it('shows the reporter only visible comments and their own replies', async () => {
    const { application, reporter, authed } = await scenario();
    const issue = await makeIssue({
      application,
      externalReporterId: reporter.id,
      issue: 'A reported problem',
    });
    const staff = await makeUser({ role: 'dev' });

    await prisma.issueComment.createMany({
      data: [
        {
          issueReportId: issue.id,
          comment: 'INTERNAL: do not show this to the customer.',
          createdById: staff.id,
          visibleToReporter: false,
        },
        {
          issueReportId: issue.id,
          comment: 'We are looking into it, thank you.',
          createdById: staff.id,
          visibleToReporter: true,
        },
        {
          issueReportId: issue.id,
          comment: 'Thanks for the update.',
          externalReporterId: reporter.id,
          visibleToReporter: true,
        },
      ],
    });

    const response = await authed(`/issues/${issue.issueNumber}`).expect(200);
    const bodies = response.body.comments.map((c: { comment: string }) => c.comment);

    expect(bodies).toHaveLength(2);
    expect(bodies.join(' ')).not.toContain('INTERNAL');
    expect(bodies).toContain('We are looking into it, thank you.');
  });
});

describe('FR-12.9 - reopening from the module', () => {
  it('allows it inside the window and refuses it after', async () => {
    const { application, reporter, authed, publicKey, secret } = await scenario();

    const post = (number: string) =>
      api()
        .post(`/api/embed/issues/${number}/reopen`)
        .set('x-app-key', publicKey)
        .set(
          'authorization',
          `Bearer ${signIdentityToken(secret, publicKey, {
            sub: reporter.externalUserId,
            name: reporter.name,
            email: reporter.email ?? undefined,
          })}`,
        );

    const fresh = await makeIssue({
      application,
      externalReporterId: reporter.id,
      status: 'resolved',
      resolvedAt: new Date(Date.now() - 2 * 86_400_000),
    });
    const stale = await makeIssue({
      application,
      externalReporterId: reporter.id,
      status: 'resolved',
      resolvedAt: new Date(Date.now() - 20 * 86_400_000),
    });

    expect((await authed(`/issues/${fresh.issueNumber}`)).body.canReopen).toBe(true);
    expect((await authed(`/issues/${stale.issueNumber}`)).body.canReopen).toBe(false);

    await post(fresh.issueNumber).expect(200);
    const after = await prisma.issueReport.findUniqueOrThrow({ where: { id: fresh.id } });
    expect(after.status).toBe('open');

    const refused = await post(stale.issueNumber).expect(422);
    expect(refused.body.error.message).toMatch(/within 14 days/i);
  });
});

describe('FR-12.11 - reporter contact details', () => {
  it('reaches developers and admins, but not a staff reporter', async () => {
    const { application, reporter } = await scenario();
    const issue = await makeIssue({ application, externalReporterId: reporter.id });

    const staffReporter = await makeUser({ role: 'user' });
    await attachToApplication(staffReporter, application);

    const devView = await (await signIn(await makeUser({ role: 'dev' })))
      .get(`/api/issues/${issue.id}`)
      .expect(200);
    expect(devView.body.externalReporter.email).toBe('almaz@example.test');

    const reporterView = await (await signIn(staffReporter))
      .get(`/api/issues/${issue.id}`)
      .expect(200);
    expect(reporterView.body.externalReporter.name).toBe('Almaz Worku');
    expect(reporterView.body.externalReporter.email).toBeUndefined();
    expect(reporterView.body.externalReporter.phone).toBeUndefined();
  });
});

/**
 * Regression guards for two defects found in review. Both were cases where a
 * module-filed issue took a path written before external reporters existed.
 */
describe('module-filed issues on the staff screens', () => {
  it('keeps reporter contact details off the dashboard, as the list does', async () => {
    const { application, reporter } = await scenario();
    await makeIssue({ application, externalReporterId: reporter.id });

    const staffReporter = await makeUser({ role: 'user' });
    await attachToApplication(staffReporter, application);
    const agent = await signIn(staffReporter);

    const dashboard = await agent.get('/api/dashboard').expect(200);
    const shown = dashboard.body.recent.find(
      (i: { source: string }) => i.source === 'embed',
    );

    expect(shown.externalReporter.name).toBe('Almaz Worku');
    expect(shown.externalReporter.email).toBeUndefined();
    expect(shown.externalReporter.phone).toBeUndefined();
    expect(shown.externalReporter.externalUserId).toBeUndefined();
  });

  it('lists an untriaged module-filed issue in the triage report', async () => {
    const { application, reporter } = await scenario();
    const staffReporter = await makeUser({ role: 'user' });

    // Both untriaged and old enough to be overdue; one staff, one from the app.
    const old = new Date(Date.now() - 10 * 86_400_000);
    const fromStaff = await makeIssue({
      application,
      creator: staffReporter,
      createdAt: old,
    });
    const fromApp = await makeIssue({
      application,
      externalReporterId: reporter.id,
      createdAt: old,
    });

    const admin = await signIn(await makeUser({ role: 'admin' }));
    const report = await admin.get('/api/reports/triage').expect(200);
    const numbers = report.body.data.map((r: { issueNumber: string }) => r.issueNumber);

    expect(numbers).toContain(fromStaff.issueNumber);
    // An inner join on created_by used to drop this one silently.
    expect(numbers).toContain(fromApp.issueNumber);

    const row = report.body.data.find(
      (r: { issueNumber: string }) => r.issueNumber === fromApp.issueNumber,
    );
    expect(row.creator).toBe('Almaz Worku');
  });
});

describe('NFR-10 - a malformed or oversized body', () => {
  it('answers 400 on the module and the staff API, and never logs the body', async () => {
    const { publicKey, token } = await scenario();
    const user = await signIn(await makeUser({ role: 'user' }));
    const logged: unknown[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => void logged.push(...args);
    try {
      const broken = '{"issue": "Farmer Abebe 0911000000"';
      const embed = await api()
        .post('/api/embed/issues')
        .set('x-app-key', publicKey)
        .set('authorization', `Bearer ${token}`)
        .set('Content-Type', 'application/json')
        .send(broken)
        .expect(400);
      expect(embed.body.error.code).toBe('bad_request');
      // (An oversized body is covered by middleware/error.test.ts.)
      await user.post('/api/issues').set('Content-Type', 'application/json').send(broken).expect(400);
    } finally {
      console.error = original;
    }
    expect(logged.map(String).join(' ')).not.toContain('Abebe');
    expect(logged).toHaveLength(0);
  });
});
