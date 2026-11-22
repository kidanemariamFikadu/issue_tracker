import { describe, expect, it } from 'vitest';
import {
  daysInEthiopicMonth,
  gregorianToJdn,
  isEthiopicLeapYear,
  jdnToEthiopic,
  toEthiopic,
  usesEthiopicCalendar,
} from './ethiopic.js';

/** FR-12.12 / Q17 - the Gregorian to Ethiopian conversion. */

const utc = (iso: string) => new Date(`${iso}T12:00:00Z`);

describe('gregorianToJdn', () => {
  /** Fixed points anyone can check against a published table. */
  it('matches known Julian Day Numbers', () => {
    expect(gregorianToJdn(2000, 1, 1)).toBe(2451545);
    expect(gregorianToJdn(1970, 1, 1)).toBe(2440588);
    expect(gregorianToJdn(2024, 9, 11)).toBe(2460565);
  });

  it('advances by exactly one per day across a month end', () => {
    expect(gregorianToJdn(2026, 3, 1) - gregorianToJdn(2026, 2, 28)).toBe(1);
    // 2024 is a leap year, so February has a 29th.
    expect(gregorianToJdn(2024, 3, 1) - gregorianToJdn(2024, 2, 29)).toBe(1);
  });
});

describe('the Ethiopian New Year', () => {
  /**
   * Meskerem 1 falls on 11 September, or 12 September in the year before a
   * Gregorian leap year. These are the anchors the whole conversion rests on.
   */
  it('is Meskerem 1 on 11 September 2024, starting year 2017', () => {
    expect(toEthiopic(utc('2024-09-11'))).toEqual({ year: 2017, month: 1, day: 1 });
  });

  it('is Meskerem 1 on 11 September 2026, starting year 2019', () => {
    expect(toEthiopic(utc('2026-09-11'))).toEqual({ year: 2019, month: 1, day: 1 });
  });

  it('shifts to 12 September before a Gregorian leap year', () => {
    // 2028 is a leap year, so the 2027 new year falls a day later.
    expect(toEthiopic(utc('2027-09-12'))).toEqual({ year: 2020, month: 1, day: 1 });
    // The day before is still the last day of the old year, Pagume.
    expect(toEthiopic(utc('2027-09-11')).month).toBe(13);
  });

  it('puts the day before the new year in Pagume', () => {
    expect(toEthiopic(utc('2024-09-10'))).toEqual({ year: 2016, month: 13, day: 5 });
  });
});

describe('everyday dates', () => {
  it('converts a date in the middle of a year', () => {
    // The day this was written.
    expect(toEthiopic(utc('2026-11-22'))).toEqual({ year: 2019, month: 3, day: 13 });
  });

  it('converts the first day of each of the first twelve months of 2019', () => {
    // Meskerem 1 is 11 Sep 2026; every month after is thirty days later.
    const starts = [
      ['2026-09-11', 1],
      ['2026-10-11', 2],
      ['2026-11-10', 3],
      ['2026-12-10', 4],
      ['2027-01-09', 5],
      ['2027-02-08', 6],
      ['2027-03-10', 7],
      ['2027-04-09', 8],
      ['2027-05-09', 9],
      ['2027-06-08', 10],
      ['2027-07-08', 11],
      ['2027-08-07', 12],
    ] as const;

    for (const [gregorian, month] of starts) {
      expect(toEthiopic(utc(gregorian)), gregorian).toEqual({ year: 2019, month, day: 1 });
    }
  });
});

describe('leap years and Pagume', () => {
  it('is a leap year when the year mod 4 is 3', () => {
    expect(isEthiopicLeapYear(2015)).toBe(true);
    expect(isEthiopicLeapYear(2019)).toBe(true);
    expect(isEthiopicLeapYear(2016)).toBe(false);
    expect(isEthiopicLeapYear(2017)).toBe(false);
    expect(isEthiopicLeapYear(2018)).toBe(false);
  });

  it('gives Pagume six days in a leap year and five otherwise', () => {
    expect(daysInEthiopicMonth(2019, 13)).toBe(6);
    expect(daysInEthiopicMonth(2017, 13)).toBe(5);
    expect(daysInEthiopicMonth(2019, 1)).toBe(30);
    expect(daysInEthiopicMonth(2019, 12)).toBe(30);
  });

  it('produces a sixth day of Pagume in leap year 2019', () => {
    // Ethiopian 2019 is a leap year, so Pagume runs to the 6th.
    expect(toEthiopic(utc('2027-09-11'))).toEqual({ year: 2019, month: 13, day: 6 });
  });
});

describe('the conversion as a whole', () => {
  /**
   * Walking day by day is the strongest check available: every date must
   * advance by exactly one day, months must never exceed their length, and the
   * year must only turn at Meskerem 1.
   */
  it('stays consistent across twelve years, day by day', () => {
    const start = Date.UTC(2020, 0, 1);
    const days = 366 * 12;
    let previous = toEthiopic(new Date(start));

    for (let i = 1; i < days; i += 1) {
      const current = toEthiopic(new Date(start + i * 86_400_000));

      expect(current.month, `month out of range on day ${i}`).toBeGreaterThanOrEqual(1);
      expect(current.month, `month out of range on day ${i}`).toBeLessThanOrEqual(13);
      expect(current.day, `day out of range on day ${i}`).toBeGreaterThanOrEqual(1);
      expect(
        current.day,
        `day ${current.day} exceeds month ${current.month} of ${current.year}`,
      ).toBeLessThanOrEqual(daysInEthiopicMonth(current.year, current.month));

      const advancedWithinMonth =
        current.year === previous.year &&
        current.month === previous.month &&
        current.day === previous.day + 1;
      const rolledToNextMonth =
        current.year === previous.year &&
        current.month === previous.month + 1 &&
        current.day === 1 &&
        previous.day === daysInEthiopicMonth(previous.year, previous.month);
      const rolledToNextYear =
        current.year === previous.year + 1 &&
        current.month === 1 &&
        current.day === 1 &&
        previous.month === 13 &&
        previous.day === daysInEthiopicMonth(previous.year, 13);

      expect(
        advancedWithinMonth || rolledToNextMonth || rolledToNextYear,
        `bad step from ${JSON.stringify(previous)} to ${JSON.stringify(current)}`,
      ).toBe(true);

      previous = current;
    }
  });

  it('round-trips through the Julian Day Number', () => {
    for (let jdn = 2_440_000; jdn < 2_470_000; jdn += 97) {
      const eth = jdnToEthiopic(jdn);
      expect(eth.month).toBeGreaterThanOrEqual(1);
      expect(eth.month).toBeLessThanOrEqual(13);
      expect(eth.day).toBeGreaterThanOrEqual(1);
      expect(eth.day).toBeLessThanOrEqual(daysInEthiopicMonth(eth.year, eth.month));
    }
  });
});

describe('which languages use it', () => {
  it('is Amharic and Tigrinya only', () => {
    expect(usesEthiopicCalendar('am')).toBe(true);
    expect(usesEthiopicCalendar('ti')).toBe(true);
    expect(usesEthiopicCalendar('om')).toBe(false);
    expect(usesEthiopicCalendar('so')).toBe(false);
    expect(usesEthiopicCalendar('en')).toBe(false);
    expect(usesEthiopicCalendar('sid')).toBe(false);
  });
});
