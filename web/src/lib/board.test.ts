import { describe, expect, it } from 'vitest';
import {
  BOARD_COLUMNS,
  boardNextPage,
  canDrop,
  mergeBoardPages,
  needsCloseReason,
  viewOf,
  visibleColumns,
} from './board';

describe('viewOf', () => {
  it('defaults to the board', () => {
    expect(viewOf(null)).toBe('board');
    expect(viewOf('')).toBe('board');
    expect(viewOf('nonsense')).toBe('board');
  });
  it('reads table', () => expect(viewOf('table')).toBe('table'));
});

describe('visibleColumns', () => {
  it('shows all four without a status filter', () => expect(visibleColumns('')).toEqual(BOARD_COLUMNS));
  it('shows only the filtered status', () => expect(visibleColumns('open')).toEqual(['open']));
  it('shows resolved and closed for done', () => expect(visibleColumns('done')).toEqual(['resolved', 'closed']));
  it('ignores an unknown status', () => expect(visibleColumns('bogus')).toEqual(BOARD_COLUMNS));
});

describe('canDrop', () => {
  it('allows a listed transition', () =>
    expect(canDrop('open', 'in_progress', ['in_progress', 'closed'])).toBe(true));
  it('refuses one the server did not list', () =>
    expect(canDrop('open', 'resolved', ['in_progress'])).toBe(false));
  it('refuses the same column', () => expect(canDrop('open', 'open', ['open'])).toBe(false));
  it('refuses everything when none are listed', () => expect(canDrop('closed', 'open', [])).toBe(false));
});

describe('needsCloseReason', () => {
  it('asks when closing from open or in progress', () => {
    expect(needsCloseReason('open', 'closed')).toBe(true);
    expect(needsCloseReason('in_progress', 'closed')).toBe(true);
  });
  it('does not ask when closing a resolved issue', () =>
    expect(needsCloseReason('resolved', 'closed')).toBe(false));
  it('does not ask for other moves', () => expect(needsCloseReason('open', 'in_progress')).toBe(false));
});

describe('boardNextPage', () => {
  it('asks for the next page while there is one', () =>
    expect(boardNextPage({ page: 5, lastPage: 8 })).toBe(6));
  it('stops at the last page, so a column can pass 100 cards', () => {
    expect(boardNextPage({ page: 8, lastPage: 8 })).toBeUndefined();
    expect(boardNextPage({ page: 1, lastPage: 1 })).toBeUndefined();
  });
});

describe('mergeBoardPages', () => {
  it('joins pages in order and drops a card seen twice', () => {
    const merged = mergeBoardPages([{ data: [{ id: 'a' }, { id: 'b' }] }, { data: [{ id: 'b' }, { id: 'c' }] }]);
    expect(merged.map((m) => m.id)).toEqual(['a', 'b', 'c']);
  });
});
