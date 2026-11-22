import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SOURCE_LANGUAGE, fileLanguages } from './languages.js';

/**
 * FR-12.12 - the module's interface text lives in docs/translations/
 * module-strings-draft.json, English first. A string added for a new component
 * must arrive with a draft in every language that has drafts, in the same
 * change, or a user in that language meets English in the middle of a screen.
 *
 * These tests are the reminder. They fail when a key is used but not defined,
 * or defined in English but missing from a drafted language.
 *
 * Sidamo is exempt on purpose: it is undrafted until a translator is found, and
 * it must never be filled with machine output.
 */
const UNDRAFTED_BY_RULE = ['sid'];

const english = () => fileLanguages()[SOURCE_LANGUAGE]!.strings;

describe('every string the module page uses is defined', () => {
  it('has an English entry for every t(...) key in the page', () => {
    const source = fs.readFileSync(
      path.resolve(process.cwd(), 'src', 'modules', 'embed', 'module-page.ts'),
      'utf8',
    );
    const used = new Set([...source.matchAll(/\bt\('([A-Za-z0-9]+)'/g)].map((m) => m[1]!));
    expect(used.size).toBeGreaterThan(30);
    const missing = [...used].filter((key) => !(key in english()));
    expect(missing, `used by the page but missing from English: ${missing.join(', ')}`).toEqual([]);
  });
});

describe('every drafted language is complete', () => {
  const drafted = () =>
    Object.entries(fileLanguages()).filter(
      ([code, entry]) =>
        code !== SOURCE_LANGUAGE &&
        !UNDRAFTED_BY_RULE.includes(code) &&
        Object.keys(entry.strings ?? {}).length > 0,
    );

  it('has drafts for the four languages the PRD requires', () => {
    expect(drafted().map(([code]) => code).sort()).toEqual(['am', 'om', 'so', 'ti']);
  });

  it('has a translation for every English key (add drafts when you add a string)', () => {
    for (const [code, entry] of drafted()) {
      const missing = Object.keys(english()).filter((key) => !((entry.strings ?? {})[key] ?? '').trim());
      expect(
        missing,
        `${code} is missing translations for: ${missing.join(', ')}. Add a draft for each (reviewed stays false).`,
      ).toEqual([]);
    }
  });

  it('has no key that English does not have (it would never be shown)', () => {
    for (const [code, entry] of drafted()) {
      const extra = Object.keys(entry.strings ?? {}).filter((key) => !(key in english()));
      expect(extra, `${code} has keys English lacks: ${extra.join(', ')}`).toEqual([]);
    }
  });

  it('never ships a draft that is just the English text', () => {
    for (const [code, entry] of drafted()) {
      const same = Object.entries(entry.strings ?? {}).filter(([key, text]) => text === english()[key]);
      expect(same.map(([key]) => key), `${code} repeats English for these keys`).toEqual([]);
    }
  });

  it('keeps every language unreviewed in the file; review happens in Settings', () => {
    for (const [code, entry] of Object.entries(fileLanguages())) {
      if (code === SOURCE_LANGUAGE) continue;
      expect(entry.reviewed, `${code} must stay reviewed:false in the draft file`).toBe(false);
    }
  });

  it('keeps Sidamo empty: it is never filled with machine output', () => {
    expect(Object.keys(fileLanguages().sid?.strings ?? {})).toEqual([]);
  });
});
