import type { Tx } from '../../prisma.js';
import type { AuthUser } from '../../middleware/auth.js';
import { notifyIncident, queueIncidentEmail } from '../../domain/incident-notifications.js';
import { addEvent, logAccess } from '../incidents/service.js';

/**
 * FR-13.7 - every incident past Reported has a lead who is an active admin or
 * developer. When a lead is deactivated, or demoted to a role that cannot lead,
 * the incidents they lead that are still being worked (not closed, not rejected,
 * not deleted) pass to the administrator making the change, who can reassign
 * them. Closed and rejected records keep the old lead's name as history; the
 * rights that went with it end with the role (domain/incident-visibility.ts).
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
    select: { id: true, number: true },
  });

  const moved: { id: string; number: string }[] = [];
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
  }

  return {
    incidents: moved,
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
    },
  };
}
