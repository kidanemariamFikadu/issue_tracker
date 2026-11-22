/**
 * FR-12.12 / Q17 - Ethiopian calendar dates for Amharic and Tigrinya.
 *
 * The Ethiopian year has twelve months of thirty days and a thirteenth,
 * Pagume, of five days — six in a leap year, which is any Ethiopian year where
 * `year % 4 === 3`. The year turns on Meskerem 1, around 11 September.
 *
 * Conversion goes through the Julian Day Number, which is the one
 * representation both calendars agree on. The constant 1723856 is the JDN of
 * Meskerem 1 of year 1 in the Amete Mihret era.
 *
 * Checked against two fixed points: 11 September 2024 is Meskerem 1, 2017 (an
 * Ethiopian New Year), and 22 November 2026 is Hedar 13, 2019. Both are in the
 * tests, along with every leap-year boundary and Pagume.
 */

const ETHIOPIC_EPOCH_JDN = 1723856;

export type EthiopicDate = {
  year: number;
  /** 1-13, where 13 is Pagume. */
  month: number;
  day: number;
};

/** Gregorian calendar date to Julian Day Number. */
export function gregorianToJdn(year: number, month: number, day: number): number {
  const a = Math.floor((14 - month) / 12);
  const y = year + 4800 - a;
  const m = month + 12 * a - 3;
  return (
    day +
    Math.floor((153 * m + 2) / 5) +
    365 * y +
    Math.floor(y / 4) -
    Math.floor(y / 100) +
    Math.floor(y / 400) -
    32045
  );
}

export function jdnToEthiopic(jdn: number): EthiopicDate {
  const offset = jdn - ETHIOPIC_EPOCH_JDN;
  const cycle = Math.floor(offset / 1461);
  const r = offset % 1461;
  const n = (r % 365) + 365 * Math.floor(r / 1460);

  return {
    year: 4 * cycle + Math.floor(r / 365) - Math.floor(r / 1460),
    month: Math.floor(n / 30) + 1,
    day: (n % 30) + 1,
  };
}

/** A JavaScript Date, read in UTC, as an Ethiopian date. */
export function toEthiopic(date: Date): EthiopicDate {
  return jdnToEthiopic(
    gregorianToJdn(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate()),
  );
}

/** Ethiopian leap years carry a sixth day of Pagume. */
export function isEthiopicLeapYear(year: number): boolean {
  return ((year % 4) + 4) % 4 === 3;
}

export function daysInEthiopicMonth(year: number, month: number): number {
  if (month < 13) return 30;
  return isEthiopicLeapYear(year) ? 6 : 5;
}

/**
 * Which languages show Ethiopian dates at all. Other languages keep the
 * Gregorian calendar, which is what everyone else in the module sees.
 */
export const ETHIOPIC_DATE_LANGUAGES = ['am', 'ti'] as const;

export function usesEthiopicCalendar(language: string): boolean {
  return (ETHIOPIC_DATE_LANGUAGES as readonly string[]).includes(language);
}

/**
 * The JavaScript the module page uses for the same conversion.
 *
 * It is a copy, because the page is one self-contained document that cannot
 * import anything. A test renders the page, pulls this function back out and
 * compares it against the TypeScript above across a few thousand dates, so the
 * two cannot drift apart unnoticed.
 */
export const ETHIOPIC_PAGE_SCRIPT = `
  function toEthiopic(date) {
    var year = date.getUTCFullYear();
    var month = date.getUTCMonth() + 1;
    var day = date.getUTCDate();
    var a = Math.floor((14 - month) / 12);
    var y = year + 4800 - a;
    var m = month + 12 * a - 3;
    var jdn =
      day +
      Math.floor((153 * m + 2) / 5) +
      365 * y +
      Math.floor(y / 4) -
      Math.floor(y / 100) +
      Math.floor(y / 400) -
      32045;
    var offset = jdn - ${ETHIOPIC_EPOCH_JDN};
    var cycle = Math.floor(offset / 1461);
    var r = offset % 1461;
    var n = (r % 365) + 365 * Math.floor(r / 1460);
    return {
      year: 4 * cycle + Math.floor(r / 365) - Math.floor(r / 1460),
      month: Math.floor(n / 30) + 1,
      day: (n % 30) + 1
    };
  }
`.trim();
