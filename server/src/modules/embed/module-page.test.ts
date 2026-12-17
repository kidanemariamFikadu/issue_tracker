import { describe, expect, it } from 'vitest';
import { renderModulePage, renderUnavailablePage } from './module-page.js';
import { toEthiopic } from '../../domain/ethiopic.js';
import { CONTEXT_LIMITS, clientContextSchema } from './client-context.js';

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
    gregorian: {},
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

describe('FR-12.6 - the app context the page sends', () => {
  type Build = (
    host: unknown,
    page: { framed: boolean; language?: string; referrer?: string },
  ) => Record<string, string>;

  /** Lifts the page's `buildContext`, with the two constants it reads. */
  function builder(): Build {
    const html = page();
    const constants = /var CONTEXT_LIMITS = .*;\n\s*var PLATFORMS = .*;/.exec(html)![0];
    const start = html.indexOf('function buildContext(host, page)');
    const end = html.indexOf('return out;', start);
    const body = `${html.slice(start, end)}return out; }`;
    // eslint-disable-next-line no-new-func
    return new Function(`${constants}\n${body}\nreturn buildContext;`)() as Build;
  }

  it('sends what the host gave, and keeps its platform', () => {
    const given = {
      appVersion: '4.2.0',
      platform: 'Android',
      osVersion: 14,
      deviceModel: 'Tecno',
      screen: 'Orders',
      language: 'am',
    };
    expect(builder()(given, { framed: false, language: 'en-GB', referrer: 'https://x.test/' })).toEqual({
      ...given,
      platform: 'android',
      osVersion: '14',
    });
  });

  it('assumes "web" only in a frame', () => {
    expect(builder()(null, { framed: true }).platform).toBe('web');
    expect(builder()(null, { framed: false })).toEqual({});
  });

  it('never produces something the server would refuse', () => {
    const long = 'x'.repeat(500);
    const out = builder()(
      { appVersion: long, screen: { nested: true }, platform: 'windows', userEmail: 'a@b.test' },
      { framed: false, language: long, referrer: long },
    );
    expect(() => clientContextSchema.parse(out)).not.toThrow();
    expect(out.screen).toHaveLength(CONTEXT_LIMITS.screen);
    expect(out).not.toHaveProperty('userEmail');
    expect(out).not.toHaveProperty('platform');
  });

  it('takes the context from the host message and the WebView bridge', () => {
    expect(page()).toContain('start(data.token, data.language, data.context)');
  });
});

describe('the page script', () => {
  it('parses', () => {
    const script = /<script>([\s\S]*)<\/script>/.exec(page())![1]!;
    // eslint-disable-next-line no-new-func
    expect(() => new Function(script)).not.toThrow();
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

describe('stored XSS in the inline script', () => {
  const evil = 'x</script><script>window.x=1</script><!-- \u2028 \u2029 "q" & <b>';

  it('keeps hostile translation text inside the JSON, as escaped data', () => {
    const html = page({
      strings: { en: { reportProblem: evil, other: evil } },
      meta: { en: { name: evil, nativeName: evil, reviewed: true, rtl: false } },
      ethiopic: { en: [evil] },
      publicKey: evil,
      apiBase: evil,
    });

    // Only the page's own two script blocks may exist.
    const baseline = page().match(/<script/gi)!.length;
    expect(html.match(/<script/gi)!.length).toBe(baseline);
    expect(html.match(/<\/script/gi)!.length).toBe(baseline);
    expect(html).not.toContain('window.x=1</script>');
    expect(html).not.toContain('<!-- ');

    // The embedded JSON still round-trips to the original text.
    const m = /var STRINGS = (.*);\n/.exec(html);
    expect(m).not.toBeNull();
    expect(m![1]).not.toMatch(new RegExp('[' + String.fromCharCode(0x2028, 0x2029) + '<>&]'));
    expect(JSON.parse(m![1]!).en.other).toBe(evil);
    const key = /var APP_KEY = (.*);\n/.exec(html);
    expect(JSON.parse(key![1]!)).toBe(evil);
  });

  it('escapes the document title and lang attribute', () => {
    const html = page({
      language: 'en"><script>1</script>',
      strings: { 'en"><script>1</script>': { reportProblem: '</title><script>1</script>' } },
    });
    expect(html.match(/<script/gi)!.length).toBe(page().match(/<script/gi)!.length);
  });
});

describe('the page script parses (FR-1.2 / FR-1.7 additions)', () => {
  it('is syntactically valid JavaScript, with the picker and the stepping viewer', () => {
    const html = page();
    const script = html.slice(html.lastIndexOf('<script'), html.lastIndexOf('</script>')).replace(/^<script[^>]*>/, '');
    expect(() => new Function(script)).not.toThrow();
    expect(html).toContain('function wirePicker');
    expect(html).toContain("t('previousFile')");
    expect(html).toContain("t('fileCut')");
  });
});

describe('FR-12.12 - friendly failures', () => {
  it('turns a network failure into a translated message, never the browser text', () => {
    const html = page();
    expect(html).toContain("t('errorNetwork')");
    expect(html).not.toMatch(/Failed to fetch/);
  });

  const strings = {
    en: { unavailable: 'Not available.', unavailableHint: 'Try later.' },
    om: { unavailable: 'Hin argamu.', unavailableHint: 'Booda yaali.' },
  };
  const meta = { en: { rtl: false }, om: { rtl: false } };

  it('renders the not-available page in the chosen language, with a retry hint', () => {
    const html = renderUnavailablePage({ language: 'om', strings, meta });
    expect(html).toContain('lang="om"');
    expect(html).toContain('Hin argamu.');
    expect(html).toContain('Booda yaali.');
  });

  it('falls back to English for a language it has no text for', () => {
    const html = renderUnavailablePage({ language: 'zz', strings, meta });
    expect(html).toContain('Not available.');
    expect(html).toContain('Try later.');
  });
});
