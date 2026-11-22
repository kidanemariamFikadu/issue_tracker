import { beforeEach, describe, expect, it } from 'vitest';
import {
  fixedHolidays,
  holidayDatesBetween,
  holidayWarnings,
  holidaysForYear,
  loadMovableHolidays,
  resetHolidayCache,
  workingDaysBetween,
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

  it('does not count the weekend', () => {
    expect(workingDaysBetween(at('2026-11-20'), at('2026-11-21'))).toBe(0);
    expect(workingDaysBetween(at('2026-11-20'), at('2026-11-23'))).toBe(1);
    expect(workingDaysBetween(at('2026-11-21'), at('2026-11-23'))).toBe(0);
  });

  it('does not count a public holiday', () => {
    expect(workingDaysBetween(at('2027-01-06'), at('2027-01-07'))).toBe(0);
    expect(workingDaysBetween(at('2027-01-06'), at('2027-01-08'))).toBe(1);
  });

  it('never goes negative', () => {
    expect(workingDaysBetween(at('2026-11-17'), at('2026-11-16'))).toBe(0);
  });
});
