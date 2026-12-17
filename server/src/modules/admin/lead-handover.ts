import type { Tx } from '../../prisma.js';
import type { AuthUser } from '../../middleware/auth.js';
import { notifyIncident, queueIncidentEmail } from '../../domain/incident-notifications.js';
import { actionPassesOnHandover } from '../../domain/incident-rules.js';
import { addEvent, logAccess } from '../incidents/service.js';

/**
 * FR-13.7 - every incident past Reported has a lead who is an active admin or
 * developer. When a lead is deactivated, or demoted to a role that cannot lead,
 * the incidents they lead that are still being worked (not closed, not rejected,
 * not deleted) pass to the administrator making the change, who can reassign
 * them. Closed and rejected records keep the old lead's name as history; the
 * rights that went with it end with the role (domain/incident-visibility.ts).
 *
 * Decision of 17 Dec 2026 - the open follow-up actions the outgoing person owns on
 * those incidents pass to the same administrator (domain/incident-rules.ts:
 * actionPassesOnHandover; a rejected incident takes no follow-ups). The timeline
 * names the previous owner as the lead handover already does for staff; it never
 * carries the action text or anything about the people involved.
 *
 * Runs inside the user change's transaction, through the same timeline and
 * access-log writers as PATCH /incidents/:id/lead. Call `announce` after commit.
 */
export async function handOverLeadIncidents(
  tx: Tx,
  fromUserId: string,
  admin: Pick<AuthUser, 'id' | 'name'>,
) {
  const rows = await tx.incident.findMany({
    where: { leadId: fromUserId, deletedAt: null, status: { notIn: ['closed', 'rejected'] } },
    select: { id: true, number: true, status: true },
  });

  const previous = await tx.user.findUnique({ where: { id: fromUserId }, select: { name: true } });
  const moved: { id: string; number: string }[] = [];
  const actionsPassed: { id: string; number: string }[] = [];
  for (const row of rows) {
    const { count } = await tx.incident.updateMany({
      where: { id: row.id, leadId: fromUserId },
      data: { leadId: admin.id },
    });
    if (count === 0) continue;
    await addEvent(
      tx,
      row.id,
      admin.id,
      'lead',
      `${admin.name} is now the lead, because the previous lead can no longer lead.`,
      { shared: true, fromValue: fromUserId, toValue: admin.id },
    );
    await logAccess(row, admin.id, 'lead_changed', tx);
    moved.push(row);

    const owned = await tx.incidentAction.findMany({
      where: { incidentId: row.id, ownerId: fromUserId, state: 'open' },
      select: { id: true, state: true },
    });
    const passing = owned.filter((a) => actionPassesOnHandover(a, row.status));
    if (passing.length) {
      await tx.incidentAction.updateMany({
        where: { id: { in: passing.map((a) => a.id) } },
        // The overdue notice goes out once per owner and due date.
        data: { ownerId: admin.id, overdueNotifiedAt: null },
      });
      await addEvent(
        tx,
        row.id,
        admin.id,
        'action',
        `${passing.length} open follow-up action${passing.length === 1 ? '' : 's'} passed from ${previous?.name ?? 'the previous owner'} to ${admin.name}, because the previous owner can no longer lead.`,
        { fromValue: fromUserId, toValue: admin.id },
      );
      actionsPassed.push(row);
    }
  }

  return {
    incidents: moved,
    actionsPassed,
    /** FR-13.14 / FR-13.19 - tell people as a lead change would, once committed. */
    async announce() {
      for (const incident of moved) {
        await notifyIncident('incident.lead', {
          incidentId: incident.id,
          actorId: admin.id,
          actorName: admin.name,
          targetUserId: admin.id,
        });
        await queueIncidentEmail(incident.id, 'lead');
      }
      for (const incident of actionsPassed) {
        await notifyIncident('incident.action_assigned', {
          incidentId: incident.id,
          actorId: admin.id,
          actorName: admin.name,
          targetUserId: admin.id,
        });
      }
    },
  };
}
