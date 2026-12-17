/**
 * FR-8.4 - moving a manual up or down. The stored `sequence` values may have
 * gaps or ties (they are typed by hand when a manual is added), so a move works
 * on the order people see - sequence, then title, as the list is served - and
 * renumbers it 0..n-1 with the two neighbours swapped.
 */
export type OrderedManual = { id: number; title: string; sequence: number };

export function displayOrder<T extends OrderedManual>(manuals: T[]): T[] {
  return [...manuals].sort(
    (a, b) => a.sequence - b.sequence || a.title.localeCompare(b.title) || a.id - b.id,
  );
}

/** The ids in their new order, or null when the manual cannot move that way. */
export function moveManual(
  manuals: OrderedManual[],
  id: number,
  direction: 'up' | 'down',
): number[] | null {
  const ids = displayOrder(manuals).map((m) => m.id);
  const from = ids.indexOf(id);
  if (from === -1) return null;
  const to = direction === 'up' ? from - 1 : from + 1;
  if (to < 0 || to >= ids.length) return null;
  [ids[from], ids[to]] = [ids[to]!, ids[from]!];
  return ids;
}
