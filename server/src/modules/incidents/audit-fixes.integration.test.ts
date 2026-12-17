import { describe, expect, it } from 'vitest';
import type { IncidentClass } from '@prisma/client';
import { prisma } from '../../prisma.js';
import { attachToApplication, makeApplication, makeUser, signIn, type Agent } from '../../test/factories.js';

/**
 * FR-13.7 / FR-13.8 / NFR-10 - a lead who can no longer lead hands over, and
 * keeps no lead rights; and notices about an incident the viewer can no longer
 * see are not listed or counted.
 */

const HOUR = 3_600_000;

async function world() {
  const [service, security, fieldSafety] = await Promise.all([
    prisma.incidentType.create({ data: { class: 'service', name: 'Outage' } }),
    prisma.incidentType.create({ data: { class: 'security', name: 'Data exposure' } }),
    prisma.incidentType.create({ data: { class: 'field_safety', name: 'Injury or accident' } }),
  ]);
  const app = await makeApplication('Shop');
  const admin = await makeUser({ role: 'admin' });
  const dev = await makeUser({ role: 'dev' });
  const reporter = await makeUser({ role: 'user' });
  await attachToApplication(reporter, app);
  return {
    types: { service, security, field_safety: fieldSafety },
    app,
    users: { admin, dev, reporter },
    as: { admin: await signIn(admin), dev: await signIn(dev), reporter: await signIn(reporter) },
  };
}
type World = Awaited<ReturnType<typeof world>>;

const DETAILS = {
  service: { userImpact: 'Could not sign in', usersAffected: 0, stillHappening: true },
  security: { dataInvolved: 'Customer list', personalData: 'yes', howDiscovered: 'Alert from host' },
  field_safety: {
    peopleInvolved: 'One farmer',
    anyoneHurt: true,
    authoritiesInformed: false,
    immediateAction: 'First aid given',
  },
} as const;

async function report(w: World, cls: IncidentClass, agent: Agent = w.as.reporter) {
  const now = Date.now();
  const res = await agent.post('/api/incidents').send({
    class: cls,
    typeId: w.types[cls].id,
    title: `A ${cls} incident`,
    description: 'Something happened that needs a response.',
    severity: 'sev3',
    occurredAt: new Date(now - 3 * HOUR).toISOString(),
    detectedAt: new Date(now - 2 * HOUR).toISOString(),
    details: DETAILS[cls],
    ...(cls === 'service' ? { applicationIds: [w.app.id] } : {}),
    ...(cls === 'field_safety' ? { region: 'Oromia', location: 'Adama market' } : {}),
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { id: string; number: string };
}

async function led(w: World, cls: IncidentClass) {
  const inc = await report(w, cls);
  await w.as.admin.patch(`/api/incidents/${inc.id}/lead`).send({ leadId: w.users.dev.id }).expect(200);
  return inc;
}

describe('FR-13.7 - a lead who is deactivated or demoted', () => {
  it('hands open incidents to the admin making the change, with timeline, access log and notice', async () => {
    const w = await world();
    const open = await led(w, 'security');
    const closed = await led(w, 'security');
    await prisma.incident.update({ where: { id: closed.id }, data: { status: 'closed' } });

    await w.as.admin.patch(`/api/admin/users/${w.users.dev.id}`).send({ status: 'inactive' }).expect(200);

    const after = await prisma.incident.findUniqueOrThrow({ where: { id: open.id } });
    expect(after.leadId).toBe(w.users.admin.id);
    // The closed record keeps its historical lead.
    expect((await prisma.incident.findUniqueOrThrow({ where: { id: closed.id } })).leadId).toBe(w.users.dev.id);

    const event = await prisma.incidentEvent.findFirst({
      where: { incidentId: open.id, kind: 'lead', toValue: w.users.admin.id },
    });
    expect(event).toMatchObject({ actorId: w.users.admin.id, fromValue: w.users.dev.id, shared: true });
    expect(
      await prisma.incidentAccessLog.count({
        where: { incidentId: open.id, userId: w.users.admin.id, action: 'lead_changed' },
      }),
    ).toBe(2); // once when the dev was made lead, once for the handover
    const told = await prisma.notification.findMany({
      where: { notifiableId: w.users.reporter.id, type: 'incident.lead' },
    });
    expect(told.filter((n) => (n.data as { incidentId: string }).incidentId === open.id)).toHaveLength(2);
  });

  it('hands over on a demotion to reporter, and the demoted lead of a closed record loses lead rights', async () => {
    const w = await world();
    const open = await led(w, 'service');
    const closed = await led(w, 'field_safety');
    await prisma.incidentPerson.create({
      data: { incidentId: closed.id, role: 'injured', name: 'Abebe Kebede', contact: '0911000000' },
    });
    // While a developer, the lead sees the people involved.
    const before = await w.as.dev.get(`/api/incidents/${closed.id}`).expect(200);
    expect(before.body.people).toHaveLength(1);
    await prisma.incident.update({ where: { id: closed.id }, data: { status: 'closed' } });

    await w.as.admin.patch(`/api/admin/users/${w.users.dev.id}`).send({ role: 'user' }).expect(200);

    expect((await prisma.incident.findUniqueOrThrow({ where: { id: open.id } })).leadId).toBe(w.users.admin.id);
    expect((await prisma.incident.findUniqueOrThrow({ where: { id: closed.id } })).leadId).toBe(w.users.dev.id);

    // Restricted, and no longer a lead in any sense that counts: the record does not exist for them.
    await w.as.dev.get(`/api/incidents/${closed.id}`).expect(404);
    const list = await w.as.dev.get('/api/incidents').expect(200);
    expect(list.body.data.map((i: { id: string }) => i.id)).not.toContain(closed.id);

    // Named a participant by an admin, they see it again, but not the people involved.
    await w.as.admin.post(`/api/incidents/${closed.id}/participants`).send({ userId: w.users.dev.id }).expect(200);
    const asParticipant = await w.as.dev.get(`/api/incidents/${closed.id}`).expect(200);
    expect(asParticipant.body.people).toBeUndefined();
    expect(asParticipant.body.rights).toMatchObject({ manage: false, seePeople: false });
    expect(asParticipant.body.lead.id).toBe(w.users.dev.id); // the name stays on the record
    expect(asParticipant.body.availableTransitions).toEqual([]);
  });

  it('changes nothing when a developer is promoted to admin', async () => {
    const w = await world();
    const open = await led(w, 'service');
    await w.as.admin.patch(`/api/admin/users/${w.users.dev.id}`).send({ role: 'admin' }).expect(200);
    expect((await prisma.incident.findUniqueOrThrow({ where: { id: open.id } })).leadId).toBe(w.users.dev.id);
  });
});

describe('FR-13.8 / NFR-10 - stored incident notices follow visibility', () => {
  it('drops notices for a removed participant, a reclassified or a deleted incident; counts agree', async () => {
    const w = await world();
    const participant = await makeUser({ role: 'user' });
    const agent = await signIn(participant);

    const security = await report(w, 'security');
    const service = await report(w, 'service');
    for (const inc of [security, service]) {
      await w.as.admin.post(`/api/incidents/${inc.id}/participants`).send({ userId: participant.id }).expect(200);
    }

    let list = await agent.get('/api/notifications').expect(200);
    expect(list.body.meta.total).toBe(2);
    expect(list.body.unreadCount).toBe(2);

    // Removed from the restricted one: its notice goes.
    await w.as.admin.delete(`/api/incidents/${security.id}/participants/${participant.id}`).expect(200);
    list = await agent.get('/api/notifications').expect(200);
    expect(list.body.meta.total).toBe(1);
    expect(list.body.unreadCount).toBe(1);
    expect(list.body.data[0].data.incidentId).toBe(service.id);

    // Removed from the service one too; not attached to its application, so it goes as well.
    await w.as.admin.delete(`/api/incidents/${service.id}/participants/${participant.id}`).expect(200);
    let summary = await agent.get('/api/notifications/summary').expect(200);
    expect(summary.body).toEqual({ unreadCount: 0, recent: [] });

    // The reporter of a deleted incident no longer sees its notices; nor does an admin.
    const reporterBefore = (await w.as.reporter.get('/api/notifications').expect(200)).body.meta.total as number;
    expect(reporterBefore).toBeGreaterThan(0);
    await w.as.admin.delete(`/api/incidents/${security.id}`).send({ reason: 'Entered twice' }).expect(200);
    await w.as.admin.delete(`/api/incidents/${service.id}`).send({ reason: 'Entered twice' }).expect(200);
    summary = await w.as.reporter.get('/api/notifications/summary').expect(200);
    expect(summary.body).toEqual({ unreadCount: 0, recent: [] });
  });

  it('drops notices for a developer when a service incident is reclassified as restricted', async () => {
    const w = await world();
    const inc = await report(w, 'service');
    const devNotices = async () => (await w.as.dev.get('/api/notifications').expect(200)).body.meta.total as number;
    expect(await devNotices()).toBe(1); // incident.reported goes to developers for a service incident
    await prisma.incident.update({ where: { id: inc.id }, data: { class: 'security' } });
    expect(await devNotices()).toBe(0);
  });
});

describe('FR-13.3 - estimated users affected on a service incident', () => {
  async function file(w: World, details: Record<string, unknown>) {
    const now = Date.now();
    return w.as.reporter.post('/api/incidents').send({
      class: 'service',
      typeId: w.types.service.id,
      title: 'A service incident',
      description: 'Something happened that needs a response.',
      severity: 'sev3',
      occurredAt: new Date(now - 3 * HOUR).toISOString(),
      detectedAt: new Date(now - 2 * HOUR).toISOString(),
      applicationIds: [w.app.id],
      details,
    });
  }

  it('is required on create, and 0 is accepted', async () => {
    const w = await world();
    const base = { userImpact: 'Could not sign in', stillHappening: true };
    const missing = await file(w, base);
    expect(missing.status).toBe(422);
    expect(JSON.stringify(missing.body)).toContain('usersAffected');
    expect((await file(w, { ...base, usersAffected: null })).status).toBe(422);
    expect((await file(w, { ...base, usersAffected: 0 })).status).toBe(201);
  });

  it('does not demand it when an older record is edited', async () => {
    const w = await world();
    const inc = await report(w, 'service');
    await prisma.incident.update({
      where: { id: inc.id },
      data: { details: { userImpact: 'Could not sign in', stillHappening: true } },
    });
    await w.as.admin
      .patch(`/api/incidents/${inc.id}`)
      .send({ details: { userImpact: 'Could not sign in at all', stillHappening: true } })
      .expect(200);
  });
});

describe('FR-13.17 - a write that returns a restricted record is a read', () => {
  const reads = (incidentId: string, userId: string) =>
    prisma.incidentAccessLog.count({ where: { incidentId, userId, action: 'read' } });

  it('logs one read per user per window, for admins as well', async () => {
    const w = await world();
    const inc = await led(w, 'security');
    // `led` already saved as admin (assigning the lead), which counted as the first read.
    expect(await reads(inc.id, w.users.admin.id)).toBe(1);

    await w.as.admin.patch(`/api/incidents/${inc.id}/severity`).send({ severity: 'sev2', reason: 'wider' }).expect(200);
    expect(await reads(inc.id, w.users.admin.id)).toBe(1);

    // More saves and a GET inside the window are the same read.
    await w.as.admin.patch(`/api/incidents/${inc.id}/severity`).send({ severity: 'sev1', reason: 'worse' }).expect(200);
    await w.as.admin.get(`/api/incidents/${inc.id}`).expect(200);
    expect(await reads(inc.id, w.users.admin.id)).toBe(1);

    // Someone else reading is their own entry.
    await w.as.dev.get(`/api/incidents/${inc.id}`).expect(200);
    expect(await reads(inc.id, w.users.dev.id)).toBe(1);

    // Once the window has passed, the next one is logged again.
    await prisma.incidentAccessLog.updateMany({
      where: { incidentId: inc.id, action: 'read' },
      data: { at: new Date(Date.now() - 10 * 60_000) },
    });
    await w.as.admin.get(`/api/incidents/${inc.id}`).expect(200);
    expect(await reads(inc.id, w.users.admin.id)).toBe(2);
  });

  it('does not log reads of an unrestricted (service) incident', async () => {
    const w = await world();
    const inc = await report(w, 'service');
    await w.as.admin.patch(`/api/incidents/${inc.id}/severity`).send({ severity: 'sev2', reason: 'wider' }).expect(200);
    expect(await prisma.incidentAccessLog.count({ where: { action: 'read' } })).toBe(0);
  });
});
