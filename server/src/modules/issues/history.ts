/**
 * FR-3.3 / C2c - who a history entry belongs to when it has no actor.
 *
 * Three things write a status event with a null actor: the module when an end
 * user files an issue, the module when they reopen it, and the scheduler when
 * it auto-closes a resolved issue. The flow reports read these rows as they
 * are, so nothing about them changes; the three are told apart here by what
 * the row says: the scheduler only ever moves an issue to Closed, the module
 * only ever moves it to Open (filing has no old value, a reopen leaves
 * Resolved or Closed), and only module-filed issues have a reporter to name.
 */
export type HistoryEventRow = {
  actorId: string | null;
  field: string;
  oldValue: string | null;
  newValue: string | null;
};

export function isReporterEvent(event: HistoryEventRow, issueSource: 'staff' | 'embed'): boolean {
  return (
    issueSource === 'embed' &&
    event.actorId === null &&
    event.field === 'status' &&
    event.newValue === 'open' &&
    (event.oldValue === null || event.oldValue === 'resolved' || event.oldValue === 'closed')
  );
}
