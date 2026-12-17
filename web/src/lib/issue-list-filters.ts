/**
 * FR-4.2 / FR-4.4 - pure helpers for the issue list's URL state and the detail
 * page's links into it.
 */

/** FR-4.2 - every issue one external reporter has filed (developers and admins). */
export function reporterIssuesLink(externalReporterId: string): string {
  return `/issues?${new URLSearchParams({ externalReporterId }).toString()}`;
}

/**
 * The Source filter is one select that stands for two URL parameters:
 * `source` (staff or embed) and `sourceApplicationId` (one registered app).
 */
export function sourceSelectValue(source: string, sourceApplicationId: string): string {
  if (sourceApplicationId) return `app:${sourceApplicationId}`;
  return source === 'staff' || source === 'embed' ? source : '';
}

export function sourceSelectChanges(value: string): {
  source: string | null;
  sourceApplicationId: string | null;
} {
  if (value.startsWith('app:')) {
    const id = value.slice(4);
    return /^\d+$/.test(id)
      ? { source: null, sourceApplicationId: id }
      : { source: null, sourceApplicationId: null };
  }
  if (value === 'staff' || value === 'embed') return { source: value, sourceApplicationId: null };
  return { source: null, sourceApplicationId: null };
}

/** FR-2.5 - the reason a closed issue was closed, as the owner reads it. */
export function closeReasonLabel(reason: string | null | undefined): string | null {
  switch (reason) {
    case 'duplicate':
      return 'Duplicate';
    case 'not_a_bug':
      return 'Not a bug';
    case 'other':
      return 'Other';
    case 'resolved_timeout':
      return 'Closed automatically after the reopen period';
    default:
      return null;
  }
}
