import { prisma } from '../../prisma.js';
import { setLanguageOverlay, type LanguageEntry } from '../../domain/languages.js';

/**
 * Loads the admin's language edits (module_languages) into the in-memory
 * overlay that `domain/languages.ts` reads. The domain stays synchronous and
 * database-free; this is the only place that crosses into Prisma.
 */

const TTL_MS = 10_000;
let loadedAt = 0;
let inflight: Promise<void> | null = null;

export function rowToEntry(row: {
  name: string;
  nativeName: string;
  reviewed: boolean;
  strings: unknown;
  ethiopicMonths: unknown;
  ethiopicMonthsReviewed: boolean;
  calendar: string | null;
  gregorianMonths: unknown;
  gregorianMonthsReviewed: boolean;
  rtl: boolean;
  note: string | null;
}): LanguageEntry {
  const months = Array.isArray(row.ethiopicMonths) ? (row.ethiopicMonths as string[]) : undefined;
  const gregorian = Array.isArray(row.gregorianMonths) ? (row.gregorianMonths as string[]) : undefined;
  return {
    name: row.name,
    nativeName: row.nativeName,
    reviewed: row.reviewed,
    strings: (row.strings ?? {}) as Record<string, string>,
    ...(months ? { ethiopicMonths: months } : {}),
    ethiopicMonthsReviewed: row.ethiopicMonthsReviewed,
    ...(row.calendar === 'gregorian' || row.calendar === 'ethiopic' ? { calendar: row.calendar } : {}),
    ...(gregorian ? { gregorianMonths: gregorian } : {}),
    gregorianMonthsReviewed: row.gregorianMonthsReviewed,
    rtl: row.rtl,
    ...(row.note ? { note: row.note } : {}),
  };
}

export async function refreshLanguageOverlay(): Promise<void> {
  const rows = await prisma.moduleLanguage.findMany();
  const entries: Record<string, LanguageEntry> = {};
  for (const row of rows) entries[row.code] = rowToEntry(row);
  setLanguageOverlay(entries);
  loadedAt = Date.now();
}

/**
 * Cheap to call on every module request: reloads at most every ten seconds, so
 * an edit made on another server instance still arrives promptly. A failure
 * keeps whatever overlay is already loaded rather than breaking the module.
 */
export async function ensureFreshLanguages(): Promise<void> {
  if (Date.now() - loadedAt < TTL_MS) return;
  inflight ??= refreshLanguageOverlay()
    .catch(() => {
      loadedAt = Date.now();
    })
    .finally(() => {
      inflight = null;
    });
  await inflight;
}
