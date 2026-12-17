/**
 * FR-6.1 / FR-6.7 - the issue list address behind a dashboard figure. The
 * filters are the list's own URL parameters (FR-4.4).
 */
export function issueListLink(filter: {
  applicationId?: number | undefined;
  /** The start of the dashboard's window; the list filters by its UTC day. */
  createdSince?: string | undefined;
  /** `done` is resolved or closed. */
  status?: string | undefined;
  queue?: 'assigned' | 'reported' | undefined;
}): string {
  const search = new URLSearchParams();
  if (filter.queue) search.set(filter.queue === 'assigned' ? 'assignedToMe' : 'mine', 'true');
  if (filter.applicationId) search.set('applicationId', String(filter.applicationId));
  if (filter.createdSince) search.set('createdFrom', filter.createdSince.slice(0, 10));
  if (filter.status) search.set('status', filter.status);
  const qs = search.toString();
  return qs ? `/issues?${qs}` : '/issues';
}
