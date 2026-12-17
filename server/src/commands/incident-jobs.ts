import type { Prisma } from '@prisma/client';
import { prisma, notDeleted } from '../prisma.js';
import { env } from '../env.js';
import { describeMailError, type SendMail } from '../lib/mailer.js';
import { deleteStoredFile } from '../domain/uploads.js';
import { composeIncidentEmail } from '../domain/incident-mail.js';
import { canSeeIncidentShape } from '../domain/incident-visibility.js';
import { notifyIncident, queueIncidentEmail } from '../domain/incident-notifications.js';
import {
  EXTERNAL_REMINDER_HOURS,
  PEOPLE_RETENTION_YEARS,
  RECORD_RETENTION_YEARS,
  activityCutoff,
  EXTERNAL_AUDIENCES,
  externalState,
  outstandingAudiences,
  retentionCutoff,
} from '../domain/incident-rules.js';

/**
 * The scheduled work of the incident module (NFR-8): email delivery
 * (FR-13.19), deadline reminders (FR-13.13, FR-13.20) and retention
 * (FR-13.16, FR-13.17). Each item is handled on its own, so one failure never
 * stops the rest. Incident text is never logged (NFR-10): log lines carry ids
 * and error codes only.
 */

export const EMAIL_RETRY_MINUTES = 15;
/** About 24 hours of retries. Counted in attempts, so time without mail set up costs none. */
export const EMAIL_MAX_ATTEMPTS = (24 * 60) / EMAIL_RETRY_MINUTES;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

function logFailure(job: string, id: string | bigint, error: unknown) {
  // Never the message: a database error can quote the values of the query.
  const { code, name } = (error ?? {}) as { code?: string; name?: string };
  console.error(`[${job}] ${id} failed: ${code ?? name ?? 'unknown error'}`);
}

export type EmailResult = {
  sent: number;
  retrying: number;
  abandoned: number;
  /** Not sent and never will be: the recipient or the incident is gone. */
  closed: number;
  /** Held back because mail is not configured. */
  unconfigured: number;
};

/**
 * Sends every queued incident email that is due (FR-13.19). `send` is null when
 * mail is not configured. Delivery is at least once: a row is claimed by moving
 * its next attempt into the future before sending, so an overlapping run skips
 * it, and a run that dies mid-send leaves it to be tried again.
 */
export async function deliverIncidentEmails(
  send: SendMail | null,
  now = new Date(),
): Promise<EmailResult> {
  const started = Date.now();
  const clock = () => new Date(now.getTime() + (Date.now() - started));

  const due = await prisma.incidentEmail.findMany({
    where: { sentAt: null, nextAttemptAt: { lte: now } },
    orderBy: [{ nextAttemptAt: 'asc' }, { id: 'asc' }],
    take: 100,
    select: { id: true, nextAttemptAt: true },
  });

  const result: EmailResult = { sent: 0, retrying: 0, abandoned: 0, closed: 0, unconfigured: 0 };

  for (const row of due) {
    try {
      const retryAt = new Date(clock().getTime() + EMAIL_RETRY_MINUTES * MINUTE);
      const claim = await prisma.incidentEmail.updateMany({
        where: { id: row.id, sentAt: null, nextAttemptAt: row.nextAttemptAt },
        data: { nextAttemptAt: retryAt },
      });
      if (claim.count === 0) continue;

      // Read after the claim, so the message states what is true now.
      const email = await prisma.incidentEmail.findUnique({
        where: { id: row.id },
        include: {
          user: {
            select: {
              id: true,
              email: true,
              role: true,
              status: true,
              deletedAt: true,
              applications: { select: { applicationId: true } },
            },
          },
          incident: {
            select: {
              id: true,
              number: true,
              class: true,
              severity: true,
              status: true,
              reporterId: true,
              leadId: true,
              deletedAt: true,
              participants: { select: { userId: true } },
              applications: { select: { applicationId: true } },
            },
          },
        },
      });
      if (!email) continue;
      const { user, incident } = email;

      const closedBecause = incident.deletedAt
        ? 'the incident was deleted'
        : user.status !== 'active' || user.deletedAt
          ? 'the recipient is no longer active'
          : // FR-13.14, NFR-10 - a role or lead may have changed since it was queued.
            !canSeeIncidentShape(
                user,
                {
                  class: incident.class,
                  reporterId: incident.reporterId,
                  leadId: incident.leadId,
                  participantIds: incident.participants.map((p) => p.userId),
                  applicationIds: incident.applications.map((a) => a.applicationId),
                },
                user.applications.map((a) => a.applicationId),
              )
            ? 'the recipient can no longer see the incident'
            : null;

      if (closedBecause) {
        await prisma.incidentEmail.updateMany({
          where: { id: row.id },
          data: { nextAttemptAt: null, lastError: `Not sent: ${closedBecause}` },
        });
        result.closed += 1;
        continue;
      }

      if (!send) {
        await prisma.incidentEmail.updateMany({
          where: { id: row.id },
          data: { lastError: 'Mail is not configured' },
        });
        result.unconfigured += 1;
        continue;
      }

      try {
        await send({ to: user.email, ...composeIncidentEmail(incident, email.kind, env.WEB_ORIGIN) });
      } catch (error) {
        const attempts = email.attempts + 1;
        const giveUp = attempts >= EMAIL_MAX_ATTEMPTS;
        const reason = describeMailError(error);
        await prisma.incidentEmail.updateMany({
          where: { id: row.id },
          data: {
            attempts,
            lastError: giveUp ? `${reason}. Gave up after ${attempts} attempts.` : reason,
            nextAttemptAt: giveUp ? null : new Date(clock().getTime() + EMAIL_RETRY_MINUTES * MINUTE),
          },
        });
        result[giveUp ? 'abandoned' : 'retrying'] += 1;
        continue;
      }

      await prisma.incidentEmail.updateMany({
        where: { id: row.id },
        data: { sentAt: clock(), lastError: null, nextAttemptAt: null },
      });
      result.sent += 1;
    } catch (error) {
      logFailure('incident-email', row.id, error);
    }
  }

  return result;
}

export type DeadlineResult = { reminders: number; overdue: number; actions: number };

/** FR-13.20 external reporting reminders and FR-13.13 overdue follow-up actions. */
export async function incidentDeadlines(now = new Date()): Promise<DeadlineResult> {
  const result: DeadlineResult = { reminders: 0, overdue: 0, actions: 0 };

  const owed = {
    ...notDeleted,
    class: 'security',
    severity: { in: ['sev1', 'sev2'] },
    // A rejected record is not an incident, so nothing has to be reported.
    status: { not: 'rejected' },
    externalReportDueAt: { not: null },
    externalOverdueSentAt: null,
    // FR-13.20 - reminders continue while any audience is unsettled.
    OR: EXTERNAL_AUDIENCES.map((audience) => ({ externalNotices: { none: { audience } } })),
  } satisfies Prisma.IncidentWhereInput;

  const candidates = await prisma.incident.findMany({
    where: owed,
    select: {
      id: true,
      detectedAt: true,
      externalReportDueAt: true,
      externalReminderSentAt: true,
      externalNotices: { select: { audience: true, settledAt: true } },
    },
  });

  for (const incident of candidates) {
    const overdue =
      externalState({ externalReportDueAt: incident.externalReportDueAt, notices: incident.externalNotices }, now) ===
      'overdue';
    const reminderDue =
      !incident.externalReminderSentAt &&
      now.getTime() >= incident.detectedAt.getTime() + EXTERNAL_REMINDER_HOURS * HOUR;
    if (!overdue && !reminderDue) continue;

    const kind = overdue ? 'external_overdue' : 'external_reminder';
    try {
      const sent = await prisma.$transaction(async (tx) => {
        // The stamp is the claim: only the run that sets it sends.
        const claim = await tx.incident.updateMany({
          where: { ...owed, id: incident.id, ...(overdue ? {} : { externalReminderSentAt: null }) },
          data: overdue
            ? {
                externalOverdueSentAt: now,
                // A reminder that never went out is superseded by this one.
                externalReminderSentAt: incident.externalReminderSentAt ?? now,
              }
            : { externalReminderSentAt: now },
        });
        if (claim.count === 0) return false;
        // In-app only: which audiences are still to be told. Email never says (FR-13.19).
        const settled = await tx.incidentExternalNotice.findMany({
          where: { incidentId: incident.id },
          select: { audience: true },
        });
        await notifyIncident(
          `incident.${kind}`,
          {
            incidentId: incident.id,
            actorId: null,
            actorName: 'Scheduler',
            outstandingAudiences: outstandingAudiences(settled),
          },
          tx,
        );
        await queueIncidentEmail(incident.id, kind, tx);
        return true;
      });
      if (sent) result[overdue ? 'overdue' : 'reminders'] += 1;
    } catch (error) {
      logFailure('incident-deadlines', incident.id, error);
    }
  }

  // FR-13.13 - overdue from the day after the due date. Closing the incident does
  // not close them. FR-13.15 - those on a rejected record are never chased.
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const late = {
    state: 'open',
    dueDate: { lt: today },
    overdueNotifiedAt: null,
    incident: { ...notDeleted, status: { not: 'rejected' } },
  } satisfies Prisma.IncidentActionWhereInput;

  const actions = await prisma.incidentAction.findMany({
    where: late,
    select: { id: true, incidentId: true, ownerId: true },
  });

  for (const action of actions) {
    try {
      const sent = await prisma.$transaction(async (tx) => {
        const claim = await tx.incidentAction.updateMany({
          where: { ...late, id: action.id },
          data: { overdueNotifiedAt: now },
        });
        if (claim.count === 0) return false;
        await notifyIncident(
          'incident.action_overdue',
          {
            incidentId: action.incidentId,
            actorId: null,
            actorName: 'Scheduler',
            targetUserId: action.ownerId,
          },
          tx,
        );
        return true;
      });
      if (sent) result.actions += 1;
    } catch (error) {
      logFailure('incident-deadlines', action.id, error);
    }
  }

  return result;
}

export type RetentionResult = { peoplePurged: number; removed: number; failed: number };

/**
 * Closed, and closed that long ago. `closedAt` may keep the first closing, so a
 * later closing recorded in the timeline also holds the record back. A reopened
 * incident is not closed and so never matches.
 */
function closedBefore(cutoff: Date) {
  return {
    status: 'closed',
    closedAt: { lte: cutoff },
    events: { none: { kind: 'status', toValue: 'closed', createdAt: { gt: cutoff } } },
  } satisfies Prisma.IncidentWhereInput;
}

/**
 * FR-13.16 - rejected, and rejected that long ago. The timeline entry of the
 * rejection is the only record of when it happened.
 */
function rejectedBefore(cutoff: Date) {
  return {
    status: 'rejected',
    events: {
      some: { kind: 'status', toValue: 'rejected', createdAt: { lte: cutoff } },
      none: { kind: 'status', toValue: 'rejected', createdAt: { gt: cutoff } },
    },
  } satisfies Prisma.IncidentWhereInput;
}

/**
 * FR-13.16 - neither closed nor rejected (a reopened incident is not closed),
 * reported that long ago, and not updated since `quietSince`. An update is a
 * timeline entry written by a person: every change a person makes records one.
 * `updatedAt` is not used, because the scheduled jobs move it too, and entries
 * with no actor are the system's own, such as the note this job leaves.
 */
function abandonedBefore(cutoff: Date, quietSince: Date) {
  return {
    status: { notIn: ['closed', 'rejected'] },
    createdAt: { lte: cutoff },
    events: { none: { actorId: { not: null }, createdAt: { gt: quietSince } } },
  } satisfies Prisma.IncidentWhereInput;
}

/**
 * The scheduled retention (FR-13.16, FR-13.17). Deleted incidents are not
 * exempt: a soft delete does not extend how long anything is kept.
 */
export async function incidentRetention(now = new Date()): Promise<RetentionResult> {
  const result: RetentionResult = { peoplePurged: 0, removed: 0, failed: 0 };

  // FR-13.17 (Q25) - security and field/safety records go after 7 years: counted
  // from closing, from rejection, or, for one neither closed nor rejected, from
  // reporting once it has been quiet 6 months. Service incidents never do.
  const recordCutoff = retentionCutoff(RECORD_RETENTION_YEARS, now);
  const expired = {
    OR: [
      closedBefore(recordCutoff),
      rejectedBefore(recordCutoff),
      abandonedBefore(recordCutoff, activityCutoff(now)),
    ],
    class: { in: ['security', 'field_safety'] },
  } satisfies Prisma.IncidentWhereInput;

  const records = await prisma.incident.findMany({ where: expired, select: { id: true } });

  for (const { id } of records) {
    try {
      const removed = await prisma.$transaction(
        async (tx) => {
          // Locks the row and checks again, so a reopen cannot slip in between
          // this check and the removal of the files.
          const lock = await tx.incident.updateMany({
            where: { ...expired, id },
            data: { updatedAt: now },
          });
          if (lock.count === 0) return false;
          const incident = await tx.incident.findUniqueOrThrow({
            where: { id },
            select: { number: true, attachments: { select: { path: true } } },
          });
          // Files first: if one cannot be deleted the record stays, and the next
          // run tries again rather than leaving a file nothing points to.
          for (const file of incident.attachments) await deleteStoredFile(file.path);
          await tx.incidentAccessLog.create({
            data: {
              incidentId: id,
              incidentNumber: incident.number,
              userId: null,
              action: 'retention_removed',
              at: now,
            },
          });
          await tx.incident.delete({ where: { id } });
          return true;
        },
        { timeout: 60_000 },
      );
      if (removed) result.removed += 1;
    } catch (error) {
      logFailure('incident-retention', id, error);
      result.failed += 1;
    }
  }

  // FR-13.16 - names and contacts go 2 years after closing or rejection, or, for
  // an incident that is neither, 2 years after reporting once 6 months quiet.
  // The rest of the record stays.
  const cutoff = retentionCutoff(PEOPLE_RETENTION_YEARS, now);
  const stale = {
    OR: [closedBefore(cutoff), rejectedBefore(cutoff), abandonedBefore(cutoff, activityCutoff(now))],
    people: { some: {} },
  } satisfies Prisma.IncidentWhereInput;

  const withPeople = await prisma.incident.findMany({ where: stale, select: { id: true } });

  for (const { id } of withPeople) {
    try {
      const purged = await prisma.$transaction(async (tx) => {
        const claim = await tx.incident.updateMany({
          where: { ...stale, id },
          data: { peoplePurgedAt: now },
        });
        if (claim.count === 0) return false;
        await tx.incidentPerson.deleteMany({ where: { incidentId: id } });
        await tx.incidentEvent.create({
          data: {
            incidentId: id,
            actorId: null,
            kind: 'note',
            text: 'Names and contact details of the people involved were removed at the end of their retention period.',
            happenedAt: now,
          },
        });
        return true;
      });
      if (purged) result.peoplePurged += 1;
    } catch (error) {
      logFailure('incident-retention', id, error);
      result.failed += 1;
    }
  }

  return result;
}
