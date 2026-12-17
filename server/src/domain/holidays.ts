import fs from 'node:fs';
import path from 'node:path';

/**
 * FR-7.3 / Q12 / Q24 - the working calendar behind every response target: the
 * G3 triage SLA, first response (FR-7.4a) and incident acknowledgement
 * (FR-13.18). Sundays and Ethiopian public holidays are not working days;
 * Saturday is one (v1.8, GAP-20).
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
  for (let year = from.getUTCFullYear(); year <= to.getUTCFullYear(); year += 1) {
    for (const holiday of holidaysForYear(year)) dates.add(holiday.date);
  }
  const start = from.toISOString().slice(0, 10);
  const end = to.toISOString().slice(0, 10);
  return [...dates].filter((date) => date >= start && date <= end).sort();
}

const DAY_MS = 86_400_000;

/**
 * FR-7.3 (Q24) - the one weekday that is never a working day, as an ISO day
 * number (Monday 1 .. Sunday 7). The triage report's SQL takes it from here.
 */
export const NON_WORKING_ISO_WEEKDAY = 7;

const isoWeekday = (date: Date) => date.getUTCDay() || 7;

const dateKey = (date: Date) => date.toISOString().slice(0, 10);

/** The UTC midnight starting the day an instant falls on. */
const startOfDay = (ms: number) => Math.floor(ms / DAY_MS) * DAY_MS;

/**
 * Walks the working days from `first` to `last` (UTC midnights, both included):
 * every day that is neither a Sunday nor a public holiday.
 */
function* workingDays(first: number, last: number): Generator<Date> {
  const holidays = new Set(holidayDatesBetween(new Date(first), new Date(last)));
  for (let day = first; day <= last; day += DAY_MS) {
    const date = new Date(day);
    if (isoWeekday(date) === NON_WORKING_ISO_WEEKDAY) continue;
    if (holidays.has(dateKey(date))) continue;
    yield date;
  }
}

/**
 * FR-7.3 - working days elapsed since `from`, counted the way the triage
 * report's SQL counts them: the calendar days from `from`'s day to `to`'s day
 * inclusive, keeping Monday to Saturday that are not public holidays, minus one.
 * So an issue is 0 on the day it is filed and becomes overdue (>= 1) on the
 * next working day. Days are UTC, as in the database.
 */
export function workingDaysBetween(from: Date, to: Date): number {
  const start = startOfDay(from.getTime());
  const end = startOfDay(to.getTime());
  if (end < start) return 0;

  return Math.max(0, [...workingDays(start, end)].length - 1);
}

/**
 * FR-7.4a / FR-13.18 - whether `at` falls after a target of `days` working days:
 * the target runs to the end of the `days`th working day after the day of
 * `from`. So `at` is late once that many working days lie wholly between the two
 * days. Counted from the day after filing, so a filing on a day off gets no
 * extra day, and a day off right after the deadline day is already late.
 * Days are UTC, as in `workingDaysBetween`.
 */
export function pastWorkingDayDeadline(from: Date, at: Date, days: number): boolean {
  const first = startOfDay(from.getTime()) + DAY_MS;
  const last = startOfDay(at.getTime()) - DAY_MS;
  if (last < first) return false;
  return [...workingDays(first, last)].length >= days;
}

/** FR-7.4a (Q24) - East Africa Time: UTC+3 all year, with no daylight saving. */
const EAT_OFFSET_MS = 3 * 3_600_000;

const clock = (hours: number, minutes: number) => (hours * 60 + minutes) * 60_000;

type Span = readonly [opens: number, closes: number];

/** FR-7.4a (Q24) - Monday to Friday 08:30-17:30, not counting 12:30-13:30. */
const WEEKDAY_HOURS: readonly Span[] = [
  [clock(8, 30), clock(12, 30)],
  [clock(13, 30), clock(17, 30)],
];
/** Saturday 08:30-12:30. */
const SATURDAY_HOURS: readonly Span[] = [[clock(8, 30), clock(12, 30)]];

/**
 * FR-7.4a - the working time between two instants, in milliseconds: only the
 * part inside working hours, East Africa Time, on days that are neither Sundays
 * nor public holidays. Zero when `to` is not after `from`. The days and holiday
 * dates here are East African calendar days.
 */
export function workingTimeBetween(from: Date, to: Date): number {
  // Shifted so that the UTC fields of a value read as East African wall time.
  const start = from.getTime() + EAT_OFFSET_MS;
  const end = to.getTime() + EAT_OFFSET_MS;
  if (end <= start) return 0;

  let total = 0;
  for (const day of workingDays(startOfDay(start), startOfDay(end))) {
    const hours = isoWeekday(day) === 6 ? SATURDAY_HOURS : WEEKDAY_HOURS;
    for (const [opens, closes] of hours) {
      const overlap = Math.min(end, day.getTime() + closes) - Math.max(start, day.getTime() + opens);
      if (overlap > 0) total += overlap;
    }
  }
  return total;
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
        `No movable public holidays configured for ${year}. Add them to server/config/holidays.json; until then the response targets count those days as working days.`,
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
