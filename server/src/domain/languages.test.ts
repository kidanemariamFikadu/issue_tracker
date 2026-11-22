import { beforeEach, describe, expect, it } from 'vitest';
import {
  SOURCE_LANGUAGE,
  availableLanguages,
  isOfferable,
  languageWarnings,
  loadLanguages,
  matchLanguage,
  parseAcceptLanguage,
  resetLanguageCache,
  selectLanguage,
  isOfferableInProduction,
  showsEthiopicDatesInProduction,
  stringTable,
  checkTranslation,
  fileLanguages,
  isValidLanguageCode,
  placeholdersOf,
  setLanguageOverlay,
  stringsChanged,
} from './languages.js';
import { env } from '../env.js';

/** FR-12.12 / GAP-17 - the module's languages. */

beforeEach(() => resetLanguageCache());

describe('the strings file', () => {
  it('reads the drafts the PRD names', () => {
    const codes = availableLanguages().map((l) => l.code);
    expect(codes).toEqual(expect.arrayContaining(['en', 'am', 'om', 'ti', 'so', 'sid']));
    expect(codes[0]).toBe(SOURCE_LANGUAGE);
  });

  it('keeps English as the complete source', () => {
    const english = loadLanguages().languages.en;
    expect(english?.reviewed).toBe(true);
    expect(Object.keys(english?.strings ?? {}).length).toBeGreaterThan(40);
  });
});

describe('matchLanguage', () => {
  /** FR-12.12 - matched on the main part, so am-ET and amh both mean Amharic. */
  it('matches on the primary subtag', () => {
    expect(matchLanguage('am')).toBe('am');
    expect(matchLanguage('am-ET')).toBe('am');
    expect(matchLanguage('am_ET')).toBe('am');
    expect(matchLanguage('AM-et')).toBe('am');
  });

  it('maps the three-letter forms', () => {
    expect(matchLanguage('amh')).toBe('am');
    expect(matchLanguage('orm')).toBe('om');
    expect(matchLanguage('tir')).toBe('ti');
    expect(matchLanguage('som')).toBe('so');
  });

  it('returns null for anything it does not speak', () => {
    expect(matchLanguage('fr')).toBeNull();
    expect(matchLanguage('')).toBeNull();
    expect(matchLanguage(undefined)).toBeNull();
    expect(matchLanguage('zz-ZZ')).toBeNull();
  });
});

describe('parseAcceptLanguage', () => {
  it('orders by quality, best first', () => {
    expect(parseAcceptLanguage('en;q=0.3, am;q=0.9, fr;q=0.5')).toEqual(['am', 'fr', 'en']);
  });

  it('treats a missing q as the strongest preference', () => {
    expect(parseAcceptLanguage('am-ET, en;q=0.8')).toEqual(['am-ET', 'en']);
  });

  it('copes with an absent or wildcard header', () => {
    expect(parseAcceptLanguage(undefined)).toEqual([]);
    expect(parseAcceptLanguage('*')).toEqual([]);
  });
});

describe('selectLanguage', () => {
  /**
   * The drafts ship unreviewed, so outside production they are selectable and
   * in production they are not. These assertions use the unreviewed flag
   * directly rather than depending on NODE_ENV.
   */
  it('prefers an explicit request over the browser header', () => {
    expect(
      selectLanguage({ requested: 'am', acceptLanguage: 'so', allowUnreviewed: true }),
    ).toBe('am');
  });

  it('falls back to the browser header when nothing was requested', () => {
    expect(
      selectLanguage({ requested: null, acceptLanguage: 'ti-ET,en;q=0.5', allowUnreviewed: true }),
    ).toBe('ti');
  });

  it('falls back to English when it speaks none of them', () => {
    expect(selectLanguage({ requested: 'fr', acceptLanguage: 'de,es', allowUnreviewed: true })).toBe(
      'en',
    );
  });

  it('falls back to English when nothing is offered at all', () => {
    expect(selectLanguage({})).toBe('en');
  });

  /** Sidamo is wired in but undrafted: offering it would promise nothing. */
  it('never selects a language with no strings', () => {
    expect(selectLanguage({ requested: 'sid', allowUnreviewed: true })).toBe('en');
    expect(isOfferable('sid', true)).toBe(false);
  });
});

describe('the review gate (FR-12.12)', () => {
  it('holds an unreviewed draft back unless it is being previewed', () => {
    // Every non-English draft currently ships unreviewed.
    const drafts = availableLanguages().filter((l) => l.code !== 'en' && !l.reviewed);
    expect(drafts.length).toBeGreaterThan(0);

    for (const draft of drafts.filter((d) => Object.keys(d.strings ?? {}).length > 0)) {
      // A reviewer, with the preview flag, can see it.
      expect(isOfferable(draft.code, true)).toBe(true);
    }
  });

  it('always offers English', () => {
    expect(isOfferable('en', false)).toBe(true);
    expect(isOfferable('en', true)).toBe(true);
  });
});

describe('stringTable', () => {
  it('fills every gap from English, so nothing renders blank', () => {
    const { strings } = stringTable(true);
    const englishKeys = Object.keys(strings.en ?? {});

    for (const [code, table] of Object.entries(strings)) {
      expect(Object.keys(table).sort(), `${code} is missing keys`).toEqual(englishKeys.sort());
      for (const key of englishKeys) {
        expect(String(table[key] ?? '').length, `${code}.${key} is empty`).toBeGreaterThan(0);
      }
    }
  });

  it('leaves out a language that is not offerable', () => {
    const { strings } = stringTable(true);
    // Undrafted, so absent whatever the flag says.
    expect(strings.sid).toBeUndefined();
  });

  it('reports every language in the metadata, offered or not', () => {
    const { meta } = stringTable(false);
    expect(meta.sid?.nativeName).toBe('Sidaamu Afoo');
    expect(meta.am?.nativeName).toBe('አማርኛ');
  });
});

describe('reporting the production state (Q17)', () => {
  /**
   * The admin status screen must answer for production wherever it is read
   * from. `isOfferable` answers for the current process, which in development
   * lets every draft through — reporting that as the live state told an admin
   * a language was switched on when it was not.
   */
  it('reports unreviewed drafts as not live, even in development', () => {
    expect(env.isProduction).toBe(false);

    for (const entry of availableLanguages()) {
      if (entry.code === 'en') {
        expect(isOfferableInProduction('en')).toBe(true);
        continue;
      }
      // Everything else currently ships unreviewed.
      expect(entry.reviewed).toBe(false);
      expect(isOfferableInProduction(entry.code), `${entry.code} should not be live`).toBe(false);
      // ...while the local process still allows a preview.
      if (Object.keys(entry.strings ?? {}).length > 0) {
        expect(isOfferable(entry.code, true)).toBe(true);
      }
    }
  });

  it('needs both reviews before Ethiopian dates count as live', () => {
    for (const code of ['am', 'ti']) {
      expect(showsEthiopicDatesInProduction(code), `${code} dates`).toBe(false);
    }
    // And never for a language that does not use the calendar at all.
    expect(showsEthiopicDatesInProduction('om')).toBe(false);
    expect(showsEthiopicDatesInProduction('en')).toBe(false);
  });

  it('ships month names only for languages cleared for them', () => {
    // Development clears the drafts, so the names are shipped for preview.
    expect(Object.keys(stringTable(true).ethiopic).sort()).toEqual(['am', 'ti']);
  });
});

describe('languageWarnings', () => {
  it('says which languages are still waiting on a person', () => {
    const warnings = languageWarnings().join(' ');
    // Sidamo has no text at all.
    expect(warnings).toMatch(/Sidamo/);
    expect(warnings).toMatch(/translator/i);
    // The machine drafts need a native speaker.
    expect(warnings).toMatch(/native speaker/i);
  });
});

describe('admin translation editing (FR-12.12)', () => {
  const english = { hello: 'Hello', gone: '{name} was removed', size: 'Limit {mb} MB for {name}' };

  it('accepts plain language codes and rejects English and junk', () => {
    expect(isValidLanguageCode('am')).toBe(true);
    expect(isValidLanguageCode('sid')).toBe(true);
    expect(isValidLanguageCode('pt-BR')).toBe(true);
    expect(isValidLanguageCode('en')).toBe(false);
    expect(isValidLanguageCode('A')).toBe(false);
    expect(isValidLanguageCode('../x')).toBe(false);
  });

  it('lists placeholders once, sorted', () => {
    expect(placeholdersOf('{name} {mb} {name}')).toEqual(['mb', 'name']);
    expect(placeholdersOf('none here')).toEqual([]);
  });

  it('flags unknown keys and altered placeholders, not blanks', () => {
    const problems = checkTranslation(english, {
      hello: 'Selam',
      gone: 'removed', // dropped {name}
      size: '{mb} MB',  // dropped {name}
      extra: 'x',
    });
    expect(problems.map((p) => p.key).sort()).toEqual(['extra', 'gone', 'size']);
    expect(checkTranslation(english, { gone: '', hello: '  ' })).toEqual([]);
    expect(checkTranslation(english, { gone: '{name} ተወግዷል' })).toEqual([]);
  });

  it('treats blanks as absent when deciding whether text changed', () => {
    expect(stringsChanged({ a: 'x' }, { a: 'x', b: '' })).toBe(false);
    expect(stringsChanged({ a: 'x' }, { a: 'y' })).toBe(true);
    expect(stringsChanged({ a: 'x' }, {})).toBe(true);
  });

  it('lets an admin overlay replace a file language but never English', () => {
    setLanguageOverlay({
      am: { name: 'Amharic', nativeName: 'አማርኛ', reviewed: true, strings: { hello: 'X' } },
      en: { name: 'Hacked', nativeName: 'Hacked', reviewed: true, strings: {} },
      xx: { name: 'New', nativeName: 'New', reviewed: false, strings: { hello: 'Y' } },
    });
    const langs = loadLanguages().languages;
    expect(langs.am!.strings.hello).toBe('X');
    expect(langs.en!.name).not.toBe('Hacked');
    expect(langs.xx!.name).toBe('New');
    expect(fileLanguages().xx).toBeUndefined();
  });
});
