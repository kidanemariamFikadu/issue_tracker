import { describe, expect, it, vi } from 'vitest';
import { prisma } from '../../prisma.js';
import { deliverDueWebhooks } from '../../domain/webhooks.js';
import {
  ensureCounter,
  makeApplication,
  makeExternalReporter,
  makeIntegration,
  makeIssue,
  makeUser,
  signIn,
} from '../../test/factories.js';

/**
 * FR-12.10 - the server must not be aimed at the network behind it. The webhook
 * URL is typed in by an admin; these are the cases where it should not be trusted.
 */

async function admin() {
  return signIn(await makeUser({ role: 'admin' }));
}

describe('registering a webhook URL', () => {
  const bodyFor = (webhookUrl: string) => ({
    allowedOrigins: ['https://app.example.com'],
    webhookUrl,
  });

  it('refuses internal targets, plain http and embedded credentials', async () => {
    const a = await admin();
    const app = await makeApplication('Shop');
    for (const url of [
      'https://169.254.169.254/latest/meta-data/',
      'https://10.0.0.5/hook',
      // (localhost is allowed outside production on purpose, so it is not listed here;
      // the unit tests show it refused with allowLocal off.)
      'http://hooks.example.com/hook',
      'https://user:pw@hooks.example.com/hook',
      'https://intranet/hook',
    ]) {
      await a.post(`/api/admin/applications/${app.id}/integration`).send(bodyFor(url)).expect(422);
    }
    expect(await prisma.appIntegration.count()).toBe(0);
  });

  it('accepts a public address, and refuses to change it to an internal one', async () => {
    const a = await admin();
    const app = await makeApplication('Shop');
    await a
      .post(`/api/admin/applications/${app.id}/integration`)
      .send(bodyFor('https://93.184.216.34/hook'))
      .expect(201);

    await a
      .patch(`/api/admin/applications/${app.id}/integration`)
      .send({ webhookUrl: 'https://192.168.1.10/hook' })
      .expect(422);
    const stored = await prisma.appIntegration.findUnique({ where: { applicationId: app.id } });
    expect(stored?.webhookUrl).toBe('https://93.184.216.34/hook');
  });
});

describe('delivering a webhook', () => {
  async function queued(webhookUrl: string) {
    const app = await makeApplication('Shop');
    await makeIntegration(app, { webhookUrl });
    const ext = await makeExternalReporter(app, { externalUserId: 'u1', name: 'Almaz' });
    await ensureCounter(1);
    const issue = await makeIssue({ application: app, externalReporterId: ext.id });
    return prisma.webhookDelivery.create({
      data: {
        applicationId: app.id,
        event: 'issue.resolved',
        issueReportId: issue.id,
        payload: { event: 'issue.resolved' },
        nextAttemptAt: new Date(Date.now() - 1000),
      },
    });
  }

  it('does not call a URL that now resolves inside the network', async () => {
    // The row was saved when the name pointed somewhere public; DNS has changed since.
    const delivery = await queued('https://hooks.example.com/hook');
    const fetchSpy = vi.fn();
    await deliverDueWebhooks(new Date(), fetchSpy as unknown as typeof fetch, async () => ['10.0.0.8']);
    expect(fetchSpy).not.toHaveBeenCalled();
    const after = await prisma.webhookDelivery.findUnique({ where: { id: delivery.id } });
    expect(after?.deliveredAt).toBeNull();
    expect(after?.attempts).toBe(1);
    expect(after?.lastStatus).toMatch(/public address/);
  });

  it('does not call a URL stored as a metadata-service address at all', async () => {
    const delivery = await queued('https://169.254.169.254/latest/meta-data/');
    const fetchSpy = vi.fn();
    await deliverDueWebhooks(new Date(), fetchSpy as unknown as typeof fetch);
    expect(fetchSpy).not.toHaveBeenCalled();
    const after = await prisma.webhookDelivery.findUnique({ where: { id: delivery.id } });
    expect(after?.lastStatus).toMatch(/public address/);
  });

  it('never follows a redirect, and records a redirect as a failed attempt', async () => {
    const delivery = await queued('https://hooks.example.com/hook');
    const fetchSpy = vi.fn().mockResolvedValue(
      new Response(null, { status: 302, headers: { location: 'https://169.254.169.254/' } }),
    );
    await deliverDueWebhooks(new Date(), fetchSpy as unknown as typeof fetch, async () => ['93.184.216.34']);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0]![1]).toMatchObject({ redirect: 'manual', method: 'POST' });
    const after = await prisma.webhookDelivery.findUnique({ where: { id: delivery.id } });
    expect(after?.deliveredAt).toBeNull();
    expect(after?.lastStatus).toBe('HTTP 302');
  });

  it('still delivers to a public address', async () => {
    const delivery = await queued('https://hooks.example.com/hook');
    const fetchSpy = vi.fn().mockResolvedValue(new Response('ok', { status: 200 }));
    const result = await deliverDueWebhooks(new Date(), fetchSpy as unknown as typeof fetch, async () => [
      '93.184.216.34',
    ]);
    expect(result.delivered).toBe(1);
    const after = await prisma.webhookDelivery.findUnique({ where: { id: delivery.id } });
    expect(after?.deliveredAt).not.toBeNull();
  });
});
