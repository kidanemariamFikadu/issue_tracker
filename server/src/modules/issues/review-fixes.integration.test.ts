import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { env } from '../../env.js';
import { prisma } from '../../prisma.js';
import { notify } from '../../domain/notifications.js';
import {
  attachToApplication,
  ensureCounter,
  makeApplication,
  makeExternalReporter,
  makeIssue,
  makeUser,
  signIn,
} from '../../test/factories.js';

/**
 * Security review follow-ups: what a reporter-role account may read of a
 * module-filed issue (FR-3.6, FR-12.11), and a handful of input hardening checks.
 */

async function moduleIssue() {
  const app = await makeApplication('Shop');
  await ensureCounter(1);
  const reporter = await makeExternalReporter(app, {
    externalUserId: 'farmer-77',
    name: 'Abebe Kebede',
    email: 'abebe.secret@example.test',
    phone: '+251911555123',
  });
  const issue = await makeIssue({
    application: app,
    externalReporterId: reporter.id,
    issue: 'Cannot pay for seed',
    description: 'The payment page fails',
  });
  const dev = await makeUser({ role: 'dev' });
  const internal = await prisma.issueComment.create({
    data: {
      issueReportId: issue.id,
      comment: 'INTERNAL-ONLY zebra note',
      createdById: dev.id,
      visibleToReporter: false,
    },
  });
  const shared = await prisma.issueComment.create({
    data: {
      issueReportId: issue.id,
      comment: 'Public reply giraffe',
      createdById: dev.id,
      visibleToReporter: true,
    },
  });
  const member = await makeUser({ role: 'user' });
  await attachToApplication(member, app);
  return { app, reporter, issue, dev, internal, shared, member };
}

describe('module-filed issue as a non-staff account (FR-3.6, FR-12.11)', () => {
  it('hides internal comments from a reporter-role account, shows them to staff', async () => {
    const { issue, member } = await moduleIssue();

    const asUser = await (await signIn(member)).get(`/api/issues/${issue.id}/comments`).expect(200);
    const texts = asUser.body.data.map((c: { comment: string }) => c.comment);
    expect(texts).toEqual(['Public reply giraffe']);

    const admin = await signIn(await makeUser({ role: 'admin' }));
    const asAdmin = await admin.get(`/api/issues/${issue.id}/comments`).expect(200);
    expect(asAdmin.body.data).toHaveLength(2);
  });

  it('does not let a search find a module issue by contact details or internal text', async () => {
    const { member } = await moduleIssue();
    const user = await signIn(member);
    const count = async (q: string) =>
      (await user.get('/api/issues').query({ search: q }).expect(200)).body.data.length;

    expect(await count('abebe.secret')).toBe(0);
    expect(await count('555123')).toBe(0);
    expect(await count('farmer-77')).toBe(0);
    expect(await count('zebra')).toBe(0);
    // Still found by title and by a comment they may read.
    expect(await count('Cannot pay')).toBe(1);
    expect(await count('giraffe')).toBe(1);

    const admin = await signIn(await makeUser({ role: 'admin' }));
    for (const term of ['abebe.secret', '555123', 'farmer-77', 'zebra', 'Cannot pay']) {
      const res = await admin.get('/api/issues').query({ search: term }).expect(200);
      expect(res.body.data, term).toHaveLength(1);
    }
  });

  it('keeps an internal comment excerpt out of notification data', async () => {
    const { issue, dev, internal, shared } = await moduleIssue();
    const watcher = await makeUser({ role: 'dev' });
    await prisma.issueFollower.create({ data: { issueReportId: issue.id, userId: watcher.id } });

    await notify('comment.added', {
      issueId: issue.id,
      actorId: dev.id,
      actorName: dev.name,
      extra: { commentId: internal.id, excerpt: internal.comment },
    });
    await notify('comment.added', {
      issueId: issue.id,
      actorId: dev.id,
      actorName: dev.name,
      extra: { commentId: shared.id, excerpt: shared.comment },
    });
    const rows = await prisma.notification.findMany({ where: { notifiableId: watcher.id } });
    const data = rows.map((r) => r.data as Record<string, unknown>);
    expect(data.find((d) => d.commentId === internal.id)?.excerpt).toBeUndefined();
    expect(data.find((d) => d.commentId === shared.id)?.excerpt).toBe('Public reply giraffe');
  });

  it('serves a comment attachment only if the comment is live and readable', async () => {
    const { internal, shared, member, dev } = await moduleIssue();
    await fs.mkdir(path.join(env.storageRoot, 'comments'), { recursive: true });
    const make = async (commentId: string, name: string) => {
      const rel = path.join('comments', `${Date.now()}-${name}`);
      await fs.writeFile(path.join(env.storageRoot, rel), Buffer.from('hello log\n'));
      return prisma.commentAttachment.create({
        data: { comment: { connect: { id: commentId } }, path: rel, originalName: `${name}.log`, mimeType: 'text/plain', sizeBytes: 10 },
      });
    };
    const hidden = await make(internal.id, 'hidden');
    const open = await make(shared.id, 'open');
    const user = await signIn(member);
    const staff = await signIn(dev);

    await user.get(`/api/attachments/comments/${hidden.id}`).expect(404);
    await user.get(`/api/attachments/comments/${open.id}`).expect(200);
    await staff.get(`/api/attachments/comments/${hidden.id}`).expect(200);

    await prisma.issueComment.update({ where: { id: shared.id }, data: { deletedAt: new Date() } });
    await user.get(`/api/attachments/comments/${open.id}`).expect(404);
    await staff.get(`/api/attachments/comments/${open.id}`).expect(404);
  });
});

describe('issue detail for a non-staff viewer', () => {
  it('drops the agent phone and reduces original/duplicates to number only', async () => {
    const app = await makeApplication('Shop');
    await ensureCounter(1);
    const member = await makeUser({ role: 'user' });
    await attachToApplication(member, app);
    const staff = await makeUser({ role: 'dev' });
    const agent = await prisma.lershaAgent.create({
      data: { lershaId: 'A-1', firstName: 'Tigist', phone: '+251900000001' },
    });
    const original = await makeIssue({ application: app, creator: staff, issue: 'Original title' });
    const dup = await makeIssue({ application: app, creator: member, issue: 'Dup title' });
    await prisma.issueReport.update({
      where: { id: dup.id },
      data: { duplicateOfId: original.id, agentId: agent.id, status: 'closed', closeReason: 'duplicate' },
    });

    const user = await signIn(member);
    const asUser = (await user.get(`/api/issues/${dup.id}`).expect(200)).body;
    expect(asUser.agent.phone).toBeUndefined();
    expect(asUser.agent.firstName).toBe('Tigist');
    expect(asUser.original).toEqual({ id: original.id, issueNumber: original.issueNumber });

    const asUserOrig = (await user.get(`/api/issues/${original.id}`).expect(200)).body;
    expect(asUserOrig.duplicates).toEqual([{ id: dup.id, issueNumber: dup.issueNumber }]);

    const admin = await signIn(await makeUser({ role: 'admin' }));
    const asAdmin = (await admin.get(`/api/issues/${dup.id}`).expect(200)).body;
    expect(asAdmin.agent.phone).toBe('+251900000001');
    expect(asAdmin.original.issue).toBe('Original title');
    const adminOrig = (await admin.get(`/api/issues/${original.id}`).expect(200)).body;
    expect(adminOrig.duplicates[0].issue).toBe('Dup title');
  });
});

describe('moving an issue between applications (Q2)', () => {
  it('requires the reporter to be attached to the target application', async () => {
    const mine = await makeApplication('Mine');
    const other = await makeApplication('Other');
    const attached = await makeApplication('Attached');
    await ensureCounter(1);
    const member = await makeUser({ role: 'user' });
    await attachToApplication(member, mine);
    await attachToApplication(member, attached);
    const issue = await makeIssue({ application: mine, creator: member });
    const a = await signIn(member);

    await a.patch(`/api/issues/${issue.id}`).send({ applicationId: other.id }).expect(403);
    await a.patch(`/api/issues/${issue.id}`).send({ applicationId: attached.id }).expect(200);
    const row = await prisma.issueReport.findUniqueOrThrow({ where: { id: issue.id } });
    expect(row.applicationId).toBe(attached.id);
  });
});

describe('editing comments (FR-3.4)', () => {
  it('404s when the comment issue is soft-deleted or no longer visible', async () => {
    const app = await makeApplication('Shop');
    await ensureCounter(1);
    const member = await makeUser({ role: 'user' });
    await attachToApplication(member, app);
    const issue = await makeIssue({ application: app, creator: member });
    const c = await prisma.issueComment.create({
      data: { issueReportId: issue.id, comment: 'my words', createdById: member.id },
    });
    const a = await signIn(member);

    await a.patch(`/api/comments/${c.id}`).send({ comment: 'edited fine' }).expect(200);

    await prisma.issueReport.update({ where: { id: issue.id }, data: { deletedAt: new Date() } });
    await a.patch(`/api/comments/${c.id}`).send({ comment: 'edited again' }).expect(404);
    await a.delete(`/api/comments/${c.id}`).expect(404);

    // A comment author who can no longer see the issue gets a 404 as well.
    await prisma.issueReport.update({ where: { id: issue.id }, data: { deletedAt: null } });
    const stranger = await makeUser({ role: 'user' });
    const sc = await prisma.issueComment.create({
      data: { issueReportId: issue.id, comment: 'stranger words', createdById: stranger.id },
    });
    await (await signIn(stranger))
      .patch(`/api/comments/${sc.id}`)
      .send({ comment: 'still mine' })
      .expect(404);
  });
});

describe('input hardening', () => {
  it('manual links must be http or https', async () => {
    const admin = await signIn(await makeUser({ role: 'admin' }));
    for (const url of ['javascript:alert(1)', 'data:text/html,<b>x</b>', 'file:///etc/passwd']) {
      await admin.post('/api/admin/manuals').send({ title: 'M', url }).expect(422);
    }
    const ok = await admin
      .post('/api/admin/manuals')
      .send({ title: 'M', url: 'https://docs.example.com/a' })
      .expect(201);
    await admin.patch(`/api/admin/manuals/${ok.body.id}`).send({ url: 'javascript:alert(1)' }).expect(422);
    await admin.patch(`/api/admin/manuals/${ok.body.id}`).send({ url: 'http://docs.example.com/b' }).expect(200);
  });

  it('an empty colour resets to the default instead of being stored', async () => {
    const admin = await signIn(await makeUser({ role: 'admin' }));
    await admin.put('/api/admin/branding').send({ primaryColor: '#1d4ed8' }).expect(200);
    const res = await admin
      .put('/api/admin/branding')
      .send({ primaryColor: '', secondaryColor: '  ' })
      .expect(200);
    expect(res.body.customColors).toBe(false);
    const row = await prisma.branding.findUniqueOrThrow({ where: { id: 1 } });
    expect(row.primaryColor).toBeNull();
    expect(row.secondaryColor).toBeNull();
  });

  it('/similar caps the title length', async () => {
    const app = await makeApplication('Shop');
    const member = await makeUser({ role: 'user' });
    await attachToApplication(member, app);
    const a = await signIn(member);
    await a.get('/api/issues/similar').query({ applicationId: app.id, title: 'x'.repeat(256) }).expect(422);
    await a
      .get('/api/issues/similar')
      .query({ applicationId: app.id, title: Array.from({ length: 40 }, () => 'abcd').join(' ') })
      .expect(200);
  });

  it('a malformed id is a 404, not a 500', async () => {
    const a = await signIn(await makeUser({ role: 'user' }));
    const res = await a.get('/api/issues/not-a-uuid').expect(404);
    expect(res.body.error.code).toBe('not_found');
  });

  it('boolean query strings: "false" is false', async () => {
    const app = await makeApplication('Shop');
    await ensureCounter(1);
    const admin = await makeUser({ role: 'admin' });
    const other = await makeUser({ role: 'dev' });
    await makeIssue({ application: app, creator: admin });
    await makeIssue({ application: app, creator: other });
    const a = await signIn(admin);

    // `deleted=false` must not switch an admin into the deleted list.
    const live = await a.get('/api/issues').query({ deleted: 'false' }).expect(200);
    expect(live.body.data).toHaveLength(2);
    // `mine=false` must not narrow to the admin's own issues.
    const notMine = await a.get('/api/issues').query({ mine: 'false' }).expect(200);
    expect(notMine.body.data).toHaveLength(2);
    const mine = await a.get('/api/issues').query({ mine: 'true' }).expect(200);
    expect(mine.body.data).toHaveLength(1);
    await a.get('/api/issues').query({ mine: 'banana' }).expect(422);
  });
});
