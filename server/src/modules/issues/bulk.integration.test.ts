import { describe, expect, it } from 'vitest';
import { prisma } from '../../prisma.js';
import { ensureCounter, makeApplication, makeIssue, makeUser, signIn } from '../../test/factories.js';

/** FR-2.9 - bulk triage: no-change requests and reopen-with-assignment. */
async function world() {
  await ensureCounter(1);
  const app = await makeApplication();
  const owner = await makeUser({ role: 'user' });
  const dev = await makeUser({ role: 'dev' });
  const admin = await signIn(await makeUser({ role: 'admin' }));
  return { app, owner, dev, admin };
}

describe('POST /issues/bulk - a change to the values an issue already has', () => {
  it('is skipped as "no change" and tells nobody', async () => {
    const { app, owner, admin } = await world();
    const issue = await makeIssue({ application: app, creator: owner, priority: 'high' });
    const res = await admin.post('/api/issues/bulk').send({ issueIds: [issue.id], priority: 'high' }).expect(200);
    expect(res.body.applied).toEqual([]);
    expect(res.body.skipped).toEqual([
      { id: issue.id, issueNumber: issue.issueNumber, reason: expect.stringMatching(/^No change/) },
    ]);
    expect(await prisma.issueEvent.count({ where: { issueReportId: issue.id } })).toBe(0);
    expect(await prisma.notification.count({ where: { notifiableId: owner.id } })).toBe(0);
  });

  it('applies only the fields that differ and records only those', async () => {
    const { app, owner, admin } = await world();
    const issue = await makeIssue({ application: app, creator: owner, priority: 'high' });
    const res = await admin
      .post('/api/issues/bulk')
      .send({ issueIds: [issue.id], priority: 'high', status: 'in_progress' })
      .expect(200);
    expect(res.body.applied).toHaveLength(1);
    const events = await prisma.issueEvent.findMany({ where: { issueReportId: issue.id } });
    expect(events.map((e) => e.field)).toEqual(['status']);
  });
});

describe('POST /issues/bulk - reopen and assign in one call', () => {
  it('judges the assignment against the status after the change', async () => {
    const { app, owner, dev, admin } = await world();
    const issue = await makeIssue({ application: app, creator: owner, status: 'resolved', resolvedAt: new Date() });
    const res = await admin
      .post('/api/issues/bulk')
      .send({ issueIds: [issue.id], status: 'open', assignedTo: dev.id })
      .expect(200);
    expect(res.body.skipped).toEqual([]);
    expect(await prisma.issueReport.findUniqueOrThrow({ where: { id: issue.id } })).toMatchObject({
      status: 'open',
      assignedTo: dev.id,
    });
  });

  it('still refuses to assign an issue that stays resolved', async () => {
    const { app, owner, dev, admin } = await world();
    const issue = await makeIssue({ application: app, creator: owner, status: 'resolved', resolvedAt: new Date() });
    const res = await admin.post('/api/issues/bulk').send({ issueIds: [issue.id], assignedTo: dev.id }).expect(200);
    expect(res.body.applied).toEqual([]);
    expect(res.body.skipped[0].reason).toMatch(/cannot be reassigned/);
  });
});
