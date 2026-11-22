import { beforeEach, describe, expect, it } from 'vitest';
import {
  ETHIOPIC_MONTH_REFERENCE,
  GREGORIAN_MONTH_REFERENCE,
  calendarOf,
  isCompleteMonthList,
  resetLanguageCache,
  setLanguageOverlay,
  showsEthiopicDates,
  showsEthiopicDatesInProduction,
  showsGregorianMonthNames,
  showsGregorianMonthNamesInProduction,
  stringTable,
  type LanguageEntry,
} from './languages.js';

/**
 * Q17 / FR-12.12 - month names can be translated for EVERY language, and each
 * language chooses its calendar. These are the rules that keep an unchecked
 * name away from a real user.
 */

const twelve = Array.from({ length: 12 }, (_, i) => `G${i + 1}`);
const thirteen = Array.from({ length: 13 }, (_, i) => `E${i + 1}`);

const entry = (overrides: Partial<LanguageEntry> = {}): LanguageEntry => ({
  name: 'Oromo',
  nativeName: 'Afaan Oromoo',
  reviewed: true,
  strings: { reportProblem: 'x' },
  ...overrides,
});

beforeEach(() => resetLanguageCache());

describe('which calendar a language uses', () => {
  it('defaults to Ethiopian for Amharic and Tigrinya and Gregorian for the rest', () => {
    expect(calendarOf('am')).toBe('ethiopic');
    expect(calendarOf('ti')).toBe('ethiopic');
    for (const code of ['om', 'so', 'sid', 'ar', 'fr']) expect(calendarOf(code)).toBe('gregorian');
  });

  it('can be set either way for any language', () => {
    expect(calendarOf('om', { calendar: 'ethiopic' })).toBe('ethiopic');
    expect(calendarOf('am', { calendar: 'gregorian' })).toBe('gregorian');
  });

  it('ignores a value that is not a calendar', () => {
    expect(calendarOf('om', { calendar: 'martian' as never })).toBe('gregorian');
  });
});

describe('month lists', () => {
  it('needs the exact count, every name filled', () => {
    expect(isCompleteMonthList(thirteen, 13)).toBe(true);
    expect(isCompleteMonthList(thirteen.slice(1), 13)).toBe(false);
    expect(isCompleteMonthList([...twelve.slice(1), ' '], 12)).toBe(false);
    expect(isCompleteMonthList('January', 12)).toBe(false);
    expect(isCompleteMonthList(undefined, 12)).toBe(false);
  });

  it('gives a translator English reference names, twelve and thirteen of them', () => {
    expect(GREGORIAN_MONTH_REFERENCE).toHaveLength(12);
    expect(ETHIOPIC_MONTH_REFERENCE).toHaveLength(13);
    expect(ETHIOPIC_MONTH_REFERENCE[12]).toBe('Pagume');
  });
});

describe('Ethiopian dates for any language', () => {
  it('Oromo can show them once it is set to that calendar and has all thirteen names', () => {
    setLanguageOverlay({ om: entry({ calendar: 'ethiopic', ethiopicMonths: thirteen }) });
    expect(showsEthiopicDates('om', true)).toBe(true);
    // Without the calendar choice it stays Gregorian, names or not.
    setLanguageOverlay({ om: entry({ ethiopicMonths: thirteen }) });
    expect(showsEthiopicDates('om', true)).toBe(false);
  });

  it('needs both reviews in production, not just the interface text', () => {
    const base = { calendar: 'ethiopic' as const, ethiopicMonths: thirteen };
    setLanguageOverlay({ om: entry({ ...base, reviewed: true, ethiopicMonthsReviewed: false }) });
    expect(showsEthiopicDatesInProduction('om')).toBe(false);
    setLanguageOverlay({ om: entry({ ...base, reviewed: false, ethiopicMonthsReviewed: true }) });
    expect(showsEthiopicDatesInProduction('om')).toBe(false);
    setLanguageOverlay({ om: entry({ ...base, reviewed: true, ethiopicMonthsReviewed: true }) });
    expect(showsEthiopicDatesInProduction('om')).toBe(true);
  });

  it('never uses a partial list', () => {
    setLanguageOverlay({
      om: entry({ calendar: 'ethiopic', ethiopicMonths: thirteen.slice(0, 12), ethiopicMonthsReviewed: true }),
    });
    expect(showsEthiopicDates('om', true)).toBe(false);
    expect(showsEthiopicDatesInProduction('om')).toBe(false);
  });
});

describe('translated Gregorian month names', () => {
  it('are used by a Gregorian language that has all twelve, reviewed in production', () => {
    setLanguageOverlay({ so: entry({ gregorianMonths: twelve }) });
    expect(showsGregorianMonthNames('so', true)).toBe(true);
    expect(showsGregorianMonthNamesInProduction('so')).toBe(false); // not reviewed yet

    setLanguageOverlay({ so: entry({ gregorianMonths: twelve, gregorianMonthsReviewed: true }) });
    expect(showsGregorianMonthNamesInProduction('so')).toBe(true);

    // The interface text must be reviewed too.
    setLanguageOverlay({
      so: entry({ gregorianMonths: twelve, gregorianMonthsReviewed: true, reviewed: false }),
    });
    expect(showsGregorianMonthNamesInProduction('so')).toBe(false);
  });

  it('are not used by a language on the Ethiopian calendar, and not when incomplete', () => {
    setLanguageOverlay({ am: entry({ gregorianMonths: twelve, gregorianMonthsReviewed: true }) });
    expect(showsGregorianMonthNames('am', true)).toBe(false);
    setLanguageOverlay({ so: entry({ gregorianMonths: twelve.slice(1), gregorianMonthsReviewed: true }) });
    expect(showsGregorianMonthNames('so', true)).toBe(false);
  });
});

describe('what the module page is given', () => {
  it('ships month names only for languages cleared to use them', () => {
    setLanguageOverlay({
      om: entry({ calendar: 'ethiopic', ethiopicMonths: thirteen }),
      so: entry({ name: 'Somali', gregorianMonths: twelve }),
      xx: entry({ name: 'Nothing', strings: { reportProblem: 'x' } }),
    });
    const table = stringTable(true);
    expect(table.ethiopic.om).toEqual(thirteen);
    expect(table.gregorian.so).toEqual(twelve);
    expect(table.ethiopic.xx).toBeUndefined();
    expect(table.gregorian.xx).toBeUndefined();
    expect(table.gregorian.om).toBeUndefined();
  });
});
