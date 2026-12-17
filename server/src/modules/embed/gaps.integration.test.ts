import { describe, expect, it } from 'vitest';
import { prisma } from '../../prisma.js';
import { env } from '../../env.js';
import { signIdentityToken } from '../../domain/integrations.js';
import {
  api,
  ensureCounter,
  makeApplication,
  makeExternalReporter,
  makeIntegration,
  makeIssue,
  makeUser,
  signIn,
} from '../../test/factories.js';

/** FR-12.4 (cross-origin), FR-12.6 (app context) and FR-12.10 (the unread badge). */

const APP_ORIGIN = 'https://app.example.com';

async function scenario() {
  const application = await makeApplication('Embedded App');
  const { publicKey, secret } = await makeIntegration(application, { allowedOrigins: [APP_ORIGIN] });
  const reporter = await makeExternalReporter(application, { externalUserId: 'user-1' });
  await ensureCounter(1);
  const token = signIdentityToken(secret, publicKey, {
    sub: reporter.externalUserId,
    name: reporter.name,
    email: reporter.email ?? undefined,
  });
  const headers = { 'x-app-key': publicKey, authorization: `Bearer ${token}` };
  return { application, publicKey, reporter, headers };
}

const preflight = (path: string, origin: string) =>
  api()
    .options(path)
    .set('Origin', origin)
    .set('Access-Control-Request-Method', 'POST')
    .set('Access-Control-Request-Headers', 'authorization,x-app-key');

describe('FR-12.4 - cross-origin calls to the module API', () => {
  it('answers the preflight for a registered app origin, without credentials', async () => {
    await scenario();
    const res = await preflight('/api/embed/issues', APP_ORIGIN).expect(204);
    expect(res.headers['access-control-allow-origin']).toBe(APP_ORIGIN);
    expect(res.headers['access-control-allow-headers']).toMatch(/authorization/);
    expect(res.headers['access-control-allow-headers']).toMatch(/x-app-key/);
    expect(res.headers['access-control-allow-methods']).toMatch(/POST/);
    expect(res.headers['access-control-allow-credentials']).toBeUndefined();
  });

  it('gives no permission to an origin on no list, or on a disabled registration', async () => {
    const { application } = await scenario();
    const unknown = await preflight('/api/embed/issues', 'https://evil.example.com').expect(204);
    expect(unknown.headers['access-control-allow-origin']).toBeUndefined();

    await prisma.appIntegration.update({
      where: { applicationId: application.id },
      data: { enabled: false },
    });
    const disabled = await preflight('/api/embed/issues', APP_ORIGIN).expect(204);
    expect(disabled.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('holds the real request to the list of the app whose key it carries', async () => {
    const { headers } = await scenario();
    const ok = await api().get('/api/embed/issues').set(headers).set('Origin', APP_ORIGIN).expect(200);
    expect(ok.headers['access-control-allow-origin']).toBe(APP_ORIGIN);

    const other = await makeApplication('Other');
    await makeIntegration(other, { allowedOrigins: ['https://other.example.com'] });
    const crossed = await api()
      .get('/api/embed/issues')
      .set(headers)
      .set('Origin', 'https://other.example.com')
      .expect(403);
    expect(crossed.headers['access-control-allow-origin']).toBeUndefined();

    // An allowed site can read why it was refused.
    const stale = await api()
      .get('/api/embed/issues')
      .set('x-app-key', headers['x-app-key'])
      .set('authorization', 'Bearer nonsense')
      .set('Origin', APP_ORIGIN)
      .expect(401);
    expect(stale.headers['access-control-allow-origin']).toBe(APP_ORIGIN);
  });

  it('leaves the rest of the API to the web app’s origin only', async () => {
    await scenario();
    const res = await preflight('/api/issues', APP_ORIGIN);
    expect(res.headers['access-control-allow-origin']).toBe(env.WEB_ORIGIN);
  });
});

describe('FR-12.6 - what the host app sends is stored and shown to staff', () => {
  it('keeps the context given with a report', async () => {
    const { headers } = await scenario();
    const context = {
      appVersion: '4.2.0',
      platform: 'ios',
      osVersion: '17',
      deviceModel: 'iPhone',
      screen: '/pay',
      language: 'am',
    };
    const created = await api()
      .post('/api/embed/issues')
      .set(headers)
      .send({ issue: 'Payment fails', description: 'It spins forever.', clientContext: context })
      .expect(201);
    expect(created.body).not.toHaveProperty('clientContext');

    const dev = await signIn(await makeUser({ role: 'dev' }));
    const read = await dev.get(`/api/issues/${created.body.id}`).expect(200);
    expect(read.body.clientContext).toEqual(context);
  });
});

describe('FR-12.10 - what counts as unread', () => {
  type Unread = { activity: { issueNumber: string; activityAt: string }[] };
  const unread = async (headers: Record<string, string>, since = '') =>
    (await api().get(`/api/embed/unread${since}`).set(headers).expect(200)).body as Unread & {
      issuesWithNewComments: number;
      issuesWithStatusChanges: number;
    };

  it('counts neither filing, internal notes nor the reporter’s own reply and reopen', async () => {
    const { headers } = await scenario();
    const created = await api()
      .post('/api/embed/issues')
      .set(headers)
      .send({ issue: 'Payment fails', description: 'It spins forever.' })
      .expect(201);
    const number = created.body.issueNumber as string;
    expect(await unread(headers)).toMatchObject({
      activity: [],
      issuesWithNewComments: 0,
      issuesWithStatusChanges: 0,
    });

    const dev = await signIn(await makeUser({ role: 'dev' }));
    await dev.post(`/api/issues/${created.body.id}/comments`).send({ comment: 'Internal' }).expect(201);
    await api()
      .post(`/api/embed/issues/${number}/comments`)
      .set(headers)
      .send({ comment: 'Any news?' })
      .expect(201);
    expect((await unread(headers)).activity).toEqual([]);

    await dev.patch(`/api/issues/${created.body.id}/status`).send({ status: 'in_progress' }).expect(200);
    await dev.patch(`/api/issues/${created.body.id}/status`).send({ status: 'resolved' }).expect(200);
    const moved = await unread(headers);
    expect(moved.issuesWithStatusChanges).toBe(1);
    expect(moved.activity.map((a) => a.issueNumber)).toEqual([number]);
    const seenAt = moved.activity[0]!.activityAt;

    const detail = await api().get(`/api/embed/issues/${number}`).set(headers).expect(200);
    expect(detail.body.activityAt).toBe(seenAt);

    await api().post(`/api/embed/issues/${number}/reopen`).set(headers).expect(200);
    expect((await unread(headers, `?since=${seenAt}`)).activity).toEqual([]);
  });

  it('counts a note that was made readable after it was written', async () => {
    const { application, reporter, headers } = await scenario();
    const issue = await makeIssue({ application, externalReporterId: reporter.id });
    const dev = await signIn(await makeUser({ role: 'dev' }));
    const note = await dev
      .post(`/api/issues/${issue.id}/comments`)
      .send({ comment: 'We are on it' })
      .expect(201);
    const since = `?since=${new Date().toISOString()}`;
    expect((await unread(headers, since)).activity).toEqual([]);

    await new Promise((resolve) => setTimeout(resolve, 20));
    await dev
      .patch(`/api/comments/${note.body.id}`)
      .send({ comment: 'We are on it', visibleToReporter: true })
      .expect(200);
    expect((await unread(headers, since)).issuesWithNewComments).toBe(1);
  });

  it('never reports another reporter’s issue', async () => {
    const { application, headers } = await scenario();
    const other = await makeExternalReporter(application, { externalUserId: 'user-2' });
    const issue = await makeIssue({ application, externalReporterId: other.id });
    await prisma.issueComment.create({
      data: { issueReportId: issue.id, comment: 'For someone else', visibleToReporter: true, externalReporterId: other.id },
    });
    expect((await unread(headers)).activity).toEqual([]);
  });
});

describe('FR-12.12 - the not-available page', () => {
  it('is English by default and follows Accept-Language, with a 404', async () => {
    const en = await api().get('/api/embed/module?key=pk_nope').expect(404);
    expect(en.text).toContain('This reporting form is not available.');
    expect(en.text).toContain('try again');

    const om = await api().get('/api/embed/module?key=pk_nope').set('Accept-Language', 'om').expect(404);
    expect(om.text).toContain('lang="om"');
    expect(om.text).not.toContain('This reporting form is not available.');

    const unknown = await api().get('/api/embed/module?key=pk_nope').set('Accept-Language', 'xx').expect(404);
    expect(unknown.text).toContain('This reporting form is not available.');
  });
});
