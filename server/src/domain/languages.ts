import fs from 'node:fs';
import path from 'node:path';
import { env } from '../env.js';
import { usesEthiopicCalendar } from './ethiopic.js';

/**
 * FR-12.12 / GAP-17 - the languages the embedded module speaks.
 *
 * The strings live in `docs/translations/module-strings-draft.json`, which is
 * also the file a native-speaker reviewer edits. Reading it directly keeps one
 * copy: a correction lands in the module without anyone remembering to sync a
 * second file.
 *
 * A language stays out of production until someone has checked it. The PRD is
 * explicit that a draft must be reviewed by a native speaker, on a phone,
 * before it is offered to users, so `reviewed: false` means English in
 * production — but the language can still be previewed, because that review has
 * to happen somehow.
 */

export const SOURCE_LANGUAGE = 'en';

export type CalendarKind = 'gregorian' | 'ethiopic';

/**
 * Which calendar a language shows dates in. A language may be set either way;
 * until someone sets it, Amharic and Tigrinya use the Ethiopian calendar (Q17)
 * and every other language the Gregorian one.
 */
export function calendarOf(code: string, entry?: { calendar?: CalendarKind } | undefined): CalendarKind {
  if (entry?.calendar === 'gregorian' || entry?.calendar === 'ethiopic') return entry.calendar;
  return usesEthiopicCalendar(code) ? 'ethiopic' : 'gregorian';
}

export const ETHIOPIC_MONTH_COUNT = 13;
export const GREGORIAN_MONTH_COUNT = 12;

/**
 * What a translator sees beside each box: the English name of the month. These
 * are reference labels, never offered to users as a translation, and the
 * Ethiopian ones are the usual English spellings of the Ge'ez names.
 */
export const GREGORIAN_MONTH_REFERENCE = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
] as const;
export const ETHIOPIC_MONTH_REFERENCE = [
  'Meskerem', 'Tikimt', 'Hidar', 'Tahsas', 'Tir', 'Yekatit', 'Megabit',
  'Miazia', 'Ginbot', 'Sene', 'Hamle', 'Nehase', 'Pagume',
] as const;

/** A list of exactly `count` non-blank names. */
export function isCompleteMonthList(value: unknown, count: number): value is string[] {
  return Array.isArray(value) && value.length === count && value.every((v) => typeof v === 'string' && v.trim() !== '');
}

export type LanguageEntry = {
  name: string;
  nativeName: string;
  reviewed: boolean;
  note?: string;
  strings: Record<string, string>;
  /** Q17 - the thirteen Ethiopian month names. Any language may have them. */
  ethiopicMonths?: string[];
  /** Reviewed separately from the interface text: see `showsEthiopicDates`. */
  ethiopicMonthsReviewed?: boolean;
  /**
   * Which calendar dates are shown in. Absent means the default for the
   * language: Ethiopian for Amharic and Tigrinya, Gregorian for the rest.
   */
  calendar?: CalendarKind;
  /** The twelve Gregorian month names, for a language the device cannot format. */
  gregorianMonths?: string[];
  /** Reviewed separately, like the Ethiopian ones. */
  gregorianMonthsReviewed?: boolean;
  /** Right-to-left script; the module page sets its direction from this. */
  rtl?: boolean;
};

type StringsFile = {
  note?: string;
  languages: Record<string, LanguageEntry>;
};

let cache: StringsFile | null = null;
let merged: StringsFile | null = null;
/**
 * Languages edited or added by an admin (the module_languages table). Held in
 * memory so every function here stays synchronous and the unit tests need no
 * database; `language-store.ts` fills it. English is never overlaid: its keys
 * are the contract the code is written against.
 */
let overlay: Record<string, LanguageEntry> = {};

function stringsPath(): string {
  // Resolved from the server workspace; the file belongs with the documents a
  // reviewer works from, which is where the PRD names it.
  return path.resolve(process.cwd(), '..', 'docs', 'translations', 'module-strings-draft.json');
}

function loadFile(): StringsFile {
  if (cache) return cache;
  try {
    cache = JSON.parse(fs.readFileSync(stringsPath(), 'utf8')) as StringsFile;
  } catch {
    // The module must still work if the file is missing or malformed; it just
    // speaks English. `languageWarnings` reports the problem.
    cache = { languages: {} };
  }
  return cache;
}

/** The file's languages with the admin's edits laid over them. */
export function loadLanguages(): StringsFile {
  if (merged) return merged;
  const file = loadFile();
  const languages = { ...file.languages };
  for (const [code, entry] of Object.entries(overlay)) {
    if (code !== SOURCE_LANGUAGE) languages[code] = entry;
  }
  merged = { ...file, languages };
  return merged;
}

/** The languages the JSON file defines, ignoring admin edits. */
export function fileLanguages(): Record<string, LanguageEntry> {
  return loadFile().languages;
}

export function setLanguageOverlay(entries: Record<string, LanguageEntry>): void {
  overlay = entries;
  merged = null;
}

export function resetLanguageCache(): void {
  cache = null;
  merged = null;
  overlay = {};
}

/** Every language the file defines, in a stable order with English first. */
export function availableLanguages(): (LanguageEntry & { code: string; usable: boolean })[] {
  const file = loadLanguages();
  return Object.entries(file.languages)
    .map(([code, entry]) => ({
      ...entry,
      code,
      // Usable means it has text to show at all; `reviewed` is a separate bar.
      usable: code === SOURCE_LANGUAGE || Object.keys(entry.strings ?? {}).length > 0,
    }))
    .sort((a, b) =>
      a.code === SOURCE_LANGUAGE ? -1 : b.code === SOURCE_LANGUAGE ? 1 : a.code.localeCompare(b.code),
    );
}

/**
 * FR-12.12 - "language tags are matched on their main part, so am-ET and amh
 * both mean Amharic". Returns the matching code, or null.
 */
export function matchLanguage(tag: string | undefined | null): string | null {
  if (!tag) return null;
  const primary = tag.trim().toLowerCase().split(/[-_]/)[0];
  if (!primary) return null;

  const codes = Object.keys(loadLanguages().languages);
  if (codes.includes(primary)) return primary;

  // Three-letter forms of the same language: amh -> am, orm -> om, tir -> ti,
  // som -> so. ISO 639-2/T to 639-1, for the languages this module offers.
  const threeToTwo: Record<string, string> = {
    amh: 'am',
    orm: 'om',
    tir: 'ti',
    som: 'so',
    eng: 'en',
    sid: 'sid',
  };
  const mapped = threeToTwo[primary];
  return mapped && codes.includes(mapped) ? mapped : null;
}

/** Parses an Accept-Language header into tags, best first. */
export function parseAcceptLanguage(header: string | undefined): string[] {
  if (!header) return [];
  return header
    .split(',')
    .map((part) => {
      const [tag, ...params] = part.trim().split(';');
      const q = params.find((p) => p.trim().startsWith('q='));
      const weight = q ? Number.parseFloat(q.split('=')[1] ?? '1') : 1;
      return { tag: (tag ?? '').trim(), weight: Number.isFinite(weight) ? weight : 0 };
    })
    .filter((entry) => entry.tag && entry.tag !== '*')
    .sort((a, b) => b.weight - a.weight)
    .map((entry) => entry.tag);
}

/**
 * FR-12.12 - the selection order:
 *   1. the language the host app passes with the identity token
 *   2. a `lang` parameter on the module URL
 *   3. the browser's or WebView's preferred languages
 *   4. English
 *
 * The token-supplied language is applied in the page, once the token arrives;
 * this resolves the other three for the initial render.
 */
export function selectLanguage(params: {
  requested?: string | null;
  acceptLanguage?: string | undefined;
  /** Allows an unreviewed draft through, for a reviewer checking it on a phone. */
  allowUnreviewed?: boolean;
}): string {
  const candidates = [
    params.requested,
    ...parseAcceptLanguage(params.acceptLanguage),
  ];

  for (const candidate of candidates) {
    const code = matchLanguage(candidate);
    if (code && isOfferable(code, params.allowUnreviewed ?? false)) return code;
  }
  return SOURCE_LANGUAGE;
}

/**
 * Whether a language may be shown to a real user. Outside production anything
 * with text is fair game; in production it also has to have been reviewed.
 */
/**
 * What a real user would get **in production**, whatever environment this
 * happens to be running in.
 *
 * `isOfferable` answers for the current process, which in development lets
 * every draft through. An admin looking at a staging instance needs the other
 * answer: a status screen that reports the local behaviour as though it were
 * production tells them a language is live when it is not.
 */
export function isOfferableInProduction(code: string): boolean {
  const entry = loadLanguages().languages[code];
  if (!entry) return false;
  if (code === SOURCE_LANGUAGE) return true;
  if (Object.keys(entry.strings ?? {}).length === 0) return false;
  return entry.reviewed === true;
}

/** Q17 - the same question for Ethiopian dates, which need both reviews. */
export function showsEthiopicDatesInProduction(code: string): boolean {
  const entry = loadLanguages().languages[code];
  if (calendarOf(code, entry) !== 'ethiopic') return false;
  if (!isCompleteMonthList(entry?.ethiopicMonths, ETHIOPIC_MONTH_COUNT)) return false;
  return isOfferableInProduction(code) && entry!.ethiopicMonthsReviewed === true;
}

/** The same question for translated Gregorian month names. */
export function showsGregorianMonthNamesInProduction(code: string): boolean {
  const entry = loadLanguages().languages[code];
  if (calendarOf(code, entry) !== 'gregorian') return false;
  if (!isCompleteMonthList(entry?.gregorianMonths, GREGORIAN_MONTH_COUNT)) return false;
  return isOfferableInProduction(code) && entry!.gregorianMonthsReviewed === true;
}

export function isOfferable(code: string, allowUnreviewed: boolean): boolean {
  const entry = loadLanguages().languages[code];
  if (!entry) return false;
  if (code === SOURCE_LANGUAGE) return true;

  // Sidamo is wired in but undrafted: every string would fall back to English,
  // so offering it would be a lie about what the user is getting.
  if (Object.keys(entry.strings ?? {}).length === 0) return false;

  if (allowUnreviewed || !env.isProduction) return true;
  return entry.reviewed === true;
}

/**
 * Q17 - whether a language shows Ethiopian dates rather than Gregorian ones.
 *
 * Two separate reviews have to have happened, not one. The interface text and
 * the month names are different pieces of work, and someone who checked the
 * buttons has not necessarily checked that Hedar is spelled the way their
 * readers spell it. Until both are confirmed the language shows Gregorian
 * dates, which are at least unambiguous.
 */
export function showsEthiopicDates(code: string, allowUnreviewed: boolean): boolean {
  const entry = loadLanguages().languages[code];
  if (calendarOf(code, entry) !== 'ethiopic') return false;
  if (!isCompleteMonthList(entry?.ethiopicMonths, ETHIOPIC_MONTH_COUNT)) return false;
  if (!isOfferable(code, allowUnreviewed)) return false;

  if (allowUnreviewed || !env.isProduction) return true;
  return entry!.reviewed === true && entry!.ethiopicMonthsReviewed === true;
}

/**
 * Whether the page writes Gregorian dates with this language's own month names
 * instead of leaving it to the device, which may not know the language and then
 * falls back to English. Needs the same two reviews as the Ethiopian names.
 */
export function showsGregorianMonthNames(code: string, allowUnreviewed: boolean): boolean {
  const entry = loadLanguages().languages[code];
  if (calendarOf(code, entry) !== 'gregorian') return false;
  if (!isCompleteMonthList(entry?.gregorianMonths, GREGORIAN_MONTH_COUNT)) return false;
  if (!isOfferable(code, allowUnreviewed)) return false;

  if (allowUnreviewed || !env.isProduction) return true;
  return entry!.reviewed === true && entry!.gregorianMonthsReviewed === true;
}

/**
 * The table the module page ships. Untranslated keys fall back to English
 * (FR-12.12), so the page never shows a blank where a sentence belongs.
 */
export function stringTable(allowUnreviewed: boolean): {
  strings: Record<string, Record<string, string>>;
  meta: Record<string, { name: string; nativeName: string; reviewed: boolean; rtl: boolean }>;
  /** Q17 - month names only for languages actually showing Ethiopian dates. */
  ethiopic: Record<string, string[]>;
  /** Translated Gregorian month names, only for languages cleared to use them. */
  gregorian: Record<string, string[]>;
} {
  const file = loadLanguages();
  const english = file.languages[SOURCE_LANGUAGE]?.strings ?? {};

  const strings: Record<string, Record<string, string>> = { [SOURCE_LANGUAGE]: english };
  const meta: Record<string, { name: string; nativeName: string; reviewed: boolean; rtl: boolean }> = {};
  const ethiopic: Record<string, string[]> = {};
  const gregorian: Record<string, string[]> = {};

  for (const [code, entry] of Object.entries(file.languages)) {
    meta[code] = {
      name: entry.name,
      nativeName: entry.nativeName,
      reviewed: entry.reviewed === true,
      rtl: entry.rtl === true,
    };
    if (code === SOURCE_LANGUAGE) continue;
    if (!isOfferable(code, allowUnreviewed)) continue;
    strings[code] = { ...english, ...(entry.strings ?? {}) };

    // Absent here means the page keeps Gregorian for that language.
    if (showsEthiopicDates(code, allowUnreviewed)) {
      ethiopic[code] = entry.ethiopicMonths!;
    }
    if (showsGregorianMonthNames(code, allowUnreviewed)) {
      gregorian[code] = entry.gregorianMonths!;
    }
  }

  return { strings, meta, ethiopic, gregorian };
}

/** Surfaced to admins, the way the holiday config warnings are. */
export function languageWarnings(): string[] {
  const file = loadLanguages();
  const warnings: string[] = [];

  if (Object.keys(file.languages).length === 0) {
    warnings.push(
      'No module translations could be read from docs/translations/module-strings-draft.json; the module is showing English only.',
    );
    return warnings;
  }

  for (const [code, entry] of Object.entries(file.languages)) {
    if (code === SOURCE_LANGUAGE) continue;
    const count = Object.keys(entry.strings ?? {}).length;
    if (count === 0) {
      warnings.push(
        `${entry.name} (${code}) has no translated text yet and is not offered. ${entry.note ?? 'It needs a translator.'}`,
      );
    } else if (
      entry.reviewed === true &&
      calendarOf(code, entry) === 'ethiopic' &&
      entry.ethiopicMonthsReviewed !== true
    ) {
      warnings.push(
        `${entry.name} (${code}) is set to the Ethiopian calendar and is reviewed, but its month names are not, so it shows Gregorian dates for now. Check the month names and mark them reviewed.`,
      );
    } else if (
      entry.reviewed === true &&
      isCompleteMonthList(entry.gregorianMonths, GREGORIAN_MONTH_COUNT) &&
      entry.gregorianMonthsReviewed !== true
    ) {
      warnings.push(
        `${entry.name} (${code}) has Gregorian month names that no native speaker has checked, so dates use the device's names for now. Check them and mark them reviewed.`,
      );
    } else if (entry.reviewed !== true) {
      warnings.push(
        `${entry.name} (${code}) is still a draft that no native speaker has checked, so it is not offered in production. Review it on a phone, then set "reviewed": true.`,
      );
    }
  }

  return warnings;
}

/* ---------------------------------------------------------------------------
 * Admin editing of translations (FR-12.12).
 *
 * The rules for what an edit may contain live here so the route stays thin and
 * the unit tests need no database.
 * ------------------------------------------------------------------------- */

/** `am`, `om`, `sid`, or a regional form such as `pt-BR`. English is taken. */
const LANGUAGE_CODE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/;

export function isValidLanguageCode(code: string): boolean {
  return LANGUAGE_CODE.test(code) && code !== SOURCE_LANGUAGE;
}

/** The `{name}`-style placeholders in a string, sorted, duplicates kept once. */
export function placeholdersOf(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(/\{([A-Za-z][A-Za-z0-9_]*)\}/g)) found.add(match[1]!);
  return [...found].sort();
}

export type TranslationProblem = { key: string; message: string };

/**
 * Checks a set of translated strings against the English source. A key English
 * does not have would never be shown; a missing or altered placeholder would
 * print `{name}` at a farmer or drop the file name from an error. Empty text is
 * not a problem — it means "fall back to English".
 */
export function checkTranslation(
  english: Record<string, string>,
  strings: Record<string, string>,
): TranslationProblem[] {
  const problems: TranslationProblem[] = [];
  for (const [key, text] of Object.entries(strings)) {
    if (!(key in english)) {
      problems.push({ key, message: 'This text does not exist in the module.' });
      continue;
    }
    if (text.trim() === '') continue;
    const want = placeholdersOf(english[key] ?? "").join(',');
    const have = placeholdersOf(text).join(',');
    if (want !== have) {
      const wanted = placeholdersOf(english[key] ?? "").map((p) => `{${p}}`).join(' ') || 'none';
      problems.push({
        key,
        message: `Keep the placeholders exactly as in English (${wanted}).`,
      });
    }
  }
  return problems;
}

/** Strings with blank entries removed, so a cleared box falls back to English. */
export function cleanStrings(strings: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, text] of Object.entries(strings)) {
    if (text.trim() !== '') out[key] = text;
  }
  return out;
}

/** True when two string tables differ in any translated text. */
export function stringsChanged(
  before: Record<string, string>,
  after: Record<string, string>,
): boolean {
  const a = cleanStrings(before);
  const b = cleanStrings(after);
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) if (a[key] !== b[key]) return true;
  return false;
}
