import type { Tx } from '../prisma.js';

/**
 * FR-1.3 - the next number comes from an atomic counter, formatted IR-00001.
 * Numbers are never reused, including after deletion.
 *
 * Closes GAP-1: the old implementation read the latest row id, which collided
 * under concurrency and failed on an empty table. `UPDATE ... RETURNING` on the
 * single counter row takes a row lock, so two concurrent creates serialise and
 * each gets its own number; an absent row is inserted on the spot.
 */
export const ISSUE_NUMBER_PREFIX = 'IR-';
const PAD = 5;

export function formatIssueNumber(n: number): string {
  return `${ISSUE_NUMBER_PREFIX}${String(n).padStart(PAD, '0')}`;
}

export function parseIssueNumber(value: string): number | null {
  const match = /^(?:IR-)?(\d+)$/i.exec(value.trim());
  if (!match?.[1]) return null;
  const n = Number.parseInt(match[1], 10);
  return Number.isSafeInteger(n) ? n : null;
}

/** Must be called inside the same transaction that inserts the issue. */
export async function nextIssueNumber(tx: Tx): Promise<string> {
  const rows = await tx.$queryRaw<{ next_number: number }[]>`
    INSERT INTO issue_counters (id, next_number)
    VALUES (1, 2)
    ON CONFLICT (id) DO UPDATE
      SET next_number = issue_counters.next_number + 1
    RETURNING issue_counters.next_number - 1 AS next_number
  `;

  const value = rows[0]?.next_number;
  if (value == null) throw new Error('Could not allocate an issue number.');
  return formatIssueNumber(Number(value));
}
