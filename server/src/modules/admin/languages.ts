import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../prisma.js';
import { handler } from '../../lib/http.js';
import { conflict, notFound, unprocessable } from '../../lib/errors.js';
import { currentUser, requirePermission } from '../../middleware/auth.js';
import {
  SOURCE_LANGUAGE,
  availableLanguages,
  checkTranslation,
  cleanStrings,
  fileLanguages,
  isOfferableInProduction,
  isValidLanguageCode,
  languageWarnings,
  loadLanguages,
  showsEthiopicDatesInProduction,
  stringsChanged,
} from '../../domain/languages.js';
import { usesEthiopicCalendar } from '../../domain/ethiopic.js';
import { refreshLanguageOverlay } from './language-store.js';

/**
 * FR-12.12 - admins translating the embedded module and adding languages.
 *
 * Two rules matter more than the rest:
 *  - editing text clears `reviewed`. A native speaker checked the words that
 *    were there, not the ones typed since, so the language drops out of
 *    production until someone marks it reviewed again.
 *  - only the explicit review route sets `reviewed`; it records who did.
 */
export const languagesRouter = Router();

const manage = requirePermission('settings.manage');

function englishStrings(): Record<string, string> {
  return loadLanguages().languages[SOURCE_LANGUAGE]?.strings ?? {};
}

function describe(code: string) {
  const entry = loadLanguages().languages[code];
  if (!entry) return null;
  const source = englishStrings();
  const translated = Object.keys(cleanStrings(entry.strings ?? {})).filter((k) => k in source).length;
  return {
    code,
    name: entry.name,
    nativeName: entry.nativeName,
    reviewed: entry.reviewed === true,
    rtl: entry.rtl === true,
    translated,
    totalKeys: Object.keys(source).length,
    offeredInProduction: isOfferableInProduction(code),
    ethiopicDatesInProduction: showsEthiopicDatesInProduction(code),
    usesEthiopicCalendar: usesEthiopicCalendar(code),
    ethiopicMonths: entry.ethiopicMonths ?? null,
    ethiopicMonthsReviewed: entry.ethiopicMonthsReviewed === true,
    note: entry.note ?? null,
    /** Added by an admin; the JSON file does not know it. */
    custom: !(code in fileLanguages()),
  };
}

/** Which codes have a saved row, i.e. an admin has touched them. */
async function editedCodes(): Promise<Set<string>> {
  const rows = await prisma.moduleLanguage.findMany({ select: { code: true } });
  return new Set(rows.map((r) => r.code));
}

languagesRouter.get(
  '/module-languages',
  manage,
  handler(async (_req, res) => {
    const edited = await editedCodes();
    const languages = availableLanguages()
      .filter((l) => l.code !== SOURCE_LANGUAGE)
      .map((l) => ({ ...describe(l.code)!, edited: edited.has(l.code) }));
    res.json({
      languages,
      totalKeys: Object.keys(englishStrings()).length,
      warnings: languageWarnings(),
      previewHint:
        'Add ?lang=<code>&preview=1 to the module URL to review an unreviewed draft, ideally on a phone.',
    });
  }),
);

languagesRouter.get(
  '/module-languages/:code',
  manage,
  handler(async (req, res) => {
    const code = String(req.params.code);
    const base = describe(code);
    if (!base || code === SOURCE_LANGUAGE) throw notFound('That language does not exist.');
    const entry = loadLanguages().languages[code]!;
    res.json({
      ...base,
      edited: (await editedCodes()).has(code),
      strings: entry.strings ?? {},
      source: englishStrings(),
      problems: checkTranslation(englishStrings(), entry.strings ?? {}),
    });
  }),
);

const createSchema = z.object({
  code: z
    .string()
    .trim()
    .refine(isValidLanguageCode, 'Use a language code such as "ar" or "pt-BR".'),
  name: z.string().trim().min(1).max(80),
  nativeName: z.string().trim().min(1).max(80),
  rtl: z.boolean().optional(),
});

languagesRouter.post(
  '/module-languages',
  manage,
  handler(async (req, res) => {
    const body = createSchema.parse(req.body);
    if (body.code in loadLanguages().languages) {
      throw conflict(`A language with the code "${body.code}" already exists.`);
    }
    await prisma.moduleLanguage.create({
      data: {
        code: body.code,
        name: body.name,
        nativeName: body.nativeName,
        rtl: body.rtl ?? false,
        reviewed: false,
        strings: {},
        updatedById: currentUser(req).id,
      },
    });
    await refreshLanguageOverlay();
    res.status(201).json({ ...describe(body.code), edited: true });
  }),
);

const MONTHS = z.array(z.string().trim().min(1).max(40)).length(13);

const updateSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  nativeName: z.string().trim().min(1).max(80).optional(),
  rtl: z.boolean().optional(),
  note: z.string().trim().max(500).nullable().optional(),
  strings: z.record(z.string().max(2000)).optional(),
  ethiopicMonths: MONTHS.optional(),
});

languagesRouter.put(
  '/module-languages/:code',
  manage,
  handler(async (req, res) => {
    const code = String(req.params.code);
    const current = loadLanguages().languages[code];
    if (!current || code === SOURCE_LANGUAGE) throw notFound('That language does not exist.');
    const body = updateSchema.parse(req.body);

    if (body.ethiopicMonths && !usesEthiopicCalendar(code)) {
      throw unprocessable('Ethiopian month names apply to Amharic and Tigrinya only.');
    }

    let strings = current.strings ?? {};
    let textChanged = false;
    if (body.strings) {
      const problems = checkTranslation(englishStrings(), body.strings);
      if (problems.length) {
        throw unprocessable('Some translations need fixing before they can be saved.', { problems });
      }
      strings = cleanStrings(body.strings);
      textChanged = stringsChanged(current.strings ?? {}, strings);
    }
    const monthsChanged =
      body.ethiopicMonths !== undefined &&
      JSON.stringify(body.ethiopicMonths) !== JSON.stringify(current.ethiopicMonths ?? null);

    // Edited words have not been checked by anyone: drop the review.
    const reviewed = textChanged ? false : current.reviewed === true;
    const monthsReviewed = monthsChanged ? false : current.ethiopicMonthsReviewed === true;

    const data = {
      name: body.name ?? current.name,
      nativeName: body.nativeName ?? current.nativeName,
      rtl: body.rtl ?? current.rtl === true,
      note: body.note === undefined ? (current.note ?? null) : body.note,
      strings,
      ethiopicMonths: body.ethiopicMonths ?? current.ethiopicMonths ?? undefined,
      reviewed,
      ethiopicMonthsReviewed: monthsReviewed,
      // Clearing the review clears who gave it.
      ...(reviewed ? {} : { reviewedById: null, reviewedAt: null }),
      updatedById: currentUser(req).id,
    };
    await prisma.moduleLanguage.upsert({ where: { code }, create: { code, ...data }, update: data });
    await refreshLanguageOverlay();
    res.json({
      ...describe(code),
      edited: true,
      reviewCleared:
        (textChanged && current.reviewed === true) ||
        (monthsChanged && current.ethiopicMonthsReviewed === true),
    });
  }),
);

const reviewSchema = z.object({
  reviewed: z.boolean().optional(),
  ethiopicMonthsReviewed: z.boolean().optional(),
});

/**
 * The human step. It is a separate route, not a flag on the edit, so a save
 * can never mark itself as checked.
 */
languagesRouter.post(
  '/module-languages/:code/review',
  manage,
  handler(async (req, res) => {
    const code = String(req.params.code);
    const current = loadLanguages().languages[code];
    if (!current || code === SOURCE_LANGUAGE) throw notFound('That language does not exist.');
    const body = reviewSchema.parse(req.body);

    const strings = cleanStrings(current.strings ?? {});
    if (body.reviewed === true) {
      if (Object.keys(strings).length === 0) {
        throw unprocessable('There is no translated text to review yet.');
      }
      const problems = checkTranslation(englishStrings(), strings);
      if (problems.length) {
        throw unprocessable('Fix the placeholder problems before marking this reviewed.', { problems });
      }
    }
    if (body.ethiopicMonthsReviewed === true) {
      if (!usesEthiopicCalendar(code) || current.ethiopicMonths?.length !== 13) {
        throw unprocessable('There are no Ethiopian month names to review for this language.');
      }
    }

    const reviewed = body.reviewed ?? current.reviewed === true;
    const monthsReviewed = body.ethiopicMonthsReviewed ?? current.ethiopicMonthsReviewed === true;
    const data = {
      name: current.name,
      nativeName: current.nativeName,
      rtl: current.rtl === true,
      note: current.note ?? null,
      strings,
      ethiopicMonths: current.ethiopicMonths ?? undefined,
      reviewed,
      ethiopicMonthsReviewed: monthsReviewed,
      reviewedById: reviewed ? currentUser(req).id : null,
      reviewedAt: reviewed ? new Date() : null,
      updatedById: currentUser(req).id,
    };
    await prisma.moduleLanguage.upsert({ where: { code }, create: { code, ...data }, update: data });
    await refreshLanguageOverlay();
    res.json({ ...describe(code), edited: true });
  }),
);

/** Removes an added language, or resets an edited one to the file's draft. */
languagesRouter.delete(
  '/module-languages/:code',
  manage,
  handler(async (req, res) => {
    const code = String(req.params.code);
    const stored = await prisma.moduleLanguage.findUnique({ where: { code } });
    if (!stored || code === SOURCE_LANGUAGE) throw notFound('That language has no saved edits.');
    await prisma.moduleLanguage.delete({ where: { code } });
    await refreshLanguageOverlay();
    res.status(204).end();
  }),
);
