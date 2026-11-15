import fs from 'node:fs';
import path from 'node:path';

/**
 * FR-7.3 / Q12 - Saturdays, Sundays and Ethiopian public holidays are not
 * working days for the G3 triage SLA.
 *
 * Fixed-date holidays are built in here. Movable ones (Siklet, Fasika, Eid
 * al-Fitr, Eid al-Adha, Mawlid) cannot be derived from a Gregorian rule — the
 * Islamic dates in particular are set by local moon sighting — so they are read
 * from config/holidays.json, which engineering updates before each year starts.
 * If the coming year is missing or still unverified, `holidayWarnings` says so
 * and the scheduler logs it.
 */

export type Holiday = { date: string; name: string };

/**
 * Three of the fixed holidays shift by a day around Gregorian leap years,
 * because the Ethiopian calendar's leap day falls in September.
 */
const isLeap = (year: number) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

export function fixedHolidays(year: number): Holiday[] {
  // Timket falls a day later in a Gregorian leap year.
  const timket = isLeap(year) ? 20 : 19;
  // Enkutatash and Meskel fall a day later in the year before a leap year.
  const septemberShift = isLeap(year + 1) ? 1 : 0;

  const day = (month: number, date: number) =>
    `${year}-${String(month).padStart(2, '0')}-${String(date).padStart(2, '0')}`;

  return [
    { date: day(1, 7), name: 'Genna (Ethiopian Christmas)' },
    { date: day(1, timket), name: 'Timket (Epiphany)' },
    { date: day(3, 2), name: 'Adwa Victory Day' },
    { date: day(5, 1), name: 'Labour Day' },
    { date: day(5, 5), name: "Patriots' Victory Day" },
    { date: day(5, 28), name: 'Derg Downfall Day' },
    { date: day(9, 11 + septemberShift), name: 'Enkutatash (Ethiopian New Year)' },
    { date: day(9, 27 + septemberShift), name: 'Meskel' },
  ];
}

type MovableFile = {
  note?: string;
  years: Record<string, { verified?: boolean; holidays: Holiday[] }>;
};

let cache: MovableFile | null = null;

function configPath(): string {
  // Resolved from the server workspace root, whether run from source or dist.
  return path.resolve(process.cwd(), 'config', 'holidays.json');
}

export function loadMovableHolidays(): MovableFile {
  if (cache) return cache;
  const file = configPath();
  try {
    cache = JSON.parse(fs.readFileSync(file, 'utf8')) as MovableFile;
  } catch {
    // A missing or unreadable file must not take the reports down; the fixed
    // holidays still apply and `holidayWarnings` reports the problem.
    cache = { years: {} };
  }
  return cache;
}

/** Every public holiday in a year, as YYYY-MM-DD strings. */
export function holidaysForYear(year: number): Holiday[] {
  const movable = loadMovableHolidays().years[String(year)]?.holidays ?? [];
  return [...fixedHolidays(year), ...movable].sort((a, b) => a.date.localeCompare(b.date));
}

/** The dates in a range, for the SQL that computes working days. */
export function holidayDatesBetween(from: Date, to: Date): string[] {
  const dates = new Set<string>();
  for (let year = from.getFullYear(); year <= to.getFullYear(); year += 1) {
    for (const holiday of holidaysForYear(year)) dates.add(holiday.date);
  }
  const start = from.toISOString().slice(0, 10);
  const end = to.toISOString().slice(0, 10);
  return [...dates].filter((date) => date >= start && date <= end).sort();
}

/**
 * FR-7.3 - "if the coming year's dates are missing, the scheduler logs a
 * warning". Unverified years are flagged too: a provisional Eid date that
 * nobody has confirmed is not much better than a missing one.
 */
export function holidayWarnings(now = new Date()): string[] {
  const file = loadMovableHolidays();
  const warnings: string[] = [];

  for (const year of [now.getFullYear(), now.getFullYear() + 1]) {
    const entry = file.years[String(year)];
    if (!entry || entry.holidays.length === 0) {
      warnings.push(
        `No movable public holidays configured for ${year}. Add them to server/config/holidays.json; until then the triage SLA counts those days as working days.`,
      );
    } else if (entry.verified === false) {
      warnings.push(
        `The ${year} movable public holidays in server/config/holidays.json are still marked unverified. Confirm them against the official calendar and set "verified": true.`,
      );
    }
  }

  return warnings;
}

/** Test seam. */
export function resetHolidayCache() {
  cache = null;
}
