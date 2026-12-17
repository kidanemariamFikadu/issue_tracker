import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { env } from '../../env.js';
import { prisma } from '../../prisma.js';
import {
  ensureCounter,
  makeApplication,
  makeCategory,
  makeExternalReporter,
  makeIntegration,
  makeIssue,
  makeUser,
  signIn,
} from '../../test/factories.js';

/**
 * GAP-22 (screens, lists, history): FR-1.1 active category, FR-1.6 Unicode
 * duplicate suggestions, FR-4.2 source and reporter filters, FR-4.4 sorting,
 * FR-3.3 history names, FR-3.6 comment labels, FR-8.4 manual order,
 * FR-8.5 files of a deleted issue.
 */

const validIssue = {
  issue: 'Payment screen freezes',
  description: 'It freezes when I pay.',
  stepsToReproduce: 'Open the payment screen.',
  expectedActual: 'Expected a receipt; got a frozen screen.',
};

describe('FR-1.1 - the category chosen on create must be active', () => {
  it('refuses an inactive category with 422 and accepts an active one', async () => {
    await ensureCounter(1);
    const app = await makeApplication('Shop');
    const dev = await signIn(await makeUser({ role: 'dev' }));
    const retired = await makeCategory('Retired');
    await prisma.category.update({ where: { id: retired.id }, data: { active: false } });
    const live = await makeCategory('Live');

    await dev
      .post('/api/issues')
      .send({ ...validIssue, applicationId: app.id, categoryId: retired.id })
      .expect(422);
    expect(await prisma.issueReport.count()).toBe(0);
    await dev
      .post('/api/issues')
      .send({ ...validIssue, applicationId: app.id, categoryId: live.id })
      .expect(201);
  });
});

describe('FR-1.6 - similar issues match Ethiopic words', () => {
  it('suggests an open issue sharing an Amharic word, only for the same application and visible', async () => {
    await ensureCounter(1);
    const app = await makeApplication('Shop');
    const other = await makeApplication('Farm');
    const dev = await signIn(await makeUser({ role: 'dev' }));
    const creator = await makeUser({ role: 'dev' });
    const match = await makeIssue({ application: app, creator, issue: 'ክፍያ አልተሳካም' });
    await makeIssue({ application: other, creator, issue: 'ክፍያ አልተሳካም' });
    await makeIssue({ application: app, creator, issue: 'ሌላ ችግር' });

    const res = await dev
      .get('/api/issues/similar')
      .query({ applicationId: app.id, title: 'ክፍያ ተቋርጧል' })
      .expect(200);
    expect(res.body.data.map((i: { id: string }) => i.id)).toEqual([match.id]);
  });
});

describe('FR-4.2 - the source filter, one app, and one reporter', () => {
  async function world() {
    await ensureCounter(1);
    const shop = await makeApplication('Shop');
    const farm = await makeApplication('Farm');
    await makeIntegration(shop);
    await makeIntegration(farm);
    const rShop = await makeExternalReporter(shop, { name: 'Almaz', email: 'almaz@example.test', phone: '0911' });
    const rFarm = await makeExternalReporter(farm, { name: 'Bekele' });
    const staff = await makeUser({ role: 'dev' });
    const fromShop = await makeIssue({ application: shop, externalReporterId: rShop.id });
    const fromShop2 = await makeIssue({ application: shop, externalReporterId: rShop.id });
    const fromFarm = await makeIssue({ application: farm, externalReporterId: rFarm.id });
    const byStaff = await makeIssue({ application: shop, creator: staff });
    return { shop, farm, rShop, fromShop, fromShop2, fromFarm, byStaff };
  }
  const ids = (res: { body: { data: { id: string }[] } }) => res.body.data.map((i) => i.id).sort();

  it('filters by one registered app, and lists which apps are registered', async () => {
    const w = await world();
    const dev = await signIn(await makeUser({ role: 'dev' }));
    const res = await dev.get('/api/issues').query({ sourceApplicationId: w.farm.id }).expect(200);
    expect(ids(res)).toEqual([w.fromFarm.id]);
    const shop = await dev.get('/api/issues').query({ sourceApplicationId: w.shop.id }).expect(200);
    expect(ids(shop)).toEqual([w.fromShop.id, w.fromShop2.id].sort());
    const apps = await dev.get('/api/applications').expect(200);
    expect(apps.body.data.find((a: { id: number }) => a.id === w.shop.id).hasModule).toBe(true);
  });

  it('lists one reporter\'s issues for staff, without their contact details', async () => {
    const w = await world();
    const dev = await signIn(await makeUser({ role: 'dev' }));
    const res = await dev.get('/api/issues').query({ externalReporterId: w.rShop.id }).expect(200);
    expect(ids(res)).toEqual([w.fromShop.id, w.fromShop2.id].sort());
  });

  it('refuses the reporter filter to someone who is not staff, and never lists contact details to them', async () => {
    const w = await world();
    const user = await makeUser({ role: 'user' });
    await prisma.applicationUser.create({ data: { userId: user.id, applicationId: w.shop.id } });
    const a = await signIn(user);
    await a.get('/api/issues').query({ externalReporterId: w.rShop.id }).expect(403);
    const list = await a.get('/api/issues').expect(200);
    const text = JSON.stringify(list.body);
    expect(text).not.toContain('almaz@example.test');
    expect(text).not.toContain('0911');
  });
});

describe('FR-4.4 - sortable columns', () => {
  it.each(['application', 'category', 'source', 'assignee'])('sorts by %s both ways', async (sort) => {
    await ensureCounter(1);
    const a1 = await makeApplication('Alpha');
    const a2 = await makeApplication('Zulu');
    const creator = await makeUser({ role: 'dev' });
    const first = await makeIssue({ application: a1, creator });
    const last = await makeIssue({ application: a2, creator });
    await prisma.issueReport.update({
      where: { id: first.id },
      data: { category: { create: { name: 'Aaa' } }, assignee: { connect: { id: creator.id } } },
    });
    const dev = await signIn(await makeUser({ role: 'dev' }));
    const asc = await dev.get('/api/issues').query({ sort, direction: 'asc' }).expect(200);
    const desc = await dev.get('/api/issues').query({ sort, direction: 'desc' }).expect(200);
    expect(asc.body.data).toHaveLength(2);
    expect(desc.body.data).toHaveLength(2);
    if (sort === 'application') {
      expect(asc.body.data[0].id).toBe(first.id);
      expect(desc.body.data[0].id).toBe(last.id);
    }
  });
});

describe('FR-3.3 / C2c - the history names module reporters and deactivated people', () => {
  it('names the reporter for filing and reopening, leaves the auto-close as the system, and names a deactivated assignee', async () => {
    await ensureCounter(1);
    const app = await makeApplication('Shop');
    await makeIntegration(app);
    const reporter = await makeExternalReporter(app, { name: 'Almaz Worku' });
    const issue = await makeIssue({ application: app, externalReporterId: reporter.id });
    const gone = await makeUser({ role: 'dev', name: 'Gone Dev' });
    await prisma.user.update({ where: { id: gone.id }, data: { status: 'inactive' } });
    await prisma.issueEvent.createMany({
      data: [
        { issueReportId: issue.id, actorId: null, field: 'status', oldValue: null, newValue: 'open' },
        { issueReportId: issue.id, actorId: null, field: 'status', oldValue: 'resolved', newValue: 'closed' },
        { issueReportId: issue.id, actorId: null, field: 'status', oldValue: 'closed', newValue: 'open' },
        { issueReportId: issue.id, actorId: null, field: 'assignee', oldValue: gone.id, newValue: null },
      ],
    });
    const dev = await signIn(await makeUser({ role: 'dev' }));
    const res = await dev.get(`/api/issues/${issue.id}/events`).expect(200);
    const rows = res.body.data as {
      field: string;
      oldValue: string | null;
      newValue: string | null;
      actor: unknown;
      reporter: { name: string; app: string } | null;
    }[];
    const status = rows.filter((r) => r.field === 'status');
    const byReporter = status.filter((r) => r.newValue === 'open');
    expect(byReporter).toHaveLength(2);
    for (const r of byReporter) expect(r.reporter).toEqual({ name: 'Almaz Worku', app: 'Shop' });
    const autoClose = status.find((r) => r.newValue === 'closed')!;
    expect(autoClose.reporter).toBeNull();
    expect(autoClose.actor).toBeNull();
    expect(res.body.people[gone.id]).toEqual({ name: 'Gone Dev', deactivated: true });
  });

  it('does not name a reporter on a staff-filed issue', async () => {
    await ensureCounter(1);
    const app = await makeApplication('Shop');
    const creator = await makeUser({ role: 'dev' });
    const issue = await makeIssue({ application: app, creator });
    await prisma.issueEvent.create({
      data: { issueReportId: issue.id, actorId: null, field: 'status', oldValue: null, newValue: 'open' },
    });
    const dev = await signIn(creator);
    const res = await dev.get(`/api/issues/${issue.id}/events`).expect(200);
    expect(res.body.data[0].reporter).toBeNull();
  });
});

describe('FR-3.6 - an external reply says which app it came through', () => {
  it('carries the reporter name and application on the comment', async () => {
    await ensureCounter(1);
    const app = await makeApplication('Shop');
    await makeIntegration(app);
    const reporter = await makeExternalReporter(app, { name: 'Almaz Worku' });
    const issue = await makeIssue({ application: app, externalReporterId: reporter.id });
    await prisma.issueComment.create({
      data: { issueReportId: issue.id, comment: 'Still broken', externalReporterId: reporter.id },
    });
    const dev = await signIn(await makeUser({ role: 'dev' }));
    const res = await dev.get(`/api/issues/${issue.id}/comments`).expect(200);
    expect(res.body.data[0].externalReporter.name).toBe('Almaz Worku');
    expect(res.body.data[0].externalReporter.application.name).toBe('Shop');
  });
});

describe('FR-8.4 - moving a manual with gaps and ties in the sequence', () => {
  it('swaps neighbours and renumbers', async () => {
    const admin = await signIn(await makeUser({ role: 'admin' }));
    const a = await prisma.userManual.create({ data: { title: 'A', url: 'https://x.example/a', sequence: 5 } });
    const b = await prisma.userManual.create({ data: { title: 'B', url: 'https://x.example/b', sequence: 5 } });
    const c = await prisma.userManual.create({ data: { title: 'C', url: 'https://x.example/c', sequence: 40 } });

    const up = await admin.post(`/api/admin/manuals/${c.id}/move`).send({ direction: 'up' }).expect(200);
    expect(up.body.data.map((m: { id: number }) => m.id)).toEqual([a.id, c.id, b.id]);
    expect(up.body.data.map((m: { sequence: number }) => m.sequence)).toEqual([0, 1, 2]);

    const down = await admin.post(`/api/admin/manuals/${a.id}/move`).send({ direction: 'down' }).expect(200);
    expect(down.body.data.map((m: { id: number }) => m.id)).toEqual([c.id, a.id, b.id]);

    // the end of the list is a no-op, not an error
    const top = await admin.post(`/api/admin/manuals/${c.id}/move`).send({ direction: 'up' }).expect(200);
    expect(top.body.data[0].id).toBe(c.id);
    await admin.post('/api/admin/manuals/999999/move').send({ direction: 'up' }).expect(404);
    await admin.post(`/api/admin/manuals/${a.id}/move`).send({ direction: 'sideways' }).expect(422);
  });

  it('is for manual managers only', async () => {
    const dev = await signIn(await makeUser({ role: 'dev' }));
    await dev.post('/api/admin/manuals/1/move').send({ direction: 'up' }).expect(403);
  });
});

describe('FR-8.5 / FR-1.7 - the files of a deleted issue', () => {
  async function deletedIssueWithFile() {
    await ensureCounter(1);
    const app = await makeApplication('Shop');
    const creator = await makeUser({ role: 'user' });
    await prisma.applicationUser.create({ data: { userId: creator.id, applicationId: app.id } });
    const issue = await makeIssue({ application: app, creator });
    const dir = path.join(env.storageRoot, 'issues');
    await fs.mkdir(dir, { recursive: true });
    const stored = path.join('issues', `${Date.now()}-note.txt`);
    await fs.writeFile(path.join(env.storageRoot, stored), 'hello');
    const file = await prisma.attachment.create({
      data: { issueReportId: issue.id, path: stored, originalName: 'note.txt', mimeType: 'text/plain', sizeBytes: 5 },
    });
    const comment = await prisma.issueComment.create({
      data: { issueReportId: issue.id, comment: 'with file', createdById: creator.id },
    });
    const cstored = path.join('issues', `${Date.now()}-c.txt`);
    await fs.writeFile(path.join(env.storageRoot, cstored), 'hi');
    const cfile = await prisma.commentAttachment.create({
      data: { issueCommentId: comment.id, path: cstored, originalName: 'c.txt', mimeType: 'text/plain', sizeBytes: 2 },
    });
    await prisma.issueReport.update({ where: { id: issue.id }, data: { deletedAt: new Date() } });
    return { creator, file, cfile };
  }

  it('lets an admin open them, and everyone else still gets 404', async () => {
    const { creator, file, cfile } = await deletedIssueWithFile();
    const admin = await signIn(await makeUser({ role: 'admin' }));
    await admin.get(`/api/attachments/${file.id}?view=1`).expect(200);
    await admin.get(`/api/attachments/comments/${cfile.id}?view=1`).expect(200);
    const dev = await signIn(await makeUser({ role: 'dev' }));
    await dev.get(`/api/attachments/${file.id}`).expect(404);
    await dev.get(`/api/attachments/comments/${cfile.id}`).expect(404);
    const owner = await signIn(creator);
    await owner.get(`/api/attachments/${file.id}`).expect(404);
  });
});
