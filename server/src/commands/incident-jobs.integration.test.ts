import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Prisma, User } from '@prisma/client';
import { prisma } from '../prisma.js';
import { env } from '../env.js';
import { makeUser } from '../test/factories.js';
import { externalReportDueAt, type ExternalAudience } from '../domain/incident-rules.js';
import { queueIncidentEmail } from '../domain/incident-notifications.js';
import type { MailMessage } from '../lib/mailer.js';
import {
  EMAIL_MAX_ATTEMPTS,
  deliverIncidentEmails,
  incidentDeadlines,
  incidentRetention,
} from './incident-jobs.js';

const HOUR = 3_600_000;
const MINUTE = 60_000;

let sequence = 0;

async function makeIncident(
  reporter: User,
  data: Partial<Prisma.IncidentUncheckedCreateInput> = {},
) {
  sequence += 1;
  const cls = data.class ?? 'security';
  const severity = data.severity ?? 'sev1';
  const detectedAt = (data.detectedAt as Date | undefined) ?? new Date();
  const type = await prisma.incidentType.create({
    data: { class: cls, name: `Type ${sequence}` },
  });
  return prisma.incident.create({
    data: {
      number: `INC-${String(sequence).padStart(5, '0')}`,
      class: cls,
      typeId: type.id,
      title: 'SECRET-TITLE',
      description: 'SECRET-DESCRIPTION',
      severity,
      occurredAt: detectedAt,
      detectedAt,
      reporterId: reporter.id,
      externalReportDueAt: externalReportDueAt({ class: cls, severity, status: 'reported', detectedAt }),
      ...data,
    },
  });
}

function outbox() {
  const sent: MailMessage[] = [];
  return {
    sent,
    send: async (message: MailMessage) => {
      sent.push(message);
    },
  };
}

const emails = () => prisma.incidentEmail.findMany({ orderBy: { id: 'asc' } });
const later = (minutes = 0) => new Date(Date.now() + 1000 + minutes * MINUTE);

describe('incident email delivery (FR-13.19)', () => {
  it('sends due mail once, with nothing from the incident text', async () => {
    const admin = await makeUser({ role: 'admin' });
    const incident = await makeIncident(admin);
    await queueIncidentEmail(incident.id, 'reported');

    const box = outbox();
    const now = later();
    expect(await deliverIncidentEmails(box.send, now)).toMatchObject({ sent: 1 });
    expect(await deliverIncidentEmails(box.send, later(60))).toMatchObject({ sent: 0 });

    expect(box.sent).toHaveLength(1);
    expect(box.sent[0]!.to).toBe(admin.email);
    expect(box.sent[0]!.text).toContain(`${env.WEB_ORIGIN.replace(/\/+$/, '')}/incidents/${incident.id}`);
    expect(JSON.stringify(box.sent[0])).not.toContain('SECRET');
    const [row] = await emails();
    expect(row!.sentAt).not.toBeNull();
    expect(row!.lastError).toBeNull();
    expect(row!.nextAttemptAt).toBeNull();
  });

  it('does not send twice when two runs overlap', async () => {
    const admin = await makeUser({ role: 'admin' });
    await makeUser({ role: 'admin' });
    await makeUser({ role: 'admin' });
    const incident = await makeIncident(admin);
    await queueIncidentEmail(incident.id, 'reported');

    const box = outbox();
    const now = later();
    const [a, b] = await Promise.all([
      deliverIncidentEmails(box.send, now),
      deliverIncidentEmails(box.send, now),
    ]);
    expect(a.sent + b.sent).toBe(3);
    expect(new Set(box.sent.map((m) => m.to)).size).toBe(3);
    expect(box.sent).toHaveLength(3);
  });

  it('retries a failure after 15 minutes without stopping the others', async () => {
    const bad = await makeUser({ role: 'admin' });
    const fine = await makeUser({ role: 'admin' });
    const incident = await makeIncident(bad);
    await queueIncidentEmail(incident.id, 'reported');

    const delivered: string[] = [];
    const send = async (m: MailMessage) => {
      if (m.to === bad.email) {
        throw Object.assign(new Error('535 hunter2 rejected'), { code: 'EAUTH', responseCode: 535 });
      }
      delivered.push(m.to);
    };
    const now = later();
    expect(await deliverIncidentEmails(send, now)).toMatchObject({ sent: 1, retrying: 1 });
    expect(delivered).toEqual([fine.email]);

    const failed = (await emails()).find((e) => e.userId === bad.id)!;
    expect(failed.attempts).toBe(1);
    expect(failed.sentAt).toBeNull();
    expect(failed.lastError).toBe('Sign-in to the mail server failed (EAUTH 535)');
    const wait = failed.nextAttemptAt!.getTime() - now.getTime();
    expect(wait).toBeGreaterThanOrEqual(15 * MINUTE);
    expect(wait).toBeLessThan(16 * MINUTE);

    // Not yet due, then due and successful.
    const box = outbox();
    expect(await deliverIncidentEmails(box.send, later(10))).toMatchObject({ sent: 0 });
    expect(await deliverIncidentEmails(box.send, later(20))).toMatchObject({ sent: 1 });
    expect((await emails()).every((e) => e.sentAt && e.lastError === null)).toBe(true);
  });

  it('gives up after about 24 hours and keeps the error', async () => {
    const admin = await makeUser({ role: 'admin' });
    const incident = await makeIncident(admin);
    await queueIncidentEmail(incident.id, 'reported');
    await prisma.incidentEmail.updateMany({ data: { attempts: EMAIL_MAX_ATTEMPTS - 1 } });

    const send = async () => {
      throw new Error('down');
    };
    expect(await deliverIncidentEmails(send, later())).toMatchObject({ abandoned: 1 });
    const [row] = await emails();
    expect(row!.nextAttemptAt).toBeNull();
    expect(row!.sentAt).toBeNull();
    expect(row!.lastError).toMatch(/Sending failed.*Gave up/);
  });

  it('waits, using no attempts, while mail is not configured', async () => {
    const admin = await makeUser({ role: 'admin' });
    const incident = await makeIncident(admin);
    await queueIncidentEmail(incident.id, 'reported');

    expect(await deliverIncidentEmails(null, later())).toMatchObject({ unconfigured: 1 });
    const [row] = await emails();
    expect(row).toMatchObject({ attempts: 0, lastError: 'Mail is not configured', sentAt: null });
    expect(row!.nextAttemptAt).not.toBeNull();

    const box = outbox();
    expect(await deliverIncidentEmails(box.send, later(20))).toMatchObject({ sent: 1 });
  });

  it('closes mail for inactive or deleted users, demoted admins and deleted incidents', async () => {
    const reporter = await makeUser();
    const inactive = await makeUser({ role: 'admin' });
    const removed = await makeUser({ role: 'admin' });
    const demoted = await makeUser({ role: 'admin' });
    const incident = await makeIncident(reporter);
    await queueIncidentEmail(incident.id, 'reported');
    await prisma.user.update({ where: { id: inactive.id }, data: { status: 'inactive' } });
    await prisma.user.update({ where: { id: removed.id }, data: { deletedAt: new Date() } });
    await prisma.user.update({ where: { id: demoted.id }, data: { role: 'dev' } });

    const active = await makeUser({ role: 'admin' });
    const gone = await makeIncident(reporter);
    await prisma.incidentEmail.create({
      data: { incidentId: gone.id, userId: active.id, kind: 'reported' },
    });
    await prisma.incident.update({ where: { id: gone.id }, data: { deletedAt: new Date() } });

    const box = outbox();
    expect(await deliverIncidentEmails(box.send, later())).toMatchObject({ closed: 4, sent: 0 });
    expect(box.sent).toHaveLength(0);
    const rows = await emails();
    expect(rows.every((r) => r.nextAttemptAt === null && r.lastError?.startsWith('Not sent:'))).toBe(true);
  });
});

/** FR-13.20 - record audiences as told, as the admin route would. */
async function settle(incidentId: string, audiences: ExternalAudience[], at = new Date()) {
  await prisma.incidentExternalNotice.createMany({
    data: audiences.map((audience) => ({
      incidentId,
      audience,
      outcome: 'told' as const,
      toldAt: at,
      settledAt: at,
      recipient: 'SECRET-RECIPIENT',
      reference: 'SECRET-REFERENCE',
    })),
  });
}

describe('external reporting deadlines (FR-13.20)', () => {
  const noticedAgo = (hours: number) => new Date(Date.now() - hours * HOUR);
  const notices = (type: string) => prisma.notification.findMany({ where: { type } });

  it('reminds once at 48 hours and once when the deadline passes', async () => {
    const admin = await makeUser({ role: 'admin' });
    const lead = await makeUser({ role: 'dev' });
    const incident = await makeIncident(admin, { detectedAt: noticedAgo(47), leadId: lead.id });

    expect(await incidentDeadlines()).toMatchObject({ reminders: 0, overdue: 0 });

    const at49 = new Date(Date.now() + 2 * HOUR);
    expect(await incidentDeadlines(at49)).toMatchObject({ reminders: 1, overdue: 0 });
    expect(await incidentDeadlines(at49)).toMatchObject({ reminders: 0, overdue: 0 });
    expect(await notices('incident.external_reminder')).toHaveLength(2);
    expect((await emails()).map((e) => e.kind)).toEqual(['external_reminder', 'external_reminder']);

    const at73 = new Date(Date.now() + 26 * HOUR);
    expect(await incidentDeadlines(at73)).toMatchObject({ reminders: 0, overdue: 1 });
    expect(await incidentDeadlines(at73)).toMatchObject({ reminders: 0, overdue: 0 });
    expect(await notices('incident.external_overdue')).toHaveLength(2);
    expect(await emails()).toHaveLength(4);

    const saved = await prisma.incident.findUniqueOrThrow({ where: { id: incident.id } });
    expect(saved.externalReminderSentAt).toEqual(at49);
    expect(saved.externalOverdueSentAt).toEqual(at73);
  });

  it('sends only the overdue notice when both are already due', async () => {
    const admin = await makeUser({ role: 'admin' });
    const incident = await makeIncident(admin, { detectedAt: noticedAgo(100) });

    const [a, b] = await Promise.all([incidentDeadlines(), incidentDeadlines()]);
    expect(a.overdue + b.overdue).toBe(1);
    expect(a.reminders + b.reminders).toBe(0);
    expect(await notices('incident.external_reminder')).toHaveLength(0);
    expect(await notices('incident.external_overdue')).toHaveLength(1);
    expect((await emails()).map((e) => e.kind)).toEqual(['external_overdue']);
    const saved = await prisma.incident.findUniqueOrThrow({ where: { id: incident.id } });
    expect(saved.externalReminderSentAt).not.toBeNull();
    expect(saved.externalOverdueSentAt).not.toBeNull();
  });

  it('stays quiet when reported, lowered, rejected or deleted', async () => {
    const admin = await makeUser({ role: 'admin' });
    const detectedAt = noticedAgo(100);
    const due = new Date(detectedAt.getTime() + 72 * HOUR);
    const reported = await makeIncident(admin, { detectedAt });
    await settle(reported.id, ['authority', 'partners', 'individuals']);
    await makeIncident(admin, { detectedAt, severity: 'sev3', externalReportDueAt: due });
    await makeIncident(admin, { detectedAt, status: 'rejected' });
    await makeIncident(admin, { detectedAt, deletedAt: new Date() });
    await makeIncident(admin, { detectedAt, class: 'service' });

    expect(await incidentDeadlines()).toEqual({ reminders: 0, overdue: 0, actions: 0 });
    expect(await prisma.notification.count()).toBe(0);
    expect(await emails()).toHaveLength(0);
  });

  it('keeps reminding while any audience is unsettled, naming them in-app only (GAP-21)', async () => {
    const admin = await makeUser({ role: 'admin' });
    const incident = await makeIncident(admin, { detectedAt: noticedAgo(50) });
    await settle(incident.id, ['authority']);
    await prisma.incidentExternalNotice.create({
      data: {
        incidentId: incident.id,
        audience: 'partners',
        outcome: 'none_affected',
        noneReason: 'SECRET-REASON',
        settledAt: new Date(),
      },
    });

    expect(await incidentDeadlines()).toMatchObject({ reminders: 1, overdue: 0 });
    const [reminder] = await notices('incident.external_reminder');
    expect((reminder!.data as { outstandingAudiences: string[] }).outstandingAudiences).toEqual(['individuals']);

    const at73 = new Date(Date.now() + 23 * HOUR);
    expect(await incidentDeadlines(at73)).toMatchObject({ overdue: 1 });

    // Email carries only the fixed fields (domain/incident-mail.ts).
    const box = outbox();
    await deliverIncidentEmails(box.send, new Date(at73.getTime() + MINUTE));
    expect(box.sent).toHaveLength(2);
    const mail = JSON.stringify(box.sent);
    expect(mail).not.toMatch(/SECRET|individuals|partners|authority/i);
  });

  it('stops once the last audience is settled', async () => {
    const admin = await makeUser({ role: 'admin' });
    const incident = await makeIncident(admin, { detectedAt: noticedAgo(50) });
    await settle(incident.id, ['authority', 'partners']);
    await settle(incident.id, ['individuals']);
    expect(await incidentDeadlines(new Date(Date.now() + 30 * HOUR))).toMatchObject({ reminders: 0, overdue: 0 });
    expect(await prisma.notification.count()).toBe(0);
  });
});

describe('overdue follow-up actions (FR-13.13)', () => {
  it('tells the owner and admins once, from the day after the due date', async () => {
    const admin = await makeUser({ role: 'admin' });
    const owner = await makeUser({ role: 'dev' });
    const incident = await makeIncident(admin, { class: 'service', severity: 'sev3', status: 'closed' });
    const now = new Date('2026-06-15T10:00:00Z');
    const action = (due: string, state: 'open' | 'done' = 'open') =>
      prisma.incidentAction.create({
        data: {
          incidentId: incident.id,
          description: 'SECRET-ACTION',
          ownerId: owner.id,
          dueDate: new Date(due),
          state,
        },
      });
    const late = await action('2026-06-14');
    await action('2026-06-15');
    await action('2026-06-01', 'done');

    expect(await incidentDeadlines(now)).toMatchObject({ actions: 1 });
    expect(await incidentDeadlines(now)).toMatchObject({ actions: 0 });
    const sent = await prisma.notification.findMany({ where: { type: 'incident.action_overdue' } });
    expect(sent.map((n) => n.notifiableId).sort()).toEqual([admin.id, owner.id].sort());
    const saved = await prisma.incidentAction.findUniqueOrThrow({ where: { id: late.id } });
    expect(saved.overdueNotifiedAt).toEqual(now);
  });
});

describe('follow-up actions on a rejected incident (FR-13.13, FR-13.15)', () => {
  it('are never chased', async () => {
    const admin = await makeUser({ role: 'admin' });
    const incident = await makeIncident(admin, { class: 'service', severity: 'sev3', status: 'rejected' });
    const action = await prisma.incidentAction.create({
      data: {
        incidentId: incident.id,
        description: 'SECRET-ACTION',
        ownerId: admin.id,
        dueDate: new Date('2026-06-01'),
      },
    });

    expect(await incidentDeadlines(new Date('2026-06-15T10:00:00Z'))).toMatchObject({ actions: 0 });
    expect(await prisma.notification.count({ where: { type: 'incident.action_overdue' } })).toBe(0);
    const saved = await prisma.incidentAction.findUniqueOrThrow({ where: { id: action.id } });
    expect(saved.overdueNotifiedAt).toBeNull();
  });
});

describe('incident retention (FR-13.16, FR-13.17)', () => {
  const yearsAgo = (years: number) => {
    const date = new Date();
    date.setUTCFullYear(date.getUTCFullYear() - years);
    date.setUTCDate(date.getUTCDate() - 2);
    return date;
  };
  const addPerson = (incidentId: string) =>
    prisma.incidentPerson.create({
      data: { incidentId, role: 'witness', name: 'SECRET-PERSON', contact: 'SECRET-PHONE' },
    });

  it('removes people after 2 years and keeps the rest of the record', async () => {
    const admin = await makeUser({ role: 'admin' });
    const old = await makeIncident(admin, { class: 'field_safety', status: 'closed', closedAt: yearsAgo(2) });
    const recent = await makeIncident(admin, { class: 'field_safety', status: 'closed', closedAt: yearsAgo(1) });
    const reopened = await makeIncident(admin, { class: 'field_safety', status: 'investigating', closedAt: yearsAgo(3) });
    // Closed long ago the first time, reopened and closed again lately.
    const reclosed = await makeIncident(admin, { class: 'field_safety', status: 'closed', closedAt: yearsAgo(8) });
    await prisma.incidentEvent.create({
      data: { incidentId: reclosed.id, kind: 'status', text: 'Closed', toValue: 'closed' },
    });
    for (const incident of [old, recent, reopened, reclosed]) await addPerson(incident.id);

    expect(await incidentRetention()).toEqual({ peoplePurged: 1, removed: 0, failed: 0 });
    expect(await incidentRetention()).toEqual({ peoplePurged: 0, removed: 0, failed: 0 });

    const left = await prisma.incidentPerson.findMany();
    expect(left.map((p) => p.incidentId).sort()).toEqual([recent.id, reopened.id, reclosed.id].sort());
    const saved = await prisma.incident.findUniqueOrThrow({
      where: { id: old.id },
      include: { events: true },
    });
    expect(saved.peoplePurgedAt).not.toBeNull();
    expect(saved.title).toBe('SECRET-TITLE');
    expect(saved.events).toHaveLength(1);
    expect(saved.events[0]!.actorId).toBeNull();
    expect(saved.events[0]!.text).not.toContain('SECRET');
  });

  const open = { class: 'field_safety' as const, status: 'investigating' as const };
  const entry = (incidentId: string, createdAt: Date, actorId: string | null, toValue?: string) =>
    prisma.incidentEvent.create({
      data: { incidentId, actorId, kind: toValue ? 'status' : 'note', text: 'x', toValue: toValue ?? null, createdAt },
    });
  const monthsAgo = (months: number) => new Date(Date.now() - months * 30 * 24 * HOUR);
  const peopleLeft = async () => (await prisma.incidentPerson.findMany()).map((p) => p.incidentId).sort();

  it('removes people 2 years after a rejection, dated by its timeline entry', async () => {
    const admin = await makeUser({ role: 'admin' });
    const rejected = { class: 'field_safety' as const, status: 'rejected' as const, createdAt: yearsAgo(5) };
    const old = await makeIncident(admin, rejected);
    const recent = await makeIncident(admin, rejected);
    const deleted = await makeIncident(admin, { ...rejected, deletedAt: new Date() });
    await entry(old.id, yearsAgo(2), admin.id, 'rejected');
    await entry(recent.id, yearsAgo(1), admin.id, 'rejected');
    await entry(deleted.id, yearsAgo(3), admin.id, 'rejected');
    // Something added to a rejected record lately does not hold its people back.
    await entry(old.id, new Date(), admin.id);
    for (const incident of [old, recent, deleted]) await addPerson(incident.id);

    expect(await incidentRetention()).toEqual({ peoplePurged: 2, removed: 0, failed: 0 });
    expect(await peopleLeft()).toEqual([recent.id]);
    expect(await prisma.incident.count()).toBe(3);
  });

  it('removes people from an incident left open for 2 years unless updated in the last 6 months', async () => {
    const admin = await makeUser({ role: 'admin' });
    const long = { ...open, createdAt: yearsAgo(2) };
    const quiet = await makeIncident(admin, long);
    const lapsed = await makeIncident(admin, long);
    const active = await makeIncident(admin, long);
    const young = await makeIncident(admin, { ...open, createdAt: yearsAgo(1) });
    // Closed long ago, then reopened: not closed, so recent work keeps the people.
    const reopened = await makeIncident(admin, { ...long, closedAt: yearsAgo(2) });
    // A job moving updatedAt, or the system writing an entry, is not an update.
    const system = await makeIncident(admin, { ...long, updatedAt: new Date(), externalOverdueSentAt: new Date() });
    const deleted = await makeIncident(admin, { ...long, status: 'reported', deletedAt: yearsAgo(1) });
    await entry(lapsed.id, monthsAgo(7), admin.id);
    await entry(active.id, monthsAgo(5), admin.id);
    await entry(reopened.id, monthsAgo(1), admin.id, 'investigating');
    await entry(system.id, new Date(), null);
    const all = [quiet, lapsed, active, young, reopened, system, deleted];
    for (const incident of all) await addPerson(incident.id);

    expect(await incidentRetention()).toEqual({ peoplePurged: 4, removed: 0, failed: 0 });
    expect(await peopleLeft()).toEqual([active.id, young.id, reopened.id].sort());
    // Only the people go: the records and their status stay.
    expect(await prisma.incident.count()).toBe(all.length);
    const saved = await prisma.incident.findUniqueOrThrow({ where: { id: quiet.id } });
    expect(saved).toMatchObject({ status: 'investigating', title: 'SECRET-TITLE' });
    expect(saved.peoplePurgedAt).not.toBeNull();

    // What the job itself wrote does not make the incident look active afterwards.
    await addPerson(quiet.id);
    expect(await incidentRetention()).toMatchObject({ peoplePurged: 1 });
  });

  it('removes restricted records and their files after 7 years, never service ones', async () => {
    const admin = await makeUser({ role: 'admin' });
    const closed = { status: 'closed' as const, closedAt: yearsAgo(7) };
    const security = await makeIncident(admin, closed);
    const field = await makeIncident(admin, { ...closed, class: 'field_safety' });
    const service = await makeIncident(admin, { ...closed, class: 'service' });
    const young = await makeIncident(admin, { status: 'closed', closedAt: yearsAgo(6) });
    const reopened = await makeIncident(admin, { status: 'investigating', closedAt: yearsAgo(9) });

    const name = `retention-test-${crypto.randomUUID()}.log`;
    const file = path.join(env.storageRoot, name);
    await fs.mkdir(env.storageRoot, { recursive: true });
    await fs.writeFile(file, 'evidence');
    await prisma.incidentAttachment.create({
      data: { incidentId: security.id, path: name, originalName: 'a.log', mimeType: 'text/plain', sizeBytes: 8 },
    });
    await addPerson(field.id);

    expect(await incidentRetention()).toMatchObject({ removed: 2, failed: 0 });

    const left = await prisma.incident.findMany({ select: { id: true } });
    expect(left.map((i) => i.id).sort()).toEqual([service.id, young.id, reopened.id].sort());
    await expect(fs.access(file)).rejects.toThrow();
    expect(await prisma.incidentAttachment.count()).toBe(0);
    expect(await prisma.incidentPerson.count()).toBe(0);

    const log = await prisma.incidentAccessLog.findMany({ orderBy: { incidentNumber: 'asc' } });
    expect(log.map((l) => [l.incidentNumber, l.userId, l.action])).toEqual([
      [security.number, null, 'retention_removed'],
      [field.number, null, 'retention_removed'],
    ]);
  });

  it('removes rejected and abandoned restricted records after 7 years too (Q25)', async () => {
    const admin = await makeUser({ role: 'admin' });
    const rejectedOld = await makeIncident(admin, { class: 'security', status: 'rejected', createdAt: yearsAgo(8) });
    const rejectedYoung = await makeIncident(admin, { class: 'security', status: 'rejected', createdAt: yearsAgo(8) });
    const abandoned = await makeIncident(admin, { class: 'field_safety', status: 'investigating', createdAt: yearsAgo(8) });
    const active = await makeIncident(admin, { class: 'field_safety', status: 'investigating', createdAt: yearsAgo(8) });
    const service = await makeIncident(admin, { class: 'service', status: 'rejected', createdAt: yearsAgo(8) });
    await entry(rejectedOld.id, yearsAgo(7), admin.id, 'rejected');
    await entry(rejectedYoung.id, yearsAgo(6), admin.id, 'rejected');
    await entry(abandoned.id, yearsAgo(7), admin.id, 'investigating');
    await entry(active.id, new Date(), admin.id, 'investigating');
    await entry(service.id, yearsAgo(7), admin.id, 'rejected');

    expect(await incidentRetention()).toMatchObject({ removed: 2, failed: 0 });
    const left = await prisma.incident.findMany({ select: { id: true } });
    expect(left.map((i) => i.id).sort()).toEqual([rejectedYoung.id, active.id, service.id].sort());
  });

  it('keeps a record whose file cannot be deleted, and carries on with the others', async () => {
    const admin = await makeUser({ role: 'admin' });
    const closed = { status: 'closed' as const, closedAt: yearsAgo(7) };
    const stuck = await makeIncident(admin, closed);
    const other = await makeIncident(admin, closed);
    await prisma.incidentAttachment.create({
      data: { incidentId: stuck.id, path: '../../outside', originalName: 'a', mimeType: 'text/plain', sizeBytes: 1 },
    });

    expect(await incidentRetention()).toMatchObject({ removed: 1, failed: 1 });
    expect(await prisma.incident.findUnique({ where: { id: stuck.id } })).not.toBeNull();
    expect(await prisma.incident.findUnique({ where: { id: other.id } })).toBeNull();
    expect(await prisma.incidentAccessLog.count()).toBe(1);
  });
});
