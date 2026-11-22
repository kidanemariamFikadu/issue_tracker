import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { env } from '../../env.js';
import { prisma } from '../../prisma.js';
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
import { signIdentityToken } from '../../domain/integrations.js';

/** NFR-3 - a stored file can be viewed, not only downloaded, and only by who may see the issue. */

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');

async function store(name: string, bytes: Buffer, mime: string, issueId: string) {
  const dir = path.join(env.storageRoot, 'issues');
  await fs.mkdir(dir, { recursive: true });
  const stored = path.join('issues', `${Date.now()}-${Math.random().toString(16).slice(2)}-${name}`);
  await fs.writeFile(path.join(env.storageRoot, stored), bytes);
  return prisma.attachment.create({
    data: {
      issueReportId: issueId,
      path: stored,
      originalName: name,
      mimeType: mime,
      sizeBytes: bytes.length,
    },
  });
}

async function setup() {
  const reporter = await makeUser({ role: 'user' });
  const stranger = await makeUser({ role: 'user' });
  const app = await makeApplication('Shop');
  await ensureCounter(1);
  const issue = await makeIssue({ application: app, creator: reporter });
  return { reporter, stranger, app, issue };
}

describe('GET /attachments/:id', () => {
  it('serves a file whose name is not Latin-1 with a 200', async () => {
    const { reporter, issue } = await setup();
    const name = '\u1230\u120b\u121d.pdf';
    const pdf = await store(name, PDF, 'application/pdf', issue.id);
    const res = await (await signIn(reporter)).get(`/api/attachments/${pdf.id}`).expect(200);
    expect(res.headers['content-disposition']).toContain(`filename*=UTF-8''%E1%88%B0`);
    expect(res.headers['content-disposition']).toMatch(/^[\x20-\x7e]*$/);
  });

  it('downloads a PDF by default and shows it inline with ?view=1', async () => {
    const { reporter, issue } = await setup();
    const pdf = await store('report.pdf', PDF, 'application/pdf', issue.id);
    const a = await signIn(reporter);

    const download = await a.get(`/api/attachments/${pdf.id}`).expect(200);
    expect(download.headers['content-disposition']).toMatch(/^attachment;/);
    expect(download.headers['content-security-policy']).toContain('sandbox');

    const view = await a.get(`/api/attachments/${pdf.id}?view=1`).expect(200);
    expect(view.headers['content-disposition']).toMatch(/^inline;/);
    expect(view.headers['content-type']).toBe('application/pdf');
    expect(view.headers['x-content-type-options']).toBe('nosniff');
    expect(view.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(view.headers['content-security-policy']).not.toContain('sandbox');
  });

  it('shows a text log as plain text, and leaves an image as it was', async () => {
    const { reporter, issue } = await setup();
    const log = await store(
      'app.log',
      Buffer.from('line 1\nline 2 <script>alert(1)</script>\n'),
      'text/plain',
      issue.id,
    );
    const png = await store('a.png', Buffer.from([0x89, 0x50, 0x4e, 0x47]), 'image/png', issue.id);
    const a = await signIn(reporter);

    const view = await a.get(`/api/attachments/${log.id}?view=1`).expect(200);
    expect(view.headers['content-type']).toBe('text/plain; charset=utf-8');
    expect(view.headers['content-disposition']).toMatch(/^inline;/);
    expect(view.headers['content-security-policy']).toContain('sandbox');
    expect(view.text).toContain('<script>'); // bytes untouched; the viewer renders them as text

    const img = await a.get(`/api/attachments/${png.id}`).expect(200);
    expect(img.headers['content-disposition']).toMatch(/^inline;/);
  });

  it('still hides the file from someone who cannot see the issue, view or not', async () => {
    const { stranger, issue } = await setup();
    const pdf = await store('secret.pdf', PDF, 'application/pdf', issue.id);
    const a = await signIn(stranger);
    await a.get(`/api/attachments/${pdf.id}?view=1`).expect(404);
    await a.get(`/api/attachments/${pdf.id}`).expect(404);
    await api().get(`/api/attachments/${pdf.id}?view=1`).expect(401);
  });

  it('answers 410 for a purged file even when asked to view it', async () => {
    const { reporter, issue } = await setup();
    const pdf = await store('old.pdf', PDF, 'application/pdf', issue.id);
    await prisma.attachment.update({ where: { id: pdf.id }, data: { purgedAt: new Date() } });
    await (await signIn(reporter)).get(`/api/attachments/${pdf.id}?view=1`).expect(410);
  });
});

describe('GET /embed/attachments/:id', () => {
  it('lets the external reporter view their own PDF, and nobody else', async () => {
    const app = await makeApplication('Embedded');
    const { publicKey, secret } = await makeIntegration(app, {
      allowedOrigins: ['https://app.example.com'],
    });
    const mine = await makeExternalReporter(app, {
      externalUserId: 'u1',
      name: 'Almaz',
      email: 'a@example.test',
    });
    const theirs = await makeExternalReporter(app, {
      externalUserId: 'u2',
      name: 'Abebe',
      email: 'b@example.test',
    });
    await ensureCounter(1);
    const issue = await makeIssue({ application: app, externalReporterId: mine.id });
    const pdf = await store('mine.pdf', PDF, 'application/pdf', issue.id);

    const token = (u: typeof mine) =>
      signIdentityToken(secret, publicKey, {
        sub: u.externalUserId,
        name: u.name,
        email: u.email ?? undefined,
      });
    const get = (u: typeof mine, q = '') =>
      api()
        .get(`/api/embed/attachments/${pdf.id}${q}`)
        .set('x-app-key', publicKey)
        .set('authorization', `Bearer ${token(u)}`);

    const dl = await get(mine).expect(200);
    expect(dl.headers['content-disposition']).toMatch(/^attachment;/);
    const view = await get(mine, '?view=1').expect(200);
    expect(view.headers['content-disposition']).toMatch(/^inline;/);
    await get(theirs, '?view=1').expect(404);
  });
});
