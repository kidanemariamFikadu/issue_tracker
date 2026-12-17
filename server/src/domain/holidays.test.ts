import { beforeEach, describe, expect, it } from 'vitest';
import {
  fixedHolidays,
  holidayDatesBetween,
  holidayWarnings,
  holidaysForYear,
  loadMovableHolidays,
  pastWorkingDayDeadline,
  resetHolidayCache,
  workingDaysBetween,
  workingTimeBetween,
} from './holidays.js';

/** FR-7.3 / Q12 - Ethiopian public holidays are not working days. */

beforeEach(() => resetHolidayCache());

const names = (year: number) => fixedHolidays(year).map((h) => h.name);
const dateOf = (year: number, name: string) =>
  fixedHolidays(year).find((h) => h.name.startsWith(name))?.date;

describe('fixed public holidays', () => {
  it('lists the eight the PRD names', () => {
    expect(names(2026)).toHaveLength(8);
    for (const expected of [
      'Genna',
      'Timket',
      'Adwa',
      'Labour Day',
      "Patriots'",
      'Derg Downfall',
      'Enkutatash',
      'Meskel',
    ]) {
      expect(names(2026).some((n) => n.includes(expected))).toBe(true);
    }
  });

  it('puts the unmoving ones on their fixed dates', () => {
    expect(dateOf(2026, 'Genna')).toBe('2026-01-07');
    expect(dateOf(2026, 'Adwa')).toBe('2026-03-02');
    expect(dateOf(2026, 'Labour Day')).toBe('2026-05-01');
    expect(dateOf(2026, "Patriots'")).toBe('2026-05-05');
    expect(dateOf(2026, 'Derg Downfall')).toBe('2026-05-28');
  });

  it('shifts Timket by a day in a Gregorian leap year', () => {
    expect(dateOf(2026, 'Timket')).toBe('2026-01-19');
    expect(dateOf(2028, 'Timket')).toBe('2028-01-20');
  });

  it('shifts Enkutatash and Meskel in the year before a leap year', () => {
    // 2027 precedes the leap year 2028.
    expect(dateOf(2027, 'Enkutatash')).toBe('2027-09-12');
    expect(dateOf(2027, 'Meskel')).toBe('2027-09-28');
    expect(dateOf(2026, 'Enkutatash')).toBe('2026-09-11');
    expect(dateOf(2026, 'Meskel')).toBe('2026-09-27');
  });
});

describe('the movable holiday configuration', () => {
  it('ships dates for this year and next', () => {
    const file = loadMovableHolidays();
    expect(Object.keys(file.years)).toEqual(expect.arrayContaining(['2026', '2027']));
    expect(file.years['2026']!.holidays.length).toBeGreaterThan(0);
  });

  it('merges movable dates into the year', () => {
    const all = holidaysForYear(2026).map((h) => h.date);
    expect(all).toContain('2026-01-07'); // fixed
    expect(all).toContain('2026-04-12'); // movable: Fasika
  });

  it('returns the year in date order', () => {
    const dates = holidaysForYear(2026).map((h) => h.date);
    expect([...dates].sort()).toEqual(dates);
  });

  it('warns while a year is still unverified', () => {
    // The shipped file is deliberately marked unverified; the Eid dates depend
    // on moon sighting and must be confirmed before the year starts.
    const warnings = holidayWarnings(new Date('2026-11-15T00:00:00Z'));
    expect(warnings.join(' ')).toMatch(/unverified/i);
  });

  it('warns when the coming year is missing entirely', () => {
    const warnings = holidayWarnings(new Date('2035-01-01T00:00:00Z'));
    expect(warnings).toHaveLength(2);
    expect(warnings.join(' ')).toMatch(/No movable public holidays configured for 2035/);
  });
});

describe('holidayDatesBetween', () => {
  it('returns only the dates inside the range', () => {
    const dates = holidayDatesBetween(
      new Date('2026-04-01T00:00:00Z'),
      new Date('2026-05-10T00:00:00Z'),
    );
    expect(dates).toContain('2026-04-12'); // Fasika
    expect(dates).toContain('2026-05-01'); // Labour Day
    expect(dates).toContain('2026-05-05'); // Patriots' Victory Day
    expect(dates).not.toContain('2026-01-07'); // Genna, before the range
    expect(dates).not.toContain('2026-05-28'); // Derg Downfall, after it
  });

  it('spans a year boundary', () => {
    const dates = holidayDatesBetween(
      new Date('2026-12-20T00:00:00Z'),
      new Date('2027-01-31T00:00:00Z'),
    );
    expect(dates).toContain('2027-01-07');
    expect(dates).not.toContain('2026-01-07');
  });

  it('is sorted and free of duplicates', () => {
    const dates = holidayDatesBetween(
      new Date('2026-01-01T00:00:00Z'),
      new Date('2027-12-31T00:00:00Z'),
    );
    expect([...new Set(dates)]).toEqual(dates);
    expect([...dates].sort()).toEqual(dates);
  });
});

/**
 * Dashboard triage panel - the same count the triage report's SQL makes:
 * working days from the creation day to today, minus one. 2026-11-16 is a
 * Monday; Genna 2027 (7 January) falls on a Thursday.
 */
describe('workingDaysBetween', () => {
  const at = (date: string) => new Date(`${date}T09:00:00Z`);

  it('is zero on the day an issue is filed', () => {
    expect(workingDaysBetween(at('2026-11-16'), at('2026-11-16'))).toBe(0);
  });

  it('counts one for the next weekday', () => {
    expect(workingDaysBetween(at('2026-11-16'), at('2026-11-17'))).toBe(1);
  });

  it('counts Saturday as a working day (Q24)', () => {
    expect(workingDaysBetween(at('2026-11-20'), at('2026-11-21'))).toBe(1);
    expect(workingDaysBetween(at('2026-11-20'), at('2026-11-23'))).toBe(2);
    expect(workingDaysBetween(at('2026-11-21'), at('2026-11-23'))).toBe(1);
  });

  it('does not count a Sunday', () => {
    expect(workingDaysBetween(at('2026-11-21'), at('2026-11-22'))).toBe(0);
    expect(workingDaysBetween(at('2026-11-22'), at('2026-11-23'))).toBe(0);
  });

  it('does not count a public holiday', () => {
    expect(workingDaysBetween(at('2027-01-06'), at('2027-01-07'))).toBe(0);
    expect(workingDaysBetween(at('2027-01-06'), at('2027-01-08'))).toBe(1);
  });

  it('never goes negative', () => {
    expect(workingDaysBetween(at('2026-11-17'), at('2026-11-16'))).toBe(0);
  });
});

/**
 * FR-7.4a (Q24) - working hours in East Africa Time. 2026-11-16 is a Monday,
 * 11-21 a Saturday, 11-22 a Sunday. Genna 2027 (7 January) is a Thursday.
 */
describe('workingTimeBetween', () => {
  const eat = (local: string) => new Date(`${local}:00+03:00`);
  const hours = (from: string, to: string) => workingTimeBetween(eat(from), eat(to)) / 3_600_000;

  it('counts time inside working hours', () => {
    expect(hours('2026-11-16T09:00', '2026-11-16T11:30')).toBe(2.5);
  });

  it('reads the hours in East Africa Time, three ahead of UTC', () => {
    // 05:30 to 06:30 UTC is 08:30 to 09:30 in Addis Ababa.
    const ms = workingTimeBetween(new Date('2026-11-16T05:30:00Z'), new Date('2026-11-16T06:30:00Z'));
    expect(ms).toBe(3_600_000);
  });

  it('counts nothing before opening or after closing', () => {
    expect(hours('2026-11-16T06:00', '2026-11-16T08:30')).toBe(0);
    expect(hours('2026-11-16T17:30', '2026-11-16T23:00')).toBe(0);
    expect(hours('2026-11-16T08:00', '2026-11-16T09:00')).toBe(0.5);
    expect(hours('2026-11-16T17:00', '2026-11-17T08:00')).toBe(0.5);
  });

  it('leaves out lunch', () => {
    expect(hours('2026-11-16T12:30', '2026-11-16T13:30')).toBe(0);
    expect(hours('2026-11-16T12:00', '2026-11-16T14:00')).toBe(1);
    expect(hours('2026-11-16T08:30', '2026-11-16T17:30')).toBe(8);
  });

  it('counts Saturday morning only', () => {
    expect(hours('2026-11-21T08:30', '2026-11-21T23:00')).toBe(4);
    expect(hours('2026-11-21T12:30', '2026-11-21T17:30')).toBe(0);
    expect(hours('2026-11-21T11:30', '2026-11-21T14:00')).toBe(1);
  });

  it('counts nothing on a Sunday', () => {
    expect(hours('2026-11-22T00:00', '2026-11-22T23:59')).toBe(0);
    expect(hours('2026-11-21T11:30', '2026-11-23T09:30')).toBe(2);
  });

  it('counts nothing on a public holiday', () => {
    expect(hours('2027-01-07T08:30', '2027-01-07T17:30')).toBe(0);
    expect(hours('2027-01-06T16:30', '2027-01-08T09:30')).toBe(2);
  });

  it('adds up across days', () => {
    // Friday from 15:30 (2h), Saturday 4h, Sunday 0, Monday 8h, Tuesday until 10:30 (2h).
    expect(hours('2026-11-20T15:30', '2026-11-24T10:30')).toBe(16);
  });

  it('carries on into a new year', () => {
    // Thursday 31 December from 16:30, then Friday 1 January until 09:30.
    expect(hours('2026-12-31T16:30', '2027-01-01T09:30')).toBe(2);
  });

  it('is zero when the end is not after the start', () => {
    expect(hours('2026-11-16T11:00', '2026-11-16T11:00')).toBe(0);
    expect(hours('2026-11-17T11:00', '2026-11-16T11:00')).toBe(0);
  });
});

/**
 * FR-7.4a / FR-13.18 - a target of N working days runs to the end of the Nth
 * working day after the day of filing. 2026-11-20 is a Friday, 11-22 a Sunday.
 */
describe('pastWorkingDayDeadline', () => {
  const at = (date: string, time = '09:00') => new Date(`${date}T${time}:00Z`);
  const late = (filed: string, answered: string, days: number) =>
    pastWorkingDayDeadline(at(filed), at(answered), days);

  it('lasts to the end of the next working day', () => {
    expect(pastWorkingDayDeadline(at('2026-11-16'), at('2026-11-17', '23:59'), 1)).toBe(false);
    expect(pastWorkingDayDeadline(at('2026-11-16'), at('2026-11-18', '00:00'), 1)).toBe(true);
  });

  it('gives no extra day to a filing on a Sunday', () => {
    expect(late('2026-11-22', '2026-11-23', 1)).toBe(false);
    expect(late('2026-11-22', '2026-11-24', 1)).toBe(true);
    expect(late('2026-11-22', '2026-11-25', 3)).toBe(false);
    expect(late('2026-11-22', '2026-11-26', 3)).toBe(true);
  });

  it('gives no extra day to a filing on a public holiday', () => {
    // Genna, Thursday 7 January 2027: Friday is the first working day after.
    expect(late('2027-01-07', '2027-01-08', 1)).toBe(false);
    expect(late('2027-01-07', '2027-01-09', 1)).toBe(true);
  });

  it('is late on a non-working day right after the deadline day', () => {
    // Filed Friday, one working day: Saturday. Sunday is after its end.
    expect(late('2026-11-20', '2026-11-22', 1)).toBe(true);
    // Filed Tuesday 5 January: Wednesday is the deadline, Genna comes after it.
    expect(late('2027-01-05', '2027-01-07', 1)).toBe(true);
  });

  it('is not late on a non-working day before the deadline day ends', () => {
    expect(late('2026-11-21', '2026-11-22', 1)).toBe(false);
    expect(late('2027-01-06', '2027-01-07', 1)).toBe(false);
  });

  it('is never late on the day of filing, or before it', () => {
    expect(late('2026-11-22', '2026-11-22', 1)).toBe(false);
    expect(late('2026-11-17', '2026-11-16', 1)).toBe(false);
  });
});
