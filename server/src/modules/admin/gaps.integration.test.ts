import { describe, expect, it } from 'vitest';
import { prisma } from '../../prisma.js';
import {
  ensureCounter,
  makeApplication,
  makeExternalReporter,
  makeIntegration,
  makeIssue,
  makeUser,
  signIn,
} from '../../test/factories.js';

/** FR-8.1, FR-8.2 and FR-12.10 - what the settings screens depend on. */

const admin = async () => signIn(await makeUser({ role: 'admin' }));

describe('FR-8.2 - an application anything is recorded against is deactivated, not deleted', () => {
  async function expectKept(applicationId: number, body: Record<string, unknown>) {
    const agent = await admin();
    const res = await agent.delete(`/api/admin/applications/${applicationId}`).expect(200);
    expect(res.body).toMatchObject({ deactivatedInstead: true, active: false, ...body });
    expect(await prisma.application.count({ where: { id: applicationId } })).toBe(1);
  }

  it('keeps one used only by an incident', async () => {
    const application = await makeApplication('Incidents only');
    const reporter = await makeUser({ role: 'dev' });
    const type = await prisma.incidentType.create({ data: { class: 'service', name: 'Outage' } });
    await prisma.incident.create({
      data: {
        number: 'INC-00001',
        class: 'service',
        typeId: type.id,
        title: 'Down',
        description: 'It is down.',
        severity: 'sev3',
        occurredAt: new Date(),
        detectedAt: new Date(),
        reporterId: reporter.id,
        applications: { create: { applicationId: application.id } },
      },
    });
    await expectKept(application.id, { incidents: 1 });
    expect(await prisma.incidentApplication.count()).toBe(1);
  });

  it('keeps one with external reporters, and one only registered for the module', async () => {
    const used = await makeApplication('Reporters');
    await makeExternalReporter(used);
    await expectKept(used.id, { externalReporters: 1 });
    expect(await prisma.externalReporter.count()).toBe(1);

    const registered = await makeApplication('Registered');
    await makeIntegration(registered);
    await expectKept(registered.id, { registeredForModule: true });
    expect(await prisma.appIntegration.count()).toBe(1);
  });

  it('still deletes one nothing uses', async () => {
    const application = await makeApplication('Unused');
    const agent = await admin();
    await agent.delete(`/api/admin/applications/${application.id}`).expect(204);
    expect(await prisma.application.count()).toBe(0);
  });
});

describe('FR-8.1 - a sole administrator', () => {
  it('may edit their own name, even when the unchanged role and state are resent', async () => {
    const user = await makeUser({ role: 'admin' });
    const agent = await signIn(user);
    const res = await agent
      .patch(`/api/admin/users/${user.id}`)
      .send({ name: 'New Name', role: 'admin', status: 'active' })
      .expect(200);
    expect(res.body.user.name).toBe('New Name');
  });

  it('still cannot give up the role or deactivate the account', async () => {
    const user = await makeUser({ role: 'admin' });
    const agent = await signIn(user);
    await agent.patch(`/api/admin/users/${user.id}`).send({ role: 'dev' }).expect(422);
    await agent.patch(`/api/admin/users/${user.id}`).send({ status: 'inactive' }).expect(422);
  });
});

describe('FR-12.10 - the delivery log', () => {
  it('lists undelivered webhooks to an administrator only', async () => {
    await ensureCounter(1);
    const application = await makeApplication('Shop');
    const reporter = await makeExternalReporter(application);
    const issue = await makeIssue({ application, externalReporterId: reporter.id });
    const row = { applicationId: application.id, issueReportId: issue.id, payload: {} };
    await prisma.webhookDelivery.create({
      data: { ...row, event: 'issue.closed', deliveredAt: new Date() },
    });
    await prisma.webhookDelivery.create({
      data: { ...row, event: 'issue.resolved', attempts: 8, lastStatus: 'HTTP 500 (giving up)' },
    });

    const path = `/api/admin/applications/${application.id}/webhook-deliveries?failedOnly=true`;
    const dev = await signIn(await makeUser({ role: 'dev' }));
    await dev.get(path).expect(403);
    const res = await (await admin()).get(path).expect(200);
    expect(res.body.data.map((d: { event: string }) => d.event)).toEqual(['issue.resolved']);
    expect(res.body).not.toHaveProperty('deliveryImplemented');
  });
});
