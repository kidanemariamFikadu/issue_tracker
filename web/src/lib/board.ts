import type { IssueStatus } from './types';

/**
 * The board view of the issue list. Pure helpers only; the server's lifecycle
 * (domain/lifecycle.ts) stays the authority on what a move may be. These just
 * read the `availableTransitions` the list API hands back with each issue.
 */
export const BOARD_COLUMNS: IssueStatus[] = ['open', 'in_progress', 'resolved', 'closed'];

export type IssueView = 'table' | 'board';

export function viewOf(value: string | null | undefined): IssueView {
  // The board is the default; ?view=table keeps the table.
  return value === 'table' ? 'table' : 'board';
}

/** Columns to show: all four, or only those the status filter selects. */
export function visibleColumns(statusFilter: string): IssueStatus[] {
  if (statusFilter === 'done') return ['resolved', 'closed'];
  return BOARD_COLUMNS.includes(statusFilter as IssueStatus)
    ? [statusFilter as IssueStatus]
    : BOARD_COLUMNS;
}

/** May a card in `from` be dropped on `to`, going by the transitions the server listed? */
export function canDrop(from: IssueStatus, to: IssueStatus, available: IssueStatus[]): boolean {
  return from !== to && available.includes(to);
}

/** FR-2.5 - closing from Open or In Progress needs a reason; closing a Resolved issue does not. */
export function needsCloseReason(from: IssueStatus, to: IssueStatus): boolean {
  return to === 'closed' && from !== 'resolved';
}

/** FR-4.6 - cards fetched per request; a column pages through, it never asks for more than the server allows. */
export const BOARD_PAGE_SIZE = 20;

/** The next page number to fetch for a column, or undefined when it is all loaded. */
export function boardNextPage(meta: { page: number; lastPage: number }): number | undefined {
  return meta.page < meta.lastPage ? meta.page + 1 : undefined;
}

/**
 * Cards from every loaded page, in order. A card that moved between pages while
 * the column was open (the list is sorted by last update) is shown once.
 */
export function mergeBoardPages<T extends { id: string }>(pages: { data: T[] }[]): T[] {
  const seen = new Set<string>();
  const merged: T[] = [];
  for (const page of pages) {
    for (const row of page.data) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      merged.push(row);
    }
  }
  return merged;
}
