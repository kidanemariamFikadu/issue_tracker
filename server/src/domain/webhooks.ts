import crypto from 'node:crypto';
import type { IssueStatus } from '@prisma/client';
import { prisma, type Tx } from '../prisma.js';
import { decryptSecret } from './integrations.js';
import { env } from '../env.js';
import { assertSafeWebhookUrl, type OutboundOptions } from './outbound.js';

/**
 * FR-12.10 - outbound webhooks.
 *
 * An external reporter has no tracker account and gets no in-app notification
 * (FR-5.1). Instead, when something happens on an issue they filed, the tracker
 * tells the app it came from, and the app notifies its own user however it
 * likes. Delivery is retried for 24 hours and logged either way, so an admin
 * can see what failed.
 */

export type WebhookEvent =
  | 'comment.visible'
  | 'issue.resolved'
  | 'issue.closed'
  | 'issue.reopened';

/**
 * Backoff between attempts, in minutes. The last entry is the final try; once
 * it is used up the delivery is abandoned, roughly 24 hours after the first
 * attempt, as FR-12.10 requires.
 */
export const RETRY_SCHEDULE_MINUTES = [1, 5, 15, 60, 180, 360, 720, 1440];

/** How long a delivery may keep being retried. */
export const MAX_DELIVERY_AGE_MS = 24 * 60 * 60 * 1000;

export const SIGNATURE_HEADER = 'x-issue-tracker-signature';
/**
 * FR-12.1 - while a rotated secret's overlap lasts, a second signature made with the
 * PREVIOUS secret is sent too, so a receiver that has not yet been given the new
 * secret keeps verifying. A receiver checks whichever of the two it can.
 */
export const PREVIOUS_SIGNATURE_HEADER = 'x-issue-tracker-signature-previous';
export const TIMESTAMP_HEADER = 'x-issue-tracker-timestamp';
export const EVENT_HEADER = 'x-issue-tracker-event';

/**
 * HMAC-SHA256 over `<timestamp>.<body>`, so a captured request cannot be
 * replayed later with a fresh timestamp: the timestamp is inside the signed
 * material. Receivers should reject a timestamp that is far from their own
 * clock.
 */
export function signWebhook(secret: string, timestamp: string, body: string): string {
  return crypto.createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
}

/** The signature headers for one delivery: always the current secret, plus the previous one inside its overlap. */
export function signatureHeaders(
  secrets: { current: string; previous?: string | null; previousExpiresAt?: Date | null },
  timestamp: string,
  body: string,
  now: Date,
): Record<string, string> {
  const headers: Record<string, string> = {
    [SIGNATURE_HEADER]: signWebhook(secrets.current, timestamp, body),
  };
  if (secrets.previous && secrets.previousExpiresAt && secrets.previousExpiresAt > now) {
    headers[PREVIOUS_SIGNATURE_HEADER] = signWebhook(secrets.previous, timestamp, body);
  }
  return headers;
}

/** Constant-time compare, for the receiving side and for the tests. */
export function verifyWebhook(
  secret: string,
  timestamp: string,
  body: string,
  signature: string,
): boolean {
  const expected = signWebhook(secret, timestamp, body);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signature, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export type WebhookPayload = {
  event: WebhookEvent;
  issueNumber: string;
  status: IssueStatus;
  externalUserId: string;
  application: string;
  occurredAt: string;
  /** Present on comment.visible, so the app can show a preview. */
  comment?: { excerpt: string; authorName: string };
};

/**
 * FR-12.10 - whether an event on an issue may be told to the issue's app at all.
 *
 *  - only a module-filed issue with an external reporter has anyone to tell;
 *  - never when the reporter caused the event themselves;
 *  - never to an application other than the reporter's own. An external reporter
 *    belongs to exactly one app (FR-12.3), and the issue cannot be moved (FR-2.1);
 *    this is the defence in case a row was moved some other way, so one app's
 *    user identifiers and issue numbers never reach another app's endpoint.
 */
export function webhookAllowed(p: {
  source: string;
  issueApplicationId: number;
  reporterApplicationId: number | null;
  externalReporterId: string | null;
  actorExternalReporterId: string | null;
}): boolean {
  if (p.source !== 'embed' || !p.externalReporterId || p.reporterApplicationId === null) return false;
  if (p.actorExternalReporterId && p.actorExternalReporterId === p.externalReporterId) return false;
  return p.reporterApplicationId === p.issueApplicationId;
}

/**
 * Queues a webhook if the issue came from a registered app that wants one.
 * Safe to call for any issue: a staff-filed one, an app with no webhook URL, or
 * a disabled integration simply queues nothing.
 *
 * `actorExternalReporterId` suppresses the call when the reporter themselves
 * caused the event — their own app does not need telling what its user just did.
 */
export async function queueWebhook(
  params: {
    issueId: string;
    event: WebhookEvent;
    comment?: { excerpt: string; authorName: string };
    actorExternalReporterId?: string | null;
  },
  client: Tx = prisma,
): Promise<boolean> {
  const issue = await client.issueReport.findUnique({
    where: { id: params.issueId },
    select: {
      id: true,
      issueNumber: true,
      status: true,
      source: true,
      externalReporterId: true,
      externalReporter: { select: { externalUserId: true, applicationId: true } },
      application: {
        select: {
          id: true,
          name: true,
          integration: { select: { enabled: true, webhookUrl: true } },
        },
      },
    },
  });

  if (!issue) return false;
  if (
    !webhookAllowed({
      source: issue.source,
      issueApplicationId: issue.application.id,
      reporterApplicationId: issue.externalReporter?.applicationId ?? null,
      externalReporterId: issue.externalReporterId,
      actorExternalReporterId: params.actorExternalReporterId ?? null,
    })
  ) {
    return false;
  }
  if (!issue.externalReporter) return false;

  const integration = issue.application.integration;
  if (!integration?.enabled || !integration.webhookUrl) return false;

  const payload: WebhookPayload = {
    event: params.event,
    issueNumber: issue.issueNumber,
    status: issue.status,
    externalUserId: issue.externalReporter.externalUserId,
    application: issue.application.name,
    occurredAt: new Date().toISOString(),
    ...(params.comment ? { comment: params.comment } : {}),
  };

  await client.webhookDelivery.create({
    data: {
      applicationId: issue.application.id,
      event: params.event,
      issueReportId: issue.id,
      payload,
      nextAttemptAt: new Date(),
    },
  });

  return true;
}

export type DeliveryResult = {
  attempted: number;
  delivered: number;
  retrying: number;
  abandoned: number;
};

/**
 * Sends every delivery that is due. Run by the scheduler each minute (NFR-8).
 * One failure never blocks the rest: each is caught and rescheduled on its own.
 */
export async function deliverDueWebhooks(
  now = new Date(),
  fetchImpl: typeof fetch = fetch,
  resolve?: OutboundOptions['resolve'],
): Promise<DeliveryResult> {
  const due = await prisma.webhookDelivery.findMany({
    where: { deliveredAt: null, nextAttemptAt: { lte: now } },
    orderBy: { nextAttemptAt: 'asc' },
    take: 100,
    include: {
      application: {
        select: {
          integration: {
            select: {
              webhookUrl: true,
              enabled: true,
              secretEncrypted: true,
              previousSecretEncrypted: true,
              previousSecretExpiresAt: true,
            },
          },
        },
      },
    },
  });

  const result: DeliveryResult = { attempted: 0, delivered: 0, retrying: 0, abandoned: 0 };

  for (const delivery of due) {
    const integration = delivery.application.integration;
    const age = now.getTime() - delivery.createdAt.getTime();

    // Give up once the integration is gone, disabled, or the window has passed.
    if (!integration?.enabled || !integration.webhookUrl || age > MAX_DELIVERY_AGE_MS) {
      await prisma.webhookDelivery.update({
        where: { id: delivery.id },
        data: {
          nextAttemptAt: null,
          lastStatus: !integration?.enabled
            ? 'abandoned: the integration is disabled'
            : !integration.webhookUrl
              ? 'abandoned: no webhook URL'
              : 'abandoned: not delivered within 24 hours',
        },
      });
      result.abandoned += 1;
      continue;
    }

    result.attempted += 1;
    const body = JSON.stringify(delivery.payload);
    const timestamp = Math.floor(now.getTime() / 1000).toString();
    const signatures = signatureHeaders(
      {
        current: decryptSecret(integration.secretEncrypted),
        previous: integration.previousSecretEncrypted
          ? decryptSecret(integration.previousSecretEncrypted)
          : null,
        previousExpiresAt: integration.previousSecretExpiresAt,
      },
      timestamp,
      body,
      now,
    );

    let status: string;
    let ok = false;
    try {
      // The URL was checked when it was saved; DNS can change since, so look again
      // right before sending, and never follow a redirect to somewhere unchecked.
      await assertSafeWebhookUrl(integration.webhookUrl, {
        allowLocal: !env.isProduction,
        ...(resolve ? { resolve } : {}),
      });
      const response = await fetchImpl(integration.webhookUrl, {
        redirect: 'manual',
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          [EVENT_HEADER]: delivery.event,
          [TIMESTAMP_HEADER]: timestamp,
          ...signatures,
        },
        body,
        signal: AbortSignal.timeout(10_000),
      });
      ok = response.ok;
      status = `HTTP ${response.status}`;
    } catch (error) {
      status = error instanceof Error ? error.message.slice(0, 200) : 'request failed';
    }

    const attempts = delivery.attempts + 1;

    if (ok) {
      await prisma.webhookDelivery.update({
        where: { id: delivery.id },
        data: { attempts, lastStatus: status, deliveredAt: now, nextAttemptAt: null },
      });
      result.delivered += 1;
      continue;
    }

    const wait = RETRY_SCHEDULE_MINUTES[attempts - 1];
    if (wait === undefined) {
      await prisma.webhookDelivery.update({
        where: { id: delivery.id },
        data: { attempts, lastStatus: `${status} (giving up)`, nextAttemptAt: null },
      });
      result.abandoned += 1;
      continue;
    }

    await prisma.webhookDelivery.update({
      where: { id: delivery.id },
      data: {
        attempts,
        lastStatus: status,
        nextAttemptAt: new Date(now.getTime() + wait * 60_000),
      },
    });
    result.retrying += 1;
  }

  return result;
}
