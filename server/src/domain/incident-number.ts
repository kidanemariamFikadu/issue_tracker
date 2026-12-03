import type { Tx } from '../prisma.js';

/**
 * FR-13.4 - incidents have an atomic counter of their own, formatted INC-00001.
 * Numbers are never reused, including after deletion.
 */
export function formatIncidentNumber(n: number): string {
  return `INC-${String(n).padStart(5, '0')}`;
}

/** Must be called inside the same transaction that inserts the incident. */
export async function nextIncidentNumber(tx: Tx): Promise<string> {
  const rows = await tx.$queryRaw<{ next_number: number }[]>`
    INSERT INTO incident_counters (id, next_number)
    VALUES (1, 2)
    ON CONFLICT (id) DO UPDATE
      SET next_number = incident_counters.next_number + 1
    RETURNING incident_counters.next_number - 1 AS next_number
  `;
  const value = rows[0]?.next_number;
  if (value == null) throw new Error('Could not allocate an incident number.');
  return formatIncidentNumber(Number(value));
}
