import { describe, expect, it } from 'vitest';
import type { IncidentClass } from '@prisma/client';
import { prisma } from '../../prisma.js';
import { attachToApplication, makeApplication, makeIssue, makeUser, signIn, type Agent } from '../../test/factories.js';

/**
 * The four decisions of 17 Dec 2026 (FR-13.7, FR-13.8, FR-13.13, FR-13.20):
 * participation never overrides role; a handover takes the open actions along;
 * only a service acknowledgement sets a lead; ending the 72-hour duty by a
 * class change needs a written reason.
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
  const admin2 = await makeUser({ role: 'admin' });
  const dev = await makeUser({ role: 'dev' });
  const reporter = await makeUser({ role: 'user' });
  await attachToApplication(reporter, app);
  return {
    types: { service, security, field_safety: fieldSafety },
    app,
    users: { admin, admin2, dev, reporter },
    as: {
      admin: await signIn(admin),
      admin2: await signIn(admin2),
      dev: await signIn(dev),
      reporter: await signIn(reporter),
    },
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

async function report(w: World, cls: IncidentClass, over: Record<string, unknown> = {}, agent: Agent = w.as.reporter) {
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
    ...over,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { id: string; number: string };
}

describe('1. a participant counts only while their current role and state allow it', () => {
  it('hides a restricted incident from a demoted participant on every path, and brings it back with the role', async () => {
    const w = await world();
    const inc = await report(w, 'security');
    const issue = await makeIssue({ application: w.app, creator: w.users.reporter, number: 1 });
    await w.as.admin.post(`/api/incidents/${inc.id}/issues`).send({ issueId: issue.id }).expect(200);
    const file = await w.as.reporter
      .post(`/api/incidents/${inc.id}/attachments`)
      .attach('attachments', Buffer.from('log\n'), 'trace.log')
      .expect(201);
    const fileUrl = file.body.attachments[0].url as string;
    await w.as.admin.post(`/api/incidents/${inc.id}/participants`).send({ userId: w.users.dev.id }).expect(200);

    // While a developer: it is theirs to see and answer.
    await w.as.dev.get(`/api/incidents/${inc.id}`).expect(200);
    await w.as.dev.get(fileUrl).expect(200);
    expect((await w.as.dev.get('/api/incidents').expect(200)).body.meta.total).toBe(1);
    const notices = await w.as.dev.get('/api/notifications').expect(200);
    expect(notices.body.meta.total).toBe(1);

    await w.as.admin.patch(`/api/admin/users/${w.users.dev.id}`).send({ role: 'user' }).expect(200);

    // Demoted: the record does not exist for them - detail, writes, list, files, notices.
    await w.as.dev.get(`/api/incidents/${inc.id}`).expect(404);
    await w.as.dev.post(`/api/incidents/${inc.id}/timeline`).send({ text: 'x' }).expect(404);
    await w.as.dev.get(fileUrl).expect(404);
    expect((await w.as.dev.get('/api/incidents').expect(200)).body.meta.total).toBe(0);
    expect((await w.as.dev.get('/api/notifications').expect(200)).body.meta.total).toBe(0);
    expect((await w.as.dev.get('/api/notifications/summary').expect(200)).body).toEqual({ unreadCount: 0, recent: [] });

    // Nothing new is sent to them either.
    const before = await prisma.notification.count({ where: { notifiableId: w.users.dev.id } });
    await w.as.admin.post(`/api/incidents/${inc.id}/timeline`).send({ text: 'Update', shared: true }).expect(201);
    expect(await prisma.notification.count({ where: { notifiableId: w.users.dev.id } })).toBe(before);

    // The name stays on the record as history.
    const asAdmin = (await w.as.admin.get(`/api/incidents/${inc.id}`).expect(200)).body;
    expect(asAdmin.participants.map((p: { id: string }) => p.id)).toContain(w.users.dev.id);

    // Their role comes back, and so does the access.
    await w.as.admin.patch(`/api/admin/users/${w.users.dev.id}`).send({ role: 'dev' }).expect(200);
    await w.as.dev.get(`/api/incidents/${inc.id}`).expect(200);
  });

  it('refuses to name, or offer, a participant who cannot take part', async () => {
    const w = await world();
    const inc = await report(w, 'security');
    await w.as.admin.post(`/api/incidents/${inc.id}/participants`).send({ userId: w.users.reporter.id }).expect(422);
    const meta = await w.as.admin.get(`/api/incidents/meta?incidentId=${inc.id}`).expect(200);
    const offered = meta.body.participantCandidates.map((u: { id: string }) => u.id);
    expect(offered).toContain(w.users.dev.id);
    expect(offered).not.toContain(w.users.reporter.id);
  });

  it('tells a deactivated participant nothing', async () => {
    const w = await world();
    const inc = await report(w, 'security');
    await w.as.admin.post(`/api/incidents/${inc.id}/participants`).send({ userId: w.users.dev.id }).expect(200);
    await w.as.admin.patch(`/api/admin/users/${w.users.dev.id}`).send({ status: 'inactive' }).expect(200);
    const before = await prisma.notification.count({ where: { notifiableId: w.users.dev.id } });
    await w.as.admin.post(`/api/incidents/${inc.id}/timeline`).send({ text: 'Update', shared: true }).expect(201);
    expect(await prisma.notification.count({ where: { notifiableId: w.users.dev.id } })).toBe(before);
  });
});

describe('2. a handover takes the outgoing lead\'s open follow-up actions along', () => {
  async function ledWithAction(w: World, cls: IncidentClass) {
    const inc = await report(w, cls);
    await w.as.admin.patch(`/api/incidents/${inc.id}/lead`).send({ leadId: w.users.dev.id }).expect(200);
    const res = await w.as.admin
      .post(`/api/incidents/${inc.id}/actions`)
      .send({ description: 'Rotate the exposed keys', ownerId: w.users.dev.id, dueDate: '2099-01-01' })
      .expect(201);
    return { inc, actionId: res.body.actions[0].id as string };
  }

  it('moves open actions to the admin who made the change and notes it without names of people involved', async () => {
    const w = await world();
    const { inc, actionId } = await ledWithAction(w, 'security');
    // A finished action stays with its owner as history.
    const done = await w.as.admin
      .post(`/api/incidents/${inc.id}/actions`)
      .send({ description: 'Tell the host', ownerId: w.users.dev.id, dueDate: '2099-01-01' })
      .expect(201);
    const doneId = done.body.actions.find((a: { id: string }) => a.id !== actionId).id as string;
    await prisma.incidentAction.update({ where: { id: doneId }, data: { state: 'done', doneAt: new Date() } });
    // An action the dev owns on an incident they do not lead is not part of the handover.
    const other = await report(w, 'security');
    await w.as.admin.post(`/api/incidents/${other.id}/participants`).send({ userId: w.users.dev.id }).expect(200);
    const foreign = await w.as.admin
      .post(`/api/incidents/${other.id}/actions`)
      .send({ description: 'Watch the logs', ownerId: w.users.dev.id, dueDate: '2099-01-01' })
      .expect(201);
    const foreignId = foreign.body.actions[0].id as string;

    await w.as.admin.patch(`/api/admin/users/${w.users.dev.id}`).send({ status: 'inactive' }).expect(200);

    expect((await prisma.incidentAction.findUniqueOrThrow({ where: { id: actionId } })).ownerId).toBe(w.users.admin.id);
    expect((await prisma.incidentAction.findUniqueOrThrow({ where: { id: doneId } })).ownerId).toBe(w.users.dev.id);
    expect((await prisma.incidentAction.findUniqueOrThrow({ where: { id: foreignId } })).ownerId).toBe(w.users.dev.id);

    const events = await prisma.incidentEvent.findMany({ where: { incidentId: inc.id, kind: 'action' } });
    const handover = events.find((e) => e.fromValue === w.users.dev.id && e.toValue === w.users.admin.id);
    expect(handover).toBeDefined();
    expect(handover!.actorId).toBe(w.users.admin.id);
    // The timeline already names staff on a handover; it never carries the action's text.
    expect(handover!.text).toContain('passed from');
    expect(handover!.text).not.toContain('Rotate');
  });

  it('leaves the actions of a rejected incident alone (no follow-ups on a rejected record)', async () => {
    const w = await world();
    const { inc, actionId } = await ledWithAction(w, 'security');
    await w.as.admin.patch(`/api/incidents/${inc.id}/status`).send({ status: 'rejected', reason: 'A drill' }).expect(200);
    await w.as.admin.patch(`/api/admin/users/${w.users.dev.id}`).send({ role: 'user' }).expect(200);
    expect((await prisma.incidentAction.findUniqueOrThrow({ where: { id: actionId } })).ownerId).toBe(w.users.dev.id);
    expect((await prisma.incident.findUniqueOrThrow({ where: { id: inc.id } })).leadId).toBe(w.users.dev.id);
  });

  it('does the same on a demotion, and tells nobody but the person who already knows', async () => {
    const w = await world();
    const { inc, actionId } = await ledWithAction(w, 'service');
    await w.as.admin.patch(`/api/admin/users/${w.users.dev.id}`).send({ role: 'user' }).expect(200);
    expect((await prisma.incidentAction.findUniqueOrThrow({ where: { id: actionId } })).ownerId).toBe(w.users.admin.id);
    // The admin made the change, so is never notified of it; the old owner is told nothing more.
    const notices = await prisma.notification.findMany({
      where: { notifiableId: w.users.admin.id, type: 'incident.action_assigned' },
    });
    expect(notices).toHaveLength(0);
    expect(inc.id).toBeTruthy();
  });
});

describe('3. who becomes lead by acknowledging', () => {
  const ack = (agent: Agent, id: string) => agent.patch(`/api/incidents/${id}/status`).send({ status: 'acknowledged' });

  it('makes the acknowledger of an unled service incident its lead, with a timeline event', async () => {
    const w = await world();
    const a = await report(w, 'service');
    const res = await ack(w.as.dev, a.id).expect(200);
    expect(res.body.lead.id).toBe(w.users.dev.id);
    const lead = await prisma.incidentEvent.findFirst({ where: { incidentId: a.id, kind: 'lead' } });
    expect(lead).toMatchObject({ actorId: w.users.dev.id, fromValue: null, toValue: w.users.dev.id });

    const b = await report(w, 'service');
    expect((await ack(w.as.admin, b.id).expect(200)).body.lead.id).toBe(w.users.admin.id);

    // Already led: the lead stays.
    const c = await report(w, 'service');
    await w.as.admin.patch(`/api/incidents/${c.id}/lead`).send({ leadId: w.users.dev.id }).expect(200);
    expect((await ack(w.as.admin, c.id).expect(200)).body.lead.id).toBe(w.users.dev.id);
  });

  it('sets no lead on a security or field/safety acknowledgement; an admin assigns one', async () => {
    const w = await world();
    for (const cls of ['security', 'field_safety'] as const) {
      const inc = await report(w, cls);
      const res = await ack(w.as.admin, inc.id).expect(200);
      expect(res.body.lead).toBeNull();
      expect(await prisma.incidentEvent.count({ where: { incidentId: inc.id, kind: 'lead' } })).toBe(0);
      await w.as.admin.patch(`/api/incidents/${inc.id}/lead`).send({ leadId: w.users.dev.id }).expect(200);
    }
  });
});

describe('4. a class change that ends the 72-hour external duty needs a reason', () => {
  const toService = (w: World) => ({
    class: 'service',
    typeId: w.types.service.id,
    applicationIds: [w.app.id],
    details: DETAILS.service,
  });

  it('answers 422 without a reason, then records it, removes the duty and tells the other admins', async () => {
    const w = await world();
    const inc = await report(w, 'security', { severity: 'sev1' });
    const detail = (await w.as.admin.get(`/api/incidents/${inc.id}`).expect(200)).body;
    expect(detail.dutyRemovedByClass.sort()).toEqual(['field_safety', 'service']);

    const refused = await w.as.admin.patch(`/api/incidents/${inc.id}`).send(toService(w)).expect(422);
    expect(JSON.stringify(refused.body)).toContain('dutyRemovalReason');
    await w.as.admin.patch(`/api/incidents/${inc.id}`).send({ ...toService(w), dutyRemovalReason: '   ' }).expect(422);
    expect((await prisma.incident.findUniqueOrThrow({ where: { id: inc.id } })).class).toBe('security');

    const moved = await w.as.admin
      .patch(`/api/incidents/${inc.id}`)
      .send({ ...toService(w), dutyRemovalReason: 'It was a test system with no real data.' })
      .expect(200);
    expect(moved.body.class).toBe('service');
    expect(moved.body.external.dueAt).toBeNull();

    const events = await prisma.incidentEvent.findMany({ where: { incidentId: inc.id }, orderBy: { id: 'asc' } });
    const removed = events.find((e) => e.text.includes('duty removed'));
    expect(removed?.text).toContain('It was a test system with no real data.');
    expect(events.some((e) => e.kind === 'external_duty')).toBe(true);

    const told = await prisma.notification.findMany({
      where: { notifiableId: w.users.admin2.id, type: 'incident.duty_removed' },
    });
    expect(told).toHaveLength(1);
    expect(JSON.stringify(told[0]!.data)).not.toContain('test system');
    // The actor is not told of their own change.
    expect(
      await prisma.notification.count({ where: { notifiableId: w.users.admin.id, type: 'incident.duty_removed' } }),
    ).toBe(0);
  });

  it('asks for no reason when no duty is removed', async () => {
    const w = await world();
    // SEV3 security: no duty to remove.
    const low = await report(w, 'security', { severity: 'sev3' });
    const lowDetail = (await w.as.admin.get(`/api/incidents/${low.id}`).expect(200)).body;
    expect(lowDetail.dutyRemovedByClass).toEqual([]);
    await w.as.admin.patch(`/api/incidents/${low.id}`).send(toService(w)).expect(200);

    // A service incident gaining a duty (to security, SEV1) needs none either.
    const svc = await report(w, 'service', { severity: 'sev1' });
    await w.as.admin
      .patch(`/api/incidents/${svc.id}`)
      .send({ class: 'security', typeId: w.types.security.id, details: DETAILS.security })
      .expect(200);
    expect(
      await prisma.notification.count({ where: { notifiableId: w.users.admin2.id, type: 'incident.duty_removed' } }),
    ).toBe(0);
  });

  it('asks for none when every audience was already told (the due date is kept)', async () => {
    const w = await world();
    const inc = await report(w, 'security', { severity: 'sev1' });
    for (const audience of ['authority', 'partners', 'individuals']) {
      await w.as.admin
        .patch(`/api/incidents/${inc.id}/external-report`)
        .send({ audience, outcome: 'told', toldAt: new Date().toISOString(), recipient: 'Regulator', reference: 'R1' })
        .expect(200);
    }
    const detail = (await w.as.admin.get(`/api/incidents/${inc.id}`).expect(200)).body;
    expect(detail.dutyRemovedByClass).toEqual([]);
    await w.as.admin.patch(`/api/incidents/${inc.id}`).send(toService(w)).expect(200);
  });
});
