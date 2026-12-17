import { Prisma, type Notification } from '@prisma/client';
import { prisma } from '../../prisma.js';
import type { AuthUser } from '../../middleware/auth.js';
import { visibleIssueIds } from '../../domain/visibility.js';
import { incidentVisibilityFilter } from '../../domain/incident-visibility.js';
import { ACCOUNT_NOTIFICATION_TYPES, BACKUP_NOTIFICATION_TYPES } from '../../domain/notifications.js';
import { can } from '../../domain/permissions.js';

/**
 * FR-5.2 with FR-2.6/Q2 and FR-13.8/NFR-10 - a notification is shown only while
 * its viewer can still see what it is about. A notice written when they could
 * (before they were detached from an application, removed as a participant, or
 * before the incident was reclassified or deleted) disappears from the list,
 * the popup and the unread count alike.
 *
 * The rules stay in domain/visibility.ts and domain/incident-visibility.ts: this
 * asks them which of the issues and incidents the viewer's notifications name
 * are hidden, then leaves those out in one SQL condition, so the count, the page
 * and the unread figure are always computed over the same rows.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function hiddenSubjects(user: AuthUser) {
  const refs = await prisma.$queryRaw<{ issue_id: string | null; incident_id: string | null }[]>(
    Prisma.sql`SELECT DISTINCT data->>'issueId' AS issue_id, data->>'incidentId' AS incident_id
               FROM notifications
               WHERE notifiable_id = ${user.id}::uuid`,
  );
  const issueIds = [...new Set(refs.map((r) => r.issue_id).filter((v): v is string => !!v))];
  const incidentIds = [...new Set(refs.map((r) => r.incident_id).filter((v): v is string => !!v))];

  const seenIssues = await visibleIssueIds(user, issueIds.filter((id) => UUID.test(id)));

  let seenIncidents = new Set<string>();
  const incidentUuids = incidentIds.filter((id) => UUID.test(id));
  if (incidentUuids.length) {
    const filter = await incidentVisibilityFilter(user);
    const rows = await prisma.incident.findMany({
      where: { AND: [{ id: { in: incidentUuids } }, filter] },
      select: { id: true },
    });
    seenIncidents = new Set(rows.map((r) => r.id));
  }

  return {
    issues: issueIds.filter((id) => !seenIssues.has(id)),
    incidents: incidentIds.filter((id) => !seenIncidents.has(id)),
  };
}

/**
 * An account or backup notice (domain/notifications.ts, notifyAccount, notifyBackupFailure) is about a user
 * account, which only someone who may manage users can see: an administrator who
 * has since been made a developer no longer sees the ones they were sent.
 */
function accountNoticesHidden(user: AuthUser) {
  if (can(user.role, 'user.manage')) return Prisma.empty;
  return Prisma.sql`AND NOT (type = ANY(${[...ACCOUNT_NOTIFICATION_TYPES, ...BACKUP_NOTIFICATION_TYPES]}::text[]))`;
}

/** The viewer's notifications, less those about something they can no longer see. */
export async function visibleNotificationScope(user: AuthUser) {
  const hidden = await hiddenSubjects(user);
  const where = Prisma.sql`notifiable_id = ${user.id}::uuid
    AND NOT (COALESCE(data->>'issueId', '') = ANY(${hidden.issues}::text[]))
    AND NOT (COALESCE(data->>'incidentId', '') = ANY(${hidden.incidents}::text[]))
    ${accountNoticesHidden(user)}`;
  const unreadOnly = (unread: boolean | undefined) =>
    unread ? Prisma.sql`AND read_at IS NULL` : Prisma.empty;

  return {
    async count(opts: { unread?: boolean } = {}): Promise<number> {
      const [row] = await prisma.$queryRaw<{ n: number }[]>(
        Prisma.sql`SELECT COUNT(*)::int AS n FROM notifications WHERE ${where} ${unreadOnly(opts.unread)}`,
      );
      return row?.n ?? 0;
    },
    async list(opts: { unread?: boolean; skip: number; take: number }): Promise<Notification[]> {
      return prisma.$queryRaw<Notification[]>(
        Prisma.sql`SELECT id, type, notifiable_id AS "notifiableId", data,
                          read_at AS "readAt", created_at AS "createdAt"
                   FROM notifications
                   WHERE ${where} ${unreadOnly(opts.unread)}
                   ORDER BY created_at DESC, id DESC
                   LIMIT ${opts.take} OFFSET ${opts.skip}`,
      );
    },
  };
}
