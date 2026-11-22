import { describe, expect, it } from 'vitest';
import { renderModulePage } from './module-page.js';
import { toEthiopic } from '../../domain/ethiopic.js';

/**
 * The page is one self-contained document, so its copy of the Ethiopian date
 * conversion cannot import the real one. These tests pull the copy back out of
 * the rendered page and run it against the TypeScript, so the two cannot drift
 * apart without something failing.
 */

const page = (overrides: Partial<Parameters<typeof renderModulePage>[0]> = {}) =>
  renderModulePage({
    publicKey: 'pk_test',
    apiBase: '/api/embed',
    language: 'en',
    strings: { en: { reportProblem: 'Report a problem' } },
    meta: { en: { name: 'English', nativeName: 'English', reviewed: true, rtl: false } },
    ethiopic: {},
    ...overrides,
  });

/** Lifts the page's `toEthiopic` out of the HTML and makes it callable. */
function extractConverter(html: string): (date: Date) => { year: number; month: number; day: number } {
  const start = html.indexOf('function toEthiopic(date)');
  expect(start, 'the page should carry a toEthiopic function').toBeGreaterThan(-1);

  // Walk the braces to find the end of the function.
  let depth = 0;
  let end = -1;
  for (let i = html.indexOf('{', start); i < html.length; i += 1) {
    if (html[i] === '{') depth += 1;
    else if (html[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        end = i + 1;
        break;
      }
    }
  }
  expect(end).toBeGreaterThan(start);

  const source = html.slice(start, end);
  // eslint-disable-next-line no-new-func
  return new Function(`${source}; return toEthiopic;`)() as (date: Date) => {
    year: number;
    month: number;
    day: number;
  };
}

describe('the page copy of the Ethiopian conversion', () => {
  it('agrees with the TypeScript on every day across twelve years', () => {
    const convert = extractConverter(page());
    const start = Date.UTC(2020, 0, 1);

    for (let i = 0; i < 366 * 12; i += 1) {
      const date = new Date(start + i * 86_400_000);
      expect(convert(date), date.toISOString().slice(0, 10)).toEqual(toEthiopic(date));
    }
  });

  it('agrees on the awkward dates', () => {
    const convert = extractConverter(page());
    for (const iso of [
      '2024-09-10', // last day of Pagume
      '2024-09-11', // Ethiopian New Year
      '2027-09-11', // sixth day of Pagume, a leap year
      '2027-09-12', // new year shifted by the Gregorian leap year
      '2026-11-22',
      '2000-01-01',
      '2100-03-01',
    ]) {
      const date = new Date(`${iso}T12:00:00Z`);
      expect(convert(date), iso).toEqual(toEthiopic(date));
    }
  });
});

describe('what the page ships', () => {
  it('carries no month names when no language is cleared for them', () => {
    expect(page({ ethiopic: {} })).toContain('var ETHIOPIC = {}');
  });

  it('carries them for a language that is cleared', () => {
    const html = page({
      language: 'am',
      ethiopic: { am: ['መስከረም', 'ጥቅምት', 'ኅዳር', 'ታኅሣሥ', 'ጥር', 'የካቲት', 'መጋቢት', 'ሚያዝያ', 'ግንቦት', 'ሰኔ', 'ሐምሌ', 'ነሐሴ', 'ጳጉሜ'] },
    });
    expect(html).toContain('መስከረም');
    expect(html).toContain('ጳጉሜ');
  });

  it('never leaks the app secret and declares the language', () => {
    const html = page({ language: 'am' });
    expect(html).not.toMatch(/sk_/);
    expect(html).toContain('<html lang="am"');
  });
});
