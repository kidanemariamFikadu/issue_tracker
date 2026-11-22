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

export type LanguageEntry = {
  name: string;
  nativeName: string;
  reviewed: boolean;
  note?: string;
  strings: Record<string, string>;
  /** Q17 - the thirteen Ethiopian month names, on Amharic and Tigrinya only. */
  ethiopicMonths?: string[];
  /** Reviewed separately from the interface text: see `showsEthiopicDates`. */
  ethiopicMonthsReviewed?: boolean;
};

type StringsFile = {
  note?: string;
  languages: Record<string, LanguageEntry>;
};

let cache: StringsFile | null = null;

function stringsPath(): string {
  // Resolved from the server workspace; the file belongs with the documents a
  // reviewer works from, which is where the PRD names it.
  return path.resolve(process.cwd(), '..', 'docs', 'translations', 'module-strings-draft.json');
}

export function loadLanguages(): StringsFile {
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

export function resetLanguageCache(): void {
  cache = null;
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
  if (!usesEthiopicCalendar(code)) return false;
  const entry = loadLanguages().languages[code];
  if (!entry?.ethiopicMonths || entry.ethiopicMonths.length !== 13) return false;
  return isOfferableInProduction(code) && entry.ethiopicMonthsReviewed === true;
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
  if (!usesEthiopicCalendar(code)) return false;

  const entry = loadLanguages().languages[code];
  if (!entry?.ethiopicMonths || entry.ethiopicMonths.length !== 13) return false;
  if (!isOfferable(code, allowUnreviewed)) return false;

  if (allowUnreviewed || !env.isProduction) return true;
  return entry.reviewed === true && entry.ethiopicMonthsReviewed === true;
}

/**
 * The table the module page ships. Untranslated keys fall back to English
 * (FR-12.12), so the page never shows a blank where a sentence belongs.
 */
export function stringTable(allowUnreviewed: boolean): {
  strings: Record<string, Record<string, string>>;
  meta: Record<string, { name: string; nativeName: string; reviewed: boolean }>;
  /** Q17 - month names only for languages actually showing Ethiopian dates. */
  ethiopic: Record<string, string[]>;
} {
  const file = loadLanguages();
  const english = file.languages[SOURCE_LANGUAGE]?.strings ?? {};

  const strings: Record<string, Record<string, string>> = { [SOURCE_LANGUAGE]: english };
  const meta: Record<string, { name: string; nativeName: string; reviewed: boolean }> = {};
  const ethiopic: Record<string, string[]> = {};

  for (const [code, entry] of Object.entries(file.languages)) {
    meta[code] = {
      name: entry.name,
      nativeName: entry.nativeName,
      reviewed: entry.reviewed === true,
    };
    if (code === SOURCE_LANGUAGE) continue;
    if (!isOfferable(code, allowUnreviewed)) continue;
    strings[code] = { ...english, ...(entry.strings ?? {}) };

    // Absent here means the page keeps Gregorian for that language.
    if (showsEthiopicDates(code, allowUnreviewed)) {
      ethiopic[code] = entry.ethiopicMonths!;
    }
  }

  return { strings, meta, ethiopic };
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
    } else if (entry.reviewed === true && entry.ethiopicMonths && entry.ethiopicMonthsReviewed !== true) {
      warnings.push(
        `${entry.name} (${code}) is reviewed, but its Ethiopian month names are not, so it shows Gregorian dates. Check the month names and set "ethiopicMonthsReviewed": true.`,
      );
    } else if (entry.reviewed !== true) {
      warnings.push(
        `${entry.name} (${code}) is still a draft that no native speaker has checked, so it is not offered in production. Review it on a phone, then set "reviewed": true.`,
      );
    }
  }

  return warnings;
}
