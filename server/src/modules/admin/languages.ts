import { nextStamps } from './review-stamps.js';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../prisma.js';
import { handler } from '../../lib/http.js';
import { conflict, notFound, unprocessable } from '../../lib/errors.js';
import { currentUser, requirePermission } from '../../middleware/auth.js';
import {
  ETHIOPIC_MONTH_COUNT,
  ETHIOPIC_MONTH_REFERENCE,
  GREGORIAN_MONTH_COUNT,
  GREGORIAN_MONTH_REFERENCE,
  SOURCE_LANGUAGE,
  availableLanguages,
  calendarOf,
  isCompleteMonthList,
  checkTranslation,
  cleanStrings,
  fileLanguages,
  isOfferableInProduction,
  isValidLanguageCode,
  languageWarnings,
  loadLanguages,
  showsEthiopicDatesInProduction,
  showsGregorianMonthNamesInProduction,
  stringsChanged,
} from '../../domain/languages.js';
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
    /** The calendar this language's dates use (the default for the language unless set). */
    calendar: calendarOf(code, entry),
    calendarIsDefault: entry.calendar === undefined,
    ethiopicMonths: entry.ethiopicMonths ?? null,
    ethiopicMonthsReviewed: entry.ethiopicMonthsReviewed === true,
    gregorianMonths: entry.gregorianMonths ?? null,
    gregorianMonthsReviewed: entry.gregorianMonthsReviewed === true,
    gregorianNamesInProduction: showsGregorianMonthNamesInProduction(code),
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

/** FR-8.6 - who checked the interface text and the calendar, and when, by language. */
async function reviewers(codes: string[]) {
  const rows = await prisma.moduleLanguage.findMany({
    where: { code: { in: codes } },
    select: {
      code: true,
      reviewedById: true,
      reviewedAt: true,
      calendarReviewedById: true,
      calendarReviewedAt: true,
    },
  });
  const ids = [...new Set(rows.flatMap((r) => [r.reviewedById, r.calendarReviewedById]).filter((x): x is string => !!x))];
  const users = ids.length
    ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })
    : [];
  const name = (id: string | null) => (id ? (users.find((u) => u.id === id)?.name ?? 'Unknown user') : null);
  return new Map(
    rows.map((r) => [
      r.code,
      {
        interface: r.reviewedAt ? { by: name(r.reviewedById), at: r.reviewedAt } : null,
        calendar: r.calendarReviewedAt ? { by: name(r.calendarReviewedById), at: r.calendarReviewedAt } : null,
      },
    ]),
  );
}

languagesRouter.get(
  '/module-languages',
  manage,
  handler(async (_req, res) => {
    const edited = await editedCodes();
    const listed = availableLanguages().filter((l) => l.code !== SOURCE_LANGUAGE);
    const who = await reviewers(listed.map((l) => l.code));
    const languages = listed.map((l) => ({
      ...describe(l.code)!,
      edited: edited.has(l.code),
      reviewers: who.get(l.code) ?? { interface: null, calendar: null },
    }));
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
      reviewers: (await reviewers([code])).get(code) ?? { interface: null, calendar: null },
      strings: entry.strings ?? {},
      source: englishStrings(),
      /** English names beside each month box. A reference for the translator, not a translation. */
      reference: {
        gregorianMonths: [...GREGORIAN_MONTH_REFERENCE],
        ethiopicMonths: [...ETHIOPIC_MONTH_REFERENCE],
      },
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

const ETHIOPIC_MONTHS = z.array(z.string().trim().min(1).max(40)).length(ETHIOPIC_MONTH_COUNT);
const GREGORIAN_MONTHS = z.array(z.string().trim().min(1).max(40)).length(GREGORIAN_MONTH_COUNT);

const updateSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  nativeName: z.string().trim().min(1).max(80).optional(),
  rtl: z.boolean().optional(),
  note: z.string().trim().max(500).nullable().optional(),
  strings: z.record(z.string().max(2000)).optional(),
  ethiopicMonths: ETHIOPIC_MONTHS.optional(),
  /** Which calendar dates are shown in; any language may be set either way. */
  calendar: z.enum(['gregorian', 'ethiopic']).optional(),
  gregorianMonths: GREGORIAN_MONTHS.optional(),
});

languagesRouter.put(
  '/module-languages/:code',
  manage,
  handler(async (req, res) => {
    const code = String(req.params.code);
    const current = loadLanguages().languages[code];
    if (!current || code === SOURCE_LANGUAGE) throw notFound('That language does not exist.');
    const body = updateSchema.parse(req.body);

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

    const gregorianChanged =
      body.gregorianMonths !== undefined &&
      JSON.stringify(body.gregorianMonths) !== JSON.stringify(current.gregorianMonths ?? null);

    // Edited words have not been checked by anyone: drop the review.
    const reviewed = textChanged ? false : current.reviewed === true;
    const monthsReviewed = monthsChanged ? false : current.ethiopicMonthsReviewed === true;
    const gregorianReviewed = gregorianChanged ? false : current.gregorianMonthsReviewed === true;

    const data = {
      name: body.name ?? current.name,
      nativeName: body.nativeName ?? current.nativeName,
      rtl: body.rtl ?? current.rtl === true,
      note: body.note === undefined ? (current.note ?? null) : body.note,
      strings,
      ethiopicMonths: body.ethiopicMonths ?? current.ethiopicMonths ?? undefined,
      calendar: body.calendar ?? current.calendar ?? null,
      gregorianMonths: body.gregorianMonths ?? current.gregorianMonths ?? undefined,
      reviewed,
      ethiopicMonthsReviewed: monthsReviewed,
      gregorianMonthsReviewed: gregorianReviewed,
      // Clearing a review clears who gave it, for the interface and the calendar separately.
      ...(reviewed ? {} : { reviewedById: null, reviewedAt: null }),
      ...(monthsReviewed || gregorianReviewed
        ? {}
        : { calendarReviewedById: null, calendarReviewedAt: null }),
      updatedById: currentUser(req).id,
    };
    await prisma.moduleLanguage.upsert({ where: { code }, create: { code, ...data }, update: data });
    await refreshLanguageOverlay();
    res.json({
      ...describe(code),
      edited: true,
      reviewers: (await reviewers([code])).get(code),
      reviewCleared:
        (textChanged && current.reviewed === true) ||
        (monthsChanged && current.ethiopicMonthsReviewed === true) ||
        (gregorianChanged && current.gregorianMonthsReviewed === true),
    });
  }),
);

const reviewSchema = z.object({
  reviewed: z.boolean().optional(),
  ethiopicMonthsReviewed: z.boolean().optional(),
  gregorianMonthsReviewed: z.boolean().optional(),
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
      if (!isCompleteMonthList(current.ethiopicMonths, ETHIOPIC_MONTH_COUNT)) {
        throw unprocessable('Fill in all thirteen Ethiopian month names before marking them reviewed.');
      }
    }
    if (body.gregorianMonthsReviewed === true) {
      if (!isCompleteMonthList(current.gregorianMonths, GREGORIAN_MONTH_COUNT)) {
        throw unprocessable('Fill in all twelve Gregorian month names before marking them reviewed.');
      }
    }

    const reviewed = body.reviewed ?? current.reviewed === true;
    const monthsReviewed = body.ethiopicMonthsReviewed ?? current.ethiopicMonthsReviewed === true;
    const gregorianReviewed = body.gregorianMonthsReviewed ?? current.gregorianMonthsReviewed === true;

    // FR-8.6 - the interface reviewer and the calendar reviewer are recorded apart; ticking
    // one never rewrites the other's name or time.
    const row = await prisma.moduleLanguage.findUnique({ where: { code } });
    const stamps = nextStamps(
      {
        reviewed: current.reviewed === true,
        calendarReviewed:
          current.ethiopicMonthsReviewed === true || current.gregorianMonthsReviewed === true,
        interfaceStamp: { by: row?.reviewedById ?? null, at: row?.reviewedAt ?? null },
        calendarStamp: { by: row?.calendarReviewedById ?? null, at: row?.calendarReviewedAt ?? null },
      },
      { reviewed, calendarReviewed: monthsReviewed || gregorianReviewed },
      currentUser(req).id,
      new Date(),
    );
    const data = {
      name: current.name,
      nativeName: current.nativeName,
      rtl: current.rtl === true,
      note: current.note ?? null,
      strings,
      ethiopicMonths: current.ethiopicMonths ?? undefined,
      calendar: current.calendar ?? null,
      gregorianMonths: current.gregorianMonths ?? undefined,
      reviewed,
      ethiopicMonthsReviewed: monthsReviewed,
      gregorianMonthsReviewed: gregorianReviewed,
      reviewedById: stamps.interfaceStamp.by,
      reviewedAt: stamps.interfaceStamp.at,
      calendarReviewedById: stamps.calendarStamp.by,
      calendarReviewedAt: stamps.calendarStamp.at,
      updatedById: currentUser(req).id,
    };
    await prisma.moduleLanguage.upsert({ where: { code }, create: { code, ...data }, update: data });
    await refreshLanguageOverlay();
    res.json({ ...describe(code), edited: true, reviewers: (await reviewers([code])).get(code) });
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
