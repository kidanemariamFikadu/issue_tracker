import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { IncidentClass } from '@prisma/client';
import { env } from '../../env.js';
import { prisma } from '../../prisma.js';
import {
  attachToApplication,
  ensureCounter,
  makeApplication,
  makeIssue,
  makeUser,
  signIn,
  type Agent,
} from '../../test/factories.js';

/**
 * FR-13 / NFR-10 - the incident API, against real PostgreSQL. Mostly about what
 * it refuses: a restricted incident must not exist for anyone outside it.
 */

const HOUR = 3_600_000;

async function types() {
  const [outage, exposure, injury] = await Promise.all([
    prisma.incidentType.create({ data: { class: 'service', name: 'Outage' } }),
    prisma.incidentType.create({ data: { class: 'security', name: 'Data exposure' } }),
    prisma.incidentType.create({ data: { class: 'field_safety', name: 'Injury or accident' } }),
  ]);
  return { service: outage, security: exposure, field_safety: injury };
}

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

async function world() {
  const t = await types();
  const app = await makeApplication('Shop');
  const admin = await makeUser({ role: 'admin' });
  const dev = await makeUser({ role: 'dev' });
  const reporter = await makeUser({ role: 'user' });
  const attached = await makeUser({ role: 'user' });
  const stranger = await makeUser({ role: 'user' });
  await attachToApplication(reporter, app);
  await attachToApplication(attached, app);
  const as = {
    admin: await signIn(admin),
    dev: await signIn(dev),
    reporter: await signIn(reporter),
    attached: await signIn(attached),
    stranger: await signIn(stranger),
  };
  return { t, app, users: { admin, dev, reporter, attached, stranger }, as };
}

type World = Awaited<ReturnType<typeof world>>;

/** FR-13.20 - every audience told at `at`, the authority under `reference`. */
async function tellAll(agent: Agent, id: string, at: Date, reference: string) {
  for (const audience of ['authority', 'partners', 'individuals']) {
    await agent
      .patch(`/api/incidents/${id}/external-report`)
      .send({ audience, outcome: 'told', toldAt: at.toISOString(), recipient: 'Regulator', reference })
      .expect(200);
  }
}

async function report(
  w: World,
  cls: IncidentClass,
  over: Record<string, unknown> = {},
  agent: Agent = w.as.reporter,
) {
  const now = Date.now();
  const res = await agent.post('/api/incidents').send({
    class: cls,
    typeId: w.t[cls].id,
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
  return res;
}

async function created(w: World, cls: IncidentClass, over: Record<string, unknown> = {}, agent?: Agent) {
  const res = await report(w, cls, over, agent);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { id: string; number: string } & Record<string, unknown>;
}

describe('reporting (FR-13.2 .. FR-13.4)', () => {
  it('numbers incidents from their own counter, never reusing one after deletion', async () => {
    const w = await world();
    const a = await created(w, 'service');
    const b = await created(w, 'security');
    expect([a.number, b.number]).toEqual(['INC-00001', 'INC-00002']);
    await w.as.admin.delete(`/api/incidents/${b.id}`).send({ reason: 'Entered twice' }).expect(200);
    const c = await created(w, 'service');
    expect(c.number).toBe('INC-00003');
  });

  it('refuses a future time, a notice before it happened, a type of another class, and a retired type', async () => {
    const w = await world();
    const future = new Date(Date.now() + 2 * HOUR).toISOString();
    expect((await report(w, 'service', { occurredAt: future, detectedAt: future })).status).toBe(422);
    const before = await report(w, 'service', {
      occurredAt: new Date(Date.now() - HOUR).toISOString(),
      detectedAt: new Date(Date.now() - 2 * HOUR).toISOString(),
    });
    expect(before.status).toBe(422);
    expect((await report(w, 'service', { typeId: w.t.security.id })).status).toBe(422);
    await prisma.incidentType.update({ where: { id: w.t.service.id }, data: { active: false } });
    expect((await report(w, 'service')).status).toBe(422);
  });

  it('applies the class rules: applications for service, region for field and safety, people only there', async () => {
    const w = await world();
    expect((await report(w, 'service', { applicationIds: [] })).status).toBe(422);
    expect((await report(w, 'field_safety', { region: '' })).status).toBe(422);
    const people = [{ role: 'Farmer', name: 'Abebe Kebede', contact: '+251900000000' }];
    expect((await report(w, 'security', { people })).status).toBe(422);
    // Names never go into details: unknown keys are refused.
    const sneaky = await report(w, 'field_safety', { details: { ...DETAILS.field_safety, name: 'Abebe' } });
    expect(sneaky.status).toBe(422);
    const ok = await created(w, 'field_safety', { people });
    const rows = await prisma.incidentPerson.findMany({ where: { incidentId: ok.id } });
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(ok.details)).not.toContain('Abebe');
  });

  it('refuses an application the reporter is not attached to', async () => {
    const w = await world();
    const other = await makeApplication('Other');
    expect((await report(w, 'service', { applicationIds: [other.id] })).status).toBe(422);
  });

  it('accepts a multipart report with JSON-string fields and a file', async () => {
    const w = await world();
    const now = Date.now();
    const res = await w.as.reporter
      .post('/api/incidents')
      .field('class', 'service')
      .field('typeId', String(w.t.service.id))
      .field('title', 'Checkout down')
      .field('description', 'Nobody can pay.')
      .field('severity', 'sev2')
      .field('occurredAt', new Date(now - HOUR).toISOString())
      .field('detectedAt', new Date(now - HOUR).toISOString())
      .field('applicationIds', JSON.stringify([w.app.id]))
      .field('details', JSON.stringify(DETAILS.service))
      .attach('attachments', Buffer.from('error log line\n'), 'app.log');
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.attachments).toHaveLength(1);
    expect(res.body.applications).toEqual([{ id: w.app.id, name: 'Shop' }]);
  });

  it('notifies admins of a restricted incident, never developers; email only for SEV1/SEV2', async () => {
    const w = await world();
    const inc = await created(w, 'security', { severity: 'sev1' });
    const notified = await prisma.notification.findMany({ where: { type: 'incident.reported' } });
    expect(notified.map((n) => n.notifiableId)).toEqual([w.users.admin.id]);
    expect(JSON.stringify(notified[0]!.data)).not.toContain('security incident'); // no title
    const emails = await prisma.incidentEmail.findMany({ where: { incidentId: inc.id } });
    expect(emails.map((e) => e.userId)).toEqual([w.users.admin.id]);

    await created(w, 'service');
    const devNotes = await prisma.notification.count({ where: { notifiableId: w.users.dev.id } });
    expect(devNotes).toBe(1);
    expect(await prisma.incidentEmail.count()).toBe(1);
  });
});

describe('visibility (FR-13.8, NFR-10)', () => {
  it('makes a restricted incident not exist for anyone outside it', async () => {
    const w = await world();
    const inc = await created(w, 'security');
    const issue = await makeIssue({ application: w.app, creator: w.users.reporter, number: 1 });
    await w.as.admin.post(`/api/incidents/${inc.id}/issues`).send({ issueId: issue.id }).expect(200);
    const file = await w.as.reporter
      .post(`/api/incidents/${inc.id}/attachments`)
      .attach('attachments', Buffer.from('log\n'), 'trace.log')
      .expect(201);
    const fileUrl = file.body.attachments[0].url as string;

    for (const outsider of [w.as.dev, w.as.attached, w.as.stranger]) {
      const list = await outsider.get('/api/incidents?search=security').expect(200);
      expect(list.body.meta.total).toBe(0);
      await outsider.get(`/api/incidents/${inc.id}`).expect(404);
      await outsider.patch(`/api/incidents/${inc.id}/status`).send({ status: 'acknowledged' }).expect(404);
      await outsider.post(`/api/incidents/${inc.id}/timeline`).send({ text: 'x' }).expect(404);
      await outsider.get(`/api/incidents/${inc.id}/access-log`).expect(404);
      await outsider.get(fileUrl).expect(404);
    }
    // The attached user can see the issue, but not the incident linked to it.
    const forIssue = await w.as.attached.get(`/api/incidents/for-issue/${issue.id}`).expect(200);
    expect(forIssue.body.data).toEqual([]);
    const own = await w.as.reporter.get(`/api/incidents/for-issue/${issue.id}`).expect(200);
    expect(own.body.data.map((i: { number: string }) => i.number)).toEqual([inc.number]);

    // Export and the report are admin-only; the admin sees it.
    await w.as.dev.get('/api/incidents/export').expect(403);
    await w.as.dev.get('/api/reports/incidents').expect(403);
    const csv = await w.as.admin.get('/api/incidents/export').expect(200);
    expect(csv.text).toContain(inc.number);
    const rep = await w.as.admin.get('/api/reports/incidents').expect(200);
    expect(rep.body.total).toBe(1);

    // Reading it, the file and the export are logged.
    await w.as.reporter.get(`/api/incidents/${inc.id}`).expect(200);
    await w.as.reporter.get(fileUrl).expect(200);
    const log = await w.as.admin.get(`/api/incidents/${inc.id}/access-log`).expect(200);
    const actions = log.body.data.map((r: { action: string }) => r.action);
    expect(actions).toEqual(expect.arrayContaining(['read', 'attachment_read', 'export']));
    await w.as.reporter.get(`/api/incidents/${inc.id}/access-log`).expect(403);
  });

  it('shows a service incident to developers and users of an affected application only', async () => {
    const w = await world();
    const inc = await created(w, 'service');
    await w.as.dev.get(`/api/incidents/${inc.id}`).expect(200);
    await w.as.attached.get(`/api/incidents/${inc.id}`).expect(200);
    await w.as.stranger.get(`/api/incidents/${inc.id}`).expect(404);
    // A visible incident the caller may not change is a 403, not a 404.
    await w.as.attached.patch(`/api/incidents/${inc.id}/severity`).send({ severity: 'sev1', reason: 'x' }).expect(403);
    // Reading a service incident is not access-logged.
    expect(await prisma.incidentAccessLog.count()).toBe(0);
  });

  it('only shows linked issues the viewer can see', async () => {
    const w = await world();
    const inc = await created(w, 'service');
    const other = await makeApplication('Hidden');
    await ensureCounter(1);
    const hidden = await makeIssue({ application: other, creator: w.users.admin });
    await w.as.admin.post(`/api/incidents/${inc.id}/issues`).send({ issueNumber: hidden.issueNumber }).expect(200);
    const asAdmin = await w.as.admin.get(`/api/incidents/${inc.id}`).expect(200);
    expect(asAdmin.body.linkedIssues).toHaveLength(1);
    const asReporter = await w.as.reporter.get(`/api/incidents/${inc.id}`).expect(200);
    expect(asReporter.body.linkedIssues).toEqual([]);
    expect(JSON.stringify(asReporter.body)).not.toContain(hidden.issueNumber);
    // And the reporter cannot reach the incident list of an issue they cannot see.
    await w.as.reporter.get(`/api/incidents/for-issue/${hidden.id}`).expect(404);
  });

  it('hides deleted incidents from everyone but admins', async () => {
    const w = await world();
    const inc = await created(w, 'service');
    await w.as.reporter.delete(`/api/incidents/${inc.id}`).send({ reason: 'oops' }).expect(403);
    await w.as.admin.delete(`/api/incidents/${inc.id}`).send({}).expect(422);
    await w.as.admin.delete(`/api/incidents/${inc.id}`).send({ reason: 'Test entry' }).expect(200);
    await w.as.reporter.get(`/api/incidents/${inc.id}`).expect(404);
    await w.as.reporter.post(`/api/incidents/${inc.id}/restore`).expect(404);
    await w.as.reporter.get('/api/incidents?deleted=true').expect(403);
    const admin = await w.as.admin.get(`/api/incidents/${inc.id}`).expect(200);
    expect(admin.body.isDeleted).toBe(true);
    const list = await w.as.admin.get('/api/incidents?deleted=true').expect(200);
    expect(list.body.meta.total).toBe(1);
    await w.as.admin.post(`/api/incidents/${inc.id}/restore`).expect(200);
    await w.as.reporter.get(`/api/incidents/${inc.id}`).expect(200);
  });
});

describe('shaping (FR-13.9, FR-13.12, FR-13.16)', () => {
  it('keeps unshared notes, the review and people from the reporter and participants as appropriate', async () => {
    const w = await world();
    const inc = await created(w, 'field_safety', {
      people: [{ role: 'Farmer', name: 'Abebe Kebede', contact: '+251900000000' }],
    });
    await w.as.admin.patch(`/api/incidents/${inc.id}/status`).send({ status: 'acknowledged' }).expect(200);
    // 17 Dec 2026 - acknowledging a field/safety incident sets no lead; an admin assigns one.
    await w.as.admin.patch(`/api/incidents/${inc.id}/lead`).send({ leadId: w.users.admin.id }).expect(200);
    await w.as.admin.post(`/api/incidents/${inc.id}/participants`).send({ userId: w.users.dev.id }).expect(200);
    await w.as.admin.post(`/api/incidents/${inc.id}/timeline`).send({ text: 'Internal only', shared: false }).expect(201);
    await w.as.admin.post(`/api/incidents/${inc.id}/timeline`).send({ text: 'For the reporter', shared: true }).expect(201);
    await w.as.admin
      .put(`/api/incidents/${inc.id}/review`)
      .send({ whatHappened: 'a', impact: 'b', rootCause: 'c', wentWell: 'd', wentBadly: 'e' })
      .expect(200);

    const asReporter = (await w.as.reporter.get(`/api/incidents/${inc.id}`).expect(200)).body;
    const texts = asReporter.timeline.map((e: { text: string }) => e.text);
    expect(texts).toContain('For the reporter');
    expect(texts).not.toContain('Internal only');
    expect(asReporter).not.toHaveProperty('review');
    expect(asReporter).not.toHaveProperty('people');
    expect(asReporter).not.toHaveProperty('emailFailures');
    expect(JSON.stringify(asReporter)).not.toContain('Abebe');
    expect(asReporter.lead).toEqual({ id: w.users.admin.id, name: w.users.admin.name });
    expect(JSON.stringify(asReporter)).not.toContain('@example.test');

    const asParticipant = (await w.as.dev.get(`/api/incidents/${inc.id}`).expect(200)).body;
    expect(asParticipant.timeline.map((e: { text: string }) => e.text)).toContain('Internal only');
    expect(asParticipant.review).toMatchObject({ whatHappened: 'a' });
    expect(asParticipant).not.toHaveProperty('people');
    expect(JSON.stringify(asParticipant)).not.toContain('Abebe');

    const asAdmin = (await w.as.admin.get(`/api/incidents/${inc.id}`).expect(200)).body;
    expect(asAdmin.people).toHaveLength(1);
    expect(asAdmin.rights).toMatchObject({ admin: true, seePeople: true, editPeople: true });

    // The export carries names only when asked for explicitly.
    const plain = await w.as.admin.get('/api/incidents/export').expect(200);
    expect(plain.text).not.toContain('Abebe');
    const full = await w.as.admin.get('/api/incidents/export?includePeople=true').expect(200);
    expect(full.text).toContain('Abebe');
  });

  it('lets only responders add notes, and a participant cannot edit people or the review', async () => {
    const w = await world();
    const inc = await created(w, 'field_safety');
    await w.as.reporter.post(`/api/incidents/${inc.id}/timeline`).send({ text: 'x' }).expect(403);
    await w.as.admin.post(`/api/incidents/${inc.id}/participants`).send({ userId: w.users.dev.id }).expect(200);
    await w.as.dev.post(`/api/incidents/${inc.id}/people`).send({ role: 'Agent', name: 'X' }).expect(403);
    await w.as.dev
      .put(`/api/incidents/${inc.id}/review`)
      .send({ whatHappened: 'a', impact: 'b', rootCause: 'c', wentWell: 'd', wentBadly: 'e' })
      .expect(403);
    const future = new Date(Date.now() + 2 * HOUR).toISOString();
    await w.as.dev.post(`/api/incidents/${inc.id}/timeline`).send({ text: 'x', happenedAt: future }).expect(422);
    await w.as.dev.post(`/api/incidents/${inc.id}/timeline`).send({ text: 'Seen it' }).expect(201);
  });
});

describe('lifecycle (FR-13.6, FR-13.7, FR-13.12)', () => {
  it('walks a SEV1 incident through, refusing what the lifecycle refuses', async () => {
    const w = await world();
    const inc = await created(w, 'service', { severity: 'sev1' });
    const path = `/api/incidents/${inc.id}/status`;

    await w.as.reporter.patch(path).send({ status: 'acknowledged' }).expect(403);
    await w.as.dev.patch(path).send({ status: 'resolved' }).expect(422);
    await w.as.dev.patch(path).send({ status: 'rejected' }).expect(403);

    const ack = (await w.as.dev.patch(path).send({ status: 'acknowledged' }).expect(200)).body;
    expect(ack.lead.id).toBe(w.users.dev.id); // whoever acknowledges with no lead leads
    expect(ack.acknowledgedAt).not.toBeNull();
    // A second acknowledgement does not go through twice.
    await w.as.admin.patch(path).send({ status: 'acknowledged' }).expect(422);

    await w.as.dev.patch(path).send({ status: 'resolved' }).expect(422); // not from Acknowledged
    await w.as.dev.patch(path).send({ status: 'investigating' }).expect(200);
    await w.as.dev.patch(path).send({ status: 'resolved' }).expect(422);
    const resolved = (await w.as.dev.patch(path).send({ status: 'resolved', resolutionSummary: 'Restarted' }).expect(200)).body;
    const firstResolved = resolved.resolvedAt;

    await w.as.dev.patch(path).send({ status: 'closed' }).expect(403);
    const noReview = await w.as.admin.patch(path).send({ status: 'closed' }).expect(422);
    expect(noReview.body.error.message).toMatch(/review/);
    await w.as.dev
      .put(`/api/incidents/${inc.id}/review`)
      .send({ whatHappened: 'a', impact: 'b', rootCause: 'c', wentWell: 'd', wentBadly: 'e' })
      .expect(200);
    const closed = (await w.as.admin.patch(path).send({ status: 'closed' }).expect(200)).body;
    expect(closed.closedAt).not.toBeNull();
    // The retention job finds the closing time through this event.
    expect(
      await prisma.incidentEvent.count({ where: { incidentId: inc.id, kind: 'status', toValue: 'closed' } }),
    ).toBe(1);

    await w.as.dev.patch(path).send({ status: 'investigating' }).expect(422); // reason required
    const reopened = (await w.as.dev.patch(path).send({ status: 'investigating', reason: 'Back again' }).expect(200)).body;
    expect(reopened.closedAt).toBeNull();
    await w.as.dev.patch(path).send({ status: 'resolved', resolutionSummary: 'Fixed properly' }).expect(200);
    const after = (await w.as.dev.get(`/api/incidents/${inc.id}`).expect(200)).body;
    expect(after.resolvedAt).toBe(firstResolved); // the first resolution time is kept

    // The reopen reason is not shared with the reporter.
    const asReporter = (await w.as.reporter.get(`/api/incidents/${inc.id}`).expect(200)).body;
    expect(JSON.stringify(asReporter.timeline)).not.toContain('Back again');
    const statusEvents = asReporter.timeline.filter((e: { kind: string }) => e.kind === 'status');
    expect(statusEvents.length).toBeGreaterThanOrEqual(6);

    // Every status change while SEV1 is emailed to admins and the lead.
    expect(await prisma.incidentEmail.count({ where: { incidentId: inc.id, kind: 'status' } })).toBeGreaterThan(0);
  });

  it('requires a shared reason to reject', async () => {
    const w = await world();
    const inc = await created(w, 'security');
    const path = `/api/incidents/${inc.id}/status`;
    await w.as.admin.patch(path).send({ status: 'rejected' }).expect(422);
    await w.as.admin.patch(path).send({ status: 'rejected', reason: 'A test alert' }).expect(200);
    const asReporter = (await w.as.reporter.get(`/api/incidents/${inc.id}`).expect(200)).body;
    expect(JSON.stringify(asReporter.timeline)).toContain('A test alert');
  });

  it('lets a developer take an unled service incident for themselves only', async () => {
    const w = await world();
    const other = await makeUser({ role: 'dev' });
    const inc = await created(w, 'service');
    await w.as.dev.patch(`/api/incidents/${inc.id}/lead`).send({ leadId: other.id }).expect(403);
    await w.as.dev.patch(`/api/incidents/${inc.id}/lead`).send({ leadId: w.users.dev.id }).expect(200);
    const second = await signIn(other);
    await second.patch(`/api/incidents/${inc.id}/lead`).send({ leadId: other.id }).expect(403);
    await w.as.admin.patch(`/api/incidents/${inc.id}/lead`).send({ leadId: w.users.reporter.id }).expect(422);
    await w.as.admin.patch(`/api/incidents/${inc.id}/lead`).send({ leadId: other.id }).expect(200);
    expect(await prisma.incidentAccessLog.count({ where: { action: 'lead_changed' } })).toBe(2);
  });
});

describe('severity and the external duty (FR-13.5, FR-13.20)', () => {
  it('sets the due date from when it was noticed, and removes it only on a recorded lowering', async () => {
    const w = await world();
    const detectedAt = new Date(Date.now() - 2 * HOUR);
    const inc = await created(w, 'security', { severity: 'sev3', detectedAt: detectedAt.toISOString() });
    expect(inc.external).toMatchObject({ dueAt: null, state: 'none' });

    const path = `/api/incidents/${inc.id}/severity`;
    await w.as.admin.patch(path).send({ severity: 'sev2' }).expect(422); // reason required
    const raised = (await w.as.admin.patch(path).send({ severity: 'sev2', reason: 'Data confirmed' }).expect(200)).body;
    expect(new Date(raised.external.dueAt).getTime()).toBe(detectedAt.getTime() + 72 * HOUR);
    expect(raised.external.state).toBe('outstanding');
    expect(await prisma.incidentEmail.count({ where: { incidentId: inc.id, kind: 'raised' } })).toBe(1);

    // The reporter sees the due date and state, not the recipient or reference.
    await tellAll(w.as.admin, inc.id, new Date(), 'REF-1');
    const asReporter = (await w.as.reporter.get(`/api/incidents/${inc.id}`).expect(200)).body;
    expect(asReporter.external.state).toBe('reported');
    expect(asReporter.external).not.toHaveProperty('records');
    expect(JSON.stringify(asReporter)).not.toContain('REF-1');

    // Lowering keeps a report already complete.
    const lowered = (await w.as.admin.patch(path).send({ severity: 'sev3', reason: 'Not personal data' }).expect(200)).body;
    expect(lowered.external.state).toBe('reported');
    expect(lowered.external.records.map((r: { reference: string }) => r.reference)).toContain('REF-1');
  });

  it('removes an outstanding duty when lowered, and never creates one for a service incident', async () => {
    const w = await world();
    const inc = await created(w, 'security', { severity: 'sev1' });
    expect(inc.external).toMatchObject({ state: 'outstanding' });
    const lowered = (
      await w.as.admin.patch(`/api/incidents/${inc.id}/severity`).send({ severity: 'sev4', reason: 'Blocked attempt' }).expect(200)
    ).body;
    expect(lowered.external).toMatchObject({ dueAt: null, state: 'none' });
    // Reinstating the duty starts the reminders afresh.
    await prisma.incident.update({
      where: { id: inc.id },
      data: { externalReminderSentAt: new Date(), externalOverdueSentAt: new Date() },
    });
    await w.as.admin.patch(`/api/incidents/${inc.id}/severity`).send({ severity: 'sev2', reason: 'Data seen' }).expect(200);
    const stamps = await prisma.incident.findUniqueOrThrow({ where: { id: inc.id } });
    expect(stamps.externalReportDueAt).not.toBeNull();
    expect(stamps.externalReminderSentAt).toBeNull();
    expect(stamps.externalOverdueSentAt).toBeNull();
    await w.as.admin.patch(`/api/incidents/${inc.id}/severity`).send({ severity: 'sev4', reason: 'Again' }).expect(200);
    await w.as.admin
      .patch(`/api/incidents/${inc.id}/external-report`)
      .send({ audience: 'authority', outcome: 'told', toldAt: new Date().toISOString(), recipient: 'x', reference: 'y' })
      .expect(422);

    const svc = await created(w, 'service', { severity: 'sev1' });
    expect(svc.external).toMatchObject({ dueAt: null });
  });

  it('records a class change, recomputes the duty and logs it', async () => {
    const w = await world();
    const inc = await created(w, 'service', { severity: 'sev1' });
    await w.as.dev.patch(`/api/incidents/${inc.id}/lead`).send({ leadId: w.users.dev.id }).expect(200);
    await w.as.dev.patch(`/api/incidents/${inc.id}`).send({ class: 'security' }).expect(403);
    await w.as.admin.patch(`/api/incidents/${inc.id}`).send({ class: 'security', details: DETAILS.security }).expect(422); // type needed
    const moved = (
      await w.as.admin
        .patch(`/api/incidents/${inc.id}`)
        .send({ class: 'security', typeId: w.t.security.id, details: DETAILS.security })
        .expect(200)
    ).body;
    expect(moved.class).toBe('security');
    expect(moved.external.state).toBe('outstanding');
    expect(await prisma.incidentAccessLog.count({ where: { action: 'class_changed' } })).toBe(1);
    // Now restricted: the attached user no longer sees it.
    await w.as.attached.get(`/api/incidents/${inc.id}`).expect(404);
  });
});

describe('a rejected record counts against nothing (FR-13.6, FR-13.18, FR-13.20)', () => {
  it('drops the external duty and the target, for good', async () => {
    const w = await world();
    const inc = await created(w, 'security', { severity: 'sev1' });
    await prisma.incident.update({
      where: { id: inc.id },
      data: { externalReminderSentAt: new Date(), externalOverdueSentAt: new Date() },
    });
    const rejected = (
      await w.as.admin.patch(`/api/incidents/${inc.id}/status`).send({ status: 'rejected', reason: 'A drill' }).expect(200)
    ).body;
    expect(rejected.ackState).toBe('none');
    expect(rejected.external).toMatchObject({ dueAt: null, state: 'none' });
    expect(rejected.rights.recordExternalReport).toBe(false);
    const stamps = await prisma.incident.findUniqueOrThrow({ where: { id: inc.id } });
    expect([stamps.externalReportDueAt, stamps.externalReminderSentAt, stamps.externalOverdueSentAt]).toEqual([
      null,
      null,
      null,
    ]);
    const duty = await prisma.incidentEvent.findMany({ where: { incidentId: inc.id, kind: 'external_duty' } });
    expect(duty).toHaveLength(1);
    expect(duty[0]!.shared).toBe(false);

    const path = `/api/incidents/${inc.id}`;
    await w.as.admin.patch(`${path}/severity`).send({ severity: 'sev4', reason: 'x' }).expect(200);
    const raised = await w.as.admin.patch(`${path}/severity`).send({ severity: 'sev2', reason: 'y' }).expect(200);
    expect(raised.body.external).toMatchObject({ dueAt: null, state: 'none' });
    await w.as.admin
      .patch(path)
      .send({ class: 'service', typeId: w.t.service.id, details: DETAILS.service, applicationIds: [w.app.id] })
      .expect(200);
    const back = await w.as.admin
      .patch(path)
      .send({ class: 'security', typeId: w.t.security.id, details: DETAILS.security })
      .expect(200);
    expect(back.body.external).toMatchObject({ dueAt: null, state: 'none' });
    expect(await prisma.incidentEvent.count({ where: { incidentId: inc.id, kind: 'external_duty' } })).toBe(1);

    const rep = (await w.as.admin.get('/api/reports/incidents').expect(200)).body;
    expect(rep.external).toMatchObject({ outstanding: 0, overdue: 0, late: 0 });
    expect(rep.ackTargets.find((x: { severity: string }) => x.severity === 'sev2')).toMatchObject({
      met: 0,
      missed: 0,
      pending: 0,
    });
  });

  it('keeps a report already complete, without counting it as late', async () => {
    const w = await world();
    const detectedAt = new Date(Date.now() - 100 * HOUR).toISOString();
    const inc = await created(w, 'security', { severity: 'sev1', occurredAt: detectedAt, detectedAt });
    await tellAll(w.as.admin, inc.id, new Date(), 'REF-2');
    const rejected = (
      await w.as.admin.patch(`/api/incidents/${inc.id}/status`).send({ status: 'rejected', reason: 'A drill' }).expect(200)
    ).body;
    expect(rejected.external.dueAt).not.toBeNull();
    expect(rejected.external.records.map((r: { reference: string }) => r.reference)).toContain('REF-2');
    expect(await prisma.incidentEvent.count({ where: { incidentId: inc.id, kind: 'external_duty' } })).toBe(0);
    const rep = (await w.as.admin.get('/api/reports/incidents').expect(200)).body;
    expect(rep.external.late).toBe(0);
  });
});

describe('external reporting per audience (FR-13.20, GAP-21)', () => {
  const path = (id: string) => `/api/incidents/${id}/external-report`;
  const told = (audience: string, at: Date, reference = 'REF') => ({
    audience,
    outcome: 'told',
    toldAt: at.toISOString(),
    recipient: 'Someone',
    reference,
  });

  it('is overdue until all three audiences are settled, then late if any was after the deadline', async () => {
    const w = await world();
    const detectedAt = new Date(Date.now() - 100 * HOUR);
    const inc = await created(w, 'security', {
      severity: 'sev1',
      occurredAt: detectedAt.toISOString(),
      detectedAt: detectedAt.toISOString(),
    });
    const inTime = new Date(detectedAt.getTime() + 10 * HOUR);
    await w.as.admin.patch(path(inc.id)).send(told('authority', inTime, 'AUTH-1')).expect(200);
    const one = (
      await w.as.admin
        .patch(path(inc.id))
        .send({ audience: 'partners', outcome: 'none_affected', reason: 'Only internal systems' })
        .expect(200)
    ).body;
    expect(one.external.state).toBe('overdue');
    expect(one.external.outstanding).toEqual(['individuals']);
    // Recorded now, after the deadline: "none affected" counts as late.
    expect(one.external.audiences.find((a: { audience: string }) => a.audience === 'partners')).toMatchObject({
      outcome: 'none_affected',
      late: true,
    });
    const done = (await w.as.admin.patch(path(inc.id)).send(told('individuals', inTime)).expect(200)).body;
    expect(done.external.state).toBe('reported_late');
    expect(done.external.outstanding).toEqual([]);
    expect(done.external.records.find((r: { audience: string }) => r.audience === 'partners').noneReason).toBe(
      'Only internal systems',
    );

    const list = (await w.as.admin.get('/api/incidents').expect(200)).body.data;
    expect(list[0].external.state).toBe('reported_late');
    const rep = (await w.as.admin.get('/api/reports/incidents').expect(200)).body;
    expect(rep.external.late).toBe(1);
    expect(rep.external.items.late[0].late).toEqual(['partners']);

    // Correcting partners to "told in time" clears the lateness; the timeline only grows.
    const before = await prisma.incidentEvent.count({ where: { incidentId: inc.id, kind: 'external_report' } });
    const fixed = (await w.as.admin.patch(path(inc.id)).send(told('partners', inTime)).expect(200)).body;
    expect(fixed.external.state).toBe('reported');
    expect(await prisma.incidentEvent.count({ where: { incidentId: inc.id, kind: 'external_report' } })).toBe(before + 1);
    expect(await prisma.incidentExternalNotice.count({ where: { incidentId: inc.id } })).toBe(3);
  });

  it('validates with 422, hides with 404 and refuses non-admins with 403', async () => {
    const w = await world();
    const inc = await created(w, 'security', { severity: 'sev2' });
    const now = new Date();
    // The authority can never be "none affected".
    await w.as.admin
      .patch(path(inc.id))
      .send({ audience: 'authority', outcome: 'none_affected', reason: 'No one' })
      .expect(422);
    await w.as.admin.patch(path(inc.id)).send({ audience: 'partners', outcome: 'none_affected' }).expect(422);
    await w.as.admin.patch(path(inc.id)).send({ audience: 'press', outcome: 'told' }).expect(422);
    await w.as.admin.patch(path(inc.id)).send({ ...told('authority', now), reference: '' }).expect(422);
    await w.as.admin.patch(path(inc.id)).send(told('authority', new Date(now.getTime() + 2 * HOUR))).expect(422);
    await w.as.admin.patch(path(inc.id)).send(told('authority', new Date(now.getTime() - 10 * HOUR))).expect(422);
    // The reporter can see it but not record; a stranger cannot see it at all.
    await w.as.reporter.patch(path(inc.id)).send(told('authority', now)).expect(403);
    await w.as.stranger.patch(path(inc.id)).send(told('authority', now)).expect(404);
    expect(await prisma.incidentExternalNotice.count()).toBe(0);

    // Deleted incidents cannot be recorded on.
    await w.as.admin.delete(`/api/incidents/${inc.id}`).send({ reason: 'Duplicate' }).expect(200);
    await w.as.admin.patch(path(inc.id)).send(told('authority', now)).expect(404);
  });

  it('lowering removes a partly settled duty but keeps what was recorded', async () => {
    const w = await world();
    const inc = await created(w, 'security', { severity: 'sev1' });
    await w.as.admin.patch(path(inc.id)).send(told('authority', new Date())).expect(200);
    const lowered = (
      await w.as.admin.patch(`/api/incidents/${inc.id}/severity`).send({ severity: 'sev3', reason: 'No data' }).expect(200)
    ).body;
    expect(lowered.external).toMatchObject({ dueAt: null, state: 'none', outstanding: [] });
    expect(lowered.external.records).toHaveLength(1);
    expect(await prisma.incidentEvent.count({ where: { incidentId: inc.id, kind: 'external_duty' } })).toBe(1);
  });

  it('exports one escaped column per audience', async () => {
    const w = await world();
    const inc = await created(w, 'security', { severity: 'sev1' });
    await w.as.admin.patch(path(inc.id)).send(told('authority', new Date(), '=HYPERLINK("x")')).expect(200);
    const csv = (await w.as.admin.get('/api/incidents/export').expect(200)).text;
    const [header, row] = csv.replace(/^\uFEFF/, '').trim().split('\r\n');
    expect(header).toContain('External: National cyber security authority');
    expect(header).toContain('External: Affected individuals');
    expect(row).toMatch(/Told \d{4}-/);
    expect(row).toContain('Outstanding');
    // The reference is not exported at all.
    expect(csv).not.toContain('HYPERLINK');
  });
});

describe('attachments (FR-13.2, FR-1.2)', () => {
  async function storedCount(): Promise<number> {
    const entries = await fs
      .readdir(path.join(env.storageRoot, 'incidents'), { recursive: true, withFileTypes: true })
      .catch(() => []);
    return entries.filter((e) => e.isFile()).length;
  }

  function upload(agent: Agent, id: string, count: number) {
    let req = agent.post(`/api/incidents/${id}/attachments`);
    for (let i = 0; i < count; i += 1) req = req.attach('attachments', Buffer.from(`line ${i}\n`), `log${i}.log`);
    return req;
  }

  it('holds at most 10 files, counting those already there, and writes nothing it refuses', async () => {
    const w = await world();
    const inc = await created(w, 'service');
    await upload(w.as.reporter, inc.id, 8).expect(201);
    const before = await storedCount();
    const refused = await upload(w.as.reporter, inc.id, 3).expect(422);
    expect(refused.body.error.message).toMatch(/at most 10/);
    expect(await storedCount()).toBe(before);
    expect(await prisma.incidentAttachment.count({ where: { incidentId: inc.id } })).toBe(8);
    await upload(w.as.reporter, inc.id, 2).expect(201);
    await upload(w.as.admin, inc.id, 1).expect(422);
    expect(await storedCount()).toBe(before + 2);
  });

  it('holds the limit against two uploads at once', async () => {
    const w = await world();
    const inc = await created(w, 'service');
    const before = await storedCount();
    const results = await Promise.all([upload(w.as.reporter, inc.id, 6), upload(w.as.admin, inc.id, 6)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 422]);
    expect(await prisma.incidentAttachment.count({ where: { incidentId: inc.id } })).toBe(6);
    expect(await storedCount()).toBe(before + 6);
  });
});

describe('a deleted incident is read-only (FR-13.17)', () => {
  it('offers an admin no write right or move, only restore and the access log', async () => {
    const w = await world();
    const inc = await created(w, 'field_safety', { people: [{ role: 'Farmer', name: 'Abebe Kebede' }] });
    const due = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    await w.as.admin
      .post(`/api/incidents/${inc.id}/actions`)
      .send({ description: 'Follow up', ownerId: w.users.admin.id, dueDate: due })
      .expect(201);
    await w.as.admin.delete(`/api/incidents/${inc.id}`).send({ reason: 'Test entry' }).expect(200);

    const detail = (await w.as.admin.get(`/api/incidents/${inc.id}`).expect(200)).body;
    expect(detail.availableTransitions).toEqual([]);
    expect(detail.rights).toMatchObject({
      admin: true,
      manage: false,
      respond: false,
      addNotes: false,
      addAttachments: false,
      linkIssues: false,
      manageActions: false,
      editPeople: false,
      recordExternalReport: false,
      takeLead: false,
    });
    expect(detail.actions[0]).toMatchObject({ canEdit: false, canChangeState: false });
    // Reading is unchanged.
    expect(detail.people).toHaveLength(1);
    expect(detail.actions).toHaveLength(1);

    const list = (await w.as.admin.get('/api/incidents?deleted=true').expect(200)).body;
    expect(list.data[0].availableTransitions).toEqual([]);
    expect(list.data[0].rights).toMatchObject({ admin: true, manage: false, respond: false });

    await w.as.admin.get(`/api/incidents/${inc.id}/access-log`).expect(200);
    const restored = (await w.as.admin.post(`/api/incidents/${inc.id}/restore`).expect(200)).body;
    expect(restored.rights).toMatchObject({ manage: true, respond: true });
  });
});

describe('follow-up actions (FR-13.13)', () => {
  it('needs an owner who can see the incident, and lets the owner only finish or drop it', async () => {
    const w = await world();
    const inc = await created(w, 'security');
    const path = `/api/incidents/${inc.id}/actions`;
    const due = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
    await w.as.admin.post(path).send({ description: 'Rotate keys', ownerId: w.users.stranger.id, dueDate: due }).expect(422);
    const res = await w.as.admin
      .post(path)
      .send({ description: 'Rotate keys', ownerId: w.users.reporter.id, dueDate: due })
      .expect(201);
    const actionId = res.body.actions[0].id as string;
    expect(res.body.actions[0].overdue).toBe(true);

    const mine = await w.as.reporter.get('/api/incidents/actions/mine').expect(200);
    expect(mine.body.data).toHaveLength(1);
    const adminView = await w.as.admin.get('/api/incidents/actions/mine').expect(200);
    expect(adminView.body.data).toHaveLength(1); // overdue, so admins see it
    expect((await w.as.stranger.get('/api/incidents/actions/mine').expect(200)).body.data).toEqual([]);

    const one = `${path}/${actionId}`;
    await w.as.reporter.patch(one).send({ description: 'Changed' }).expect(403);
    await w.as.reporter.patch(one).send({ state: 'dropped' }).expect(422);
    const dropped = await w.as.reporter.patch(one).send({ state: 'dropped', droppedReason: 'Not needed' }).expect(200);
    expect(dropped.body.actions[0]).toMatchObject({ state: 'dropped', droppedReason: 'Not needed' });
    // The reporter is not a responder: they see only their own action, and no review.
    expect(dropped.body).not.toHaveProperty('review');
    await w.as.stranger.patch(one).send({ state: 'done' }).expect(404);

    // FR-13.16 - an edit that leaves the state alone is still on the timeline.
    const edits = () =>
      prisma.incidentEvent.count({ where: { incidentId: inc.id, text: 'Follow-up action edited.' } });
    await w.as.admin.patch(one).send({ description: 'Rotate all keys' }).expect(200);
    await w.as.admin.patch(one).send({ description: 'Rotate all keys' }).expect(200);
    expect(await edits()).toBe(1);

    // A new due date clears the overdue stamp so the job warns again.
    await prisma.incidentAction.update({ where: { id: actionId }, data: { overdueNotifiedAt: new Date() } });
    const later = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
    await w.as.admin.patch(one).send({ dueDate: later, state: 'open' }).expect(200);
    const row = await prisma.incidentAction.findUniqueOrThrow({ where: { id: actionId } });
    expect(row.overdueNotifiedAt).toBeNull();
  });
});

describe('follow-up actions on a rejected incident (FR-13.13, FR-13.15)', () => {
  it('keeps them as history: none listed, overdue, added or changed', async () => {
    const w = await world();
    const inc = await created(w, 'security');
    const path = `/api/incidents/${inc.id}/actions`;
    const due = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
    const added = await w.as.admin
      .post(path)
      .send({ description: 'Rotate keys', ownerId: w.users.reporter.id, dueDate: due })
      .expect(201);
    const one = `${path}/${added.body.actions[0].id as string}`;
    expect((await w.as.reporter.get('/api/incidents/actions/mine').expect(200)).body.data).toHaveLength(1);

    const rejected = (
      await w.as.admin
        .patch(`/api/incidents/${inc.id}/status`)
        .send({ status: 'rejected', reason: 'A drill' })
        .expect(200)
    ).body;

    expect(rejected.actions).toHaveLength(1);
    expect(rejected.actions[0]).toMatchObject({
      state: 'open',
      overdue: false,
      canEdit: false,
      canChangeState: false,
    });
    expect(rejected.rights.manageActions).toBe(false);
    for (const agent of [w.as.reporter, w.as.admin]) {
      expect((await agent.get('/api/incidents/actions/mine').expect(200)).body.data).toEqual([]);
    }

    await w.as.admin
      .post(path)
      .send({ description: 'Another', ownerId: w.users.admin.id, dueDate: due })
      .expect(409);
    await w.as.admin.patch(one).send({ description: 'Changed' }).expect(409);
    await w.as.reporter.patch(one).send({ state: 'done' }).expect(409);
    // Someone who cannot see the incident still learns nothing (NFR-10).
    await w.as.stranger.patch(one).send({ state: 'done' }).expect(404);

    const rows = await prisma.incidentAction.findMany({ where: { incidentId: inc.id } });
    expect(rows.map((r) => [r.description, r.state])).toEqual([['Rotate keys', 'open']]);
  });
});

describe('admin incident types (FR-13.1)', () => {
  it('retires a used type instead of deleting it', async () => {
    const w = await world();
    await w.as.dev.get('/api/admin/incident-types').expect(403);
    const fresh = await w.as.admin.post('/api/admin/incident-types').send({ class: 'service', name: 'Failed release' }).expect(201);
    await w.as.admin.delete(`/api/admin/incident-types/${fresh.body.id}`).expect(204);
    await created(w, 'service');
    await w.as.admin.delete(`/api/admin/incident-types/${w.t.service.id}`).expect(409);
    const retired = await w.as.admin.patch(`/api/admin/incident-types/${w.t.service.id}`).send({ active: false }).expect(200);
    expect(retired.body).toMatchObject({ active: false, used: true });
    const meta = await w.as.reporter.get('/api/incidents/meta').expect(200);
    expect(meta.body.types.map((t: { id: number }) => t.id)).not.toContain(w.t.service.id);
    expect(meta.body).not.toHaveProperty('leadCandidates');
  });
});

describe('report (FR-13.15)', () => {
  it('leaves rejected incidents out of every figure, shows their number and keeps them listed', async () => {
    const w = await world();
    await created(w, 'service', { severity: 'sev3' });
    const gone = await created(w, 'security', { severity: 'sev2' });
    const due = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
    await w.as.admin
      .post(`/api/incidents/${gone.id}/actions`)
      .send({ description: 'Follow up', ownerId: w.users.admin.id, dueDate: due })
      .expect(201);
    await w.as.admin.patch(`/api/incidents/${gone.id}/status`).send({ status: 'rejected', reason: 'A drill' }).expect(200);

    const rep = (await w.as.admin.get('/api/reports/incidents').expect(200)).body;
    expect(rep).toMatchObject({ total: 1, rejected: 1, actions: { open: 0, overdue: 0 } });
    expect(rep.byClass.find((c: { class: string }) => c.class === 'security').count).toBe(0);
    expect(rep.byType).toHaveLength(1);
    expect(rep.bySeverity.map((s: { count: number }) => s.count)).toEqual([0, 0, 1, 0]);

    // The rejected number follows the class filter and the period.
    const service = (await w.as.admin.get('/api/reports/incidents?class=service').expect(200)).body;
    expect(service).toMatchObject({ total: 1, rejected: 0 });
    const past = (await w.as.admin.get('/api/reports/incidents?from=2020-01-01&to=2020-01-31').expect(200)).body;
    expect(past).toMatchObject({ total: 0, rejected: 0 });

    const list = (await w.as.admin.get('/api/incidents').expect(200)).body;
    expect(list.meta.total).toBe(2);
    const csv = await w.as.admin.get('/api/incidents/export').expect(200);
    expect(csv.text).toContain(gone.number);
  });

  it('counts what is in the period, with reopens and targets', async () => {
    const w = await world();
    const a = await created(w, 'service', { severity: 'sev1' });
    await created(w, 'security', { severity: 'sev2' });
    const path = `/api/incidents/${a.id}/status`;
    await w.as.admin.patch(path).send({ status: 'acknowledged' }).expect(200);
    await w.as.admin.patch(path).send({ status: 'investigating' }).expect(200);
    await w.as.admin.patch(path).send({ status: 'resolved', resolutionSummary: 'x' }).expect(200);
    await w.as.admin.patch(path).send({ status: 'investigating', reason: 'again' }).expect(200);

    const rep = (await w.as.admin.get('/api/reports/incidents').expect(200)).body;
    expect(rep.total).toBe(2);
    expect(rep.reopened.count).toBe(1);
    expect(rep.ackTargets.find((x: { severity: string }) => x.severity === 'sev1').met).toBe(1);
    expect(rep.external.outstanding).toBe(1); // the security SEV2, within its 72 hours
    expect(rep.actions).toEqual({ open: 0, overdue: 0 });
    const filtered = (await w.as.admin.get('/api/reports/incidents?class=service').expect(200)).body;
    expect(filtered.total).toBe(1);
    expect(filtered.external.outstanding).toBe(0);
    await w.as.admin.get('/api/reports/incidents?from=2026-02-31&to=2026-03-01').expect(422);
  });
});
