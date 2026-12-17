import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../prisma.js';
import { api, makeApplication, makeIntegration, makeUser, signIn } from '../../test/factories.js';
import { refreshLanguageOverlay } from './language-store.js';
import { loadLanguages } from '../../domain/languages.js';

/**
 * FR-12.12 - admins translating the module. The rules worth testing against a
 * real database are the ones that must not slip: who may edit, that an edit
 * un-reviews a language, and that a save can never mark itself reviewed.
 */

// The overlay is process memory; the suite truncates the table between tests.
beforeEach(async () => {
  await refreshLanguageOverlay();
});

async function admin() {
  return signIn(await makeUser({ role: 'admin' }));
}

const english = () => loadLanguages().languages.en!.strings;

describe('who may manage languages', () => {
  it('refuses a developer and a reporter', async () => {
    for (const role of ['dev', 'user'] as const) {
      const agent = await signIn(await makeUser({ role }));
      await agent.get('/api/admin/module-languages').expect(403);
      await agent
        .post('/api/admin/module-languages')
        .send({ code: 'ar', name: 'Arabic', nativeName: 'العربية' })
        .expect(403);
    }
  });

  it('refuses an anonymous caller', async () => {
    await api().get('/api/admin/module-languages').expect(401);
  });
});

describe('adding a language', () => {
  it('creates an empty, unreviewed language that is not offered', async () => {
    const a = await admin();
    const res = await a
      .post('/api/admin/module-languages')
      .send({ code: 'ar', name: 'Arabic', nativeName: 'العربية', rtl: true })
      .expect(201);
    expect(res.body).toMatchObject({
      code: 'ar',
      reviewed: false,
      rtl: true,
      translated: 0,
      offeredInProduction: false,
      custom: true,
    });
  });

  it('rejects English, a taken code and a malformed code', async () => {
    const a = await admin();
    const body = { name: 'X', nativeName: 'X' };
    await a.post('/api/admin/module-languages').send({ ...body, code: 'en' }).expect(422);
    await a.post('/api/admin/module-languages').send({ ...body, code: '../x' }).expect(422);
    await a.post('/api/admin/module-languages').send({ ...body, code: 'am' }).expect(409);
  });
});

describe('editing translations', () => {
  it('saves text, ignores blanks, and keeps the language unreviewed', async () => {
    const a = await admin();
    await a
      .post('/api/admin/module-languages')
      .send({ code: 'ar', name: 'Arabic', nativeName: 'العربية' })
      .expect(201);

    const res = await a
      .put('/api/admin/module-languages/ar')
      .send({ strings: { reportProblem: 'أبلغ عن مشكلة', cancel: '   ' } })
      .expect(200);
    expect(res.body.translated).toBe(1);

    const detail = await a.get('/api/admin/module-languages/ar').expect(200);
    expect(detail.body.strings).toEqual({ reportProblem: 'أبلغ عن مشكلة' });
    expect(detail.body.source.reportProblem).toBe(english().reportProblem);
  });

  it('rejects a key English does not have, and altered placeholders', async () => {
    const a = await admin();
    await a
      .post('/api/admin/module-languages')
      .send({ code: 'ar', name: 'Arabic', nativeName: 'العربية' });

    const unknown = await a
      .put('/api/admin/module-languages/ar')
      .send({ strings: { notAKey: 'x' } })
      .expect(422);
    expect(unknown.body.error.details.problems[0].key).toBe('notAKey');

    // fileTooLarge carries {name} and {mb} in English.
    const broken = await a
      .put('/api/admin/module-languages/ar')
      .send({ strings: { fileTooLarge: 'too large' } })
      .expect(422);
    expect(broken.body.error.details.problems[0].key).toBe('fileTooLarge');
  });

  it('refuses to edit English', async () => {
    const a = await admin();
    await a.put('/api/admin/module-languages/en').send({ strings: {} }).expect(404);
  });

  it('accepts Ethiopian month names for any language, and exactly thirteen', async () => {
    const a = await admin();
    await a
      .post('/api/admin/module-languages')
      .send({ code: 'ar', name: 'Arabic', nativeName: 'العربية' });
    const months = Array.from({ length: 13 }, (_, i) => `M${i + 1}`);
    await a.put('/api/admin/module-languages/ar').send({ ethiopicMonths: months }).expect(200);
    await a.put('/api/admin/module-languages/om').send({ ethiopicMonths: months }).expect(200);
    await a.put('/api/admin/module-languages/am').send({ ethiopicMonths: months.slice(1) }).expect(422);
    await a.put('/api/admin/module-languages/am').send({ ethiopicMonths: months }).expect(200);
  });
});

describe('the review gate', () => {
  async function translated() {
    const a = await admin();
    await a
      .post('/api/admin/module-languages')
      .send({ code: 'ar', name: 'Arabic', nativeName: 'العربية' });
    await a
      .put('/api/admin/module-languages/ar')
      .send({ strings: { reportProblem: 'أبلغ عن مشكلة' } })
      .expect(200);
    return a;
  }

  it('a save can never mark a language reviewed', async () => {
    const a = await translated();
    await a
      .put('/api/admin/module-languages/ar')
      .send({ strings: { reportProblem: 'أبلغ' }, reviewed: true })
      .expect(200);
    const row = await prisma.moduleLanguage.findUnique({ where: { code: 'ar' } });
    expect(row?.reviewed).toBe(false);
  });

  it('review records who did it, and offers the language in production', async () => {
    const a = await translated();
    const res = await a.post('/api/admin/module-languages/ar/review').send({ reviewed: true }).expect(200);
    expect(res.body).toMatchObject({ reviewed: true, offeredInProduction: true });
    const row = await prisma.moduleLanguage.findUnique({ where: { code: 'ar' } });
    expect(row?.reviewedById).toBe(a.user.id);
    expect(row?.reviewedAt).not.toBeNull();
  });

  it('editing the text afterwards un-reviews it', async () => {
    const a = await translated();
    await a.post('/api/admin/module-languages/ar/review').send({ reviewed: true }).expect(200);

    const res = await a
      .put('/api/admin/module-languages/ar')
      .send({ strings: { reportProblem: 'نص جديد' } })
      .expect(200);
    expect(res.body).toMatchObject({ reviewed: false, reviewCleared: true, offeredInProduction: false });
    const row = await prisma.moduleLanguage.findUnique({ where: { code: 'ar' } });
    expect(row?.reviewedById).toBeNull();
  });

  it('re-saving identical text keeps the review', async () => {
    const a = await translated();
    await a.post('/api/admin/module-languages/ar/review').send({ reviewed: true }).expect(200);
    const res = await a
      .put('/api/admin/module-languages/ar')
      .send({ name: 'Arabic (Modern Standard)', strings: { reportProblem: 'أبلغ عن مشكلة' } })
      .expect(200);
    expect(res.body.reviewed).toBe(true);
  });

  it('will not mark an empty language reviewed', async () => {
    const a = await admin();
    await a
      .post('/api/admin/module-languages')
      .send({ code: 'ar', name: 'Arabic', nativeName: 'العربية' });
    await a.post('/api/admin/module-languages/ar/review').send({ reviewed: true }).expect(422);
  });

  it('changing Amharic month names clears only the month review', async () => {
    const a = await admin();
    const months = Array.from({ length: 13 }, (_, i) => `M${i + 1}`);
    await a.put('/api/admin/module-languages/am').send({ ethiopicMonths: months }).expect(200);
    await a
      .post('/api/admin/module-languages/am/review')
      .send({ reviewed: true, ethiopicMonthsReviewed: true })
      .expect(200);

    const res = await a
      .put('/api/admin/module-languages/am')
      .send({ ethiopicMonths: [...months.slice(0, 12), 'Changed'] })
      .expect(200);
    expect(res.body).toMatchObject({ reviewed: true, ethiopicMonthsReviewed: false });
  });
});

describe('removing and resetting', () => {
  it('deletes an added language and resets an edited file language to its draft', async () => {
    const a = await admin();
    await a
      .post('/api/admin/module-languages')
      .send({ code: 'ar', name: 'Arabic', nativeName: 'العربية' });
    await a.delete('/api/admin/module-languages/ar').expect(204);
    await a.get('/api/admin/module-languages/ar').expect(404);

    const before = (await a.get('/api/admin/module-languages/am')).body.strings.reportProblem;
    await a.put('/api/admin/module-languages/am').send({ strings: { reportProblem: 'changed' } }).expect(200);
    await a.delete('/api/admin/module-languages/am').expect(204);
    const after = (await a.get('/api/admin/module-languages/am')).body.strings.reportProblem;
    expect(after).toBe(before);
  });

  it('has nothing to delete for an untouched file language', async () => {
    const a = await admin();
    await a.delete('/api/admin/module-languages/am').expect(404);
  });
});

describe('the module page', () => {
  it('serves an added language, right-to-left, when previewed', async () => {
    const a = await admin();
    const application = await makeApplication('Embedded');
    const { publicKey } = await makeIntegration(application, {
      allowedOrigins: ['https://app.example.com'],
    });
    await a
      .post('/api/admin/module-languages')
      .send({ code: 'ar', name: 'Arabic', nativeName: 'العربية', rtl: true });
    await a.put('/api/admin/module-languages/ar').send({ strings: { reportProblem: 'أبلغ عن مشكلة' } });

    const preview = await api().get(`/api/embed/module?key=${publicKey}&lang=ar&preview=1`).expect(200);
    expect(preview.text).toContain('أبلغ عن مشكلة');
    expect(preview.text).toContain('dir="rtl"');
    expect(preview.headers['content-language']).toBe('ar');
  });
});

describe('FR-8.6 - the interface reviewer and the calendar reviewer are kept apart', () => {
  it('reviewing only the month names leaves the interface reviewer and time alone', async () => {
    const a = await admin();
    await a.post('/api/admin/module-languages').send({ code: 'ar', name: 'Arabic', nativeName: 'العربية' });
    await a.put('/api/admin/module-languages/ar').send({ strings: { reportProblem: 'أبلغ عن مشكلة' } }).expect(200);
    await a.put('/api/admin/module-languages/ar').send({ ethiopicMonths: Array.from({ length: 13 }, (_, i) => `M${i + 1}`) }).expect(200);
    await a.post('/api/admin/module-languages/ar/review').send({ reviewed: true }).expect(200);
    const first = await prisma.moduleLanguage.findUniqueOrThrow({ where: { code: 'ar' } });

    const b = await admin();
    const res = await b.post('/api/admin/module-languages/ar/review').send({ ethiopicMonthsReviewed: true }).expect(200);
    const row = await prisma.moduleLanguage.findUniqueOrThrow({ where: { code: 'ar' } });
    expect(row.reviewedById).toBe(a.user.id);
    expect(row.reviewedAt).toEqual(first.reviewedAt);
    expect(row.calendarReviewedById).toBe(b.user.id);
    expect(row.calendarReviewedAt).not.toBeNull();
    expect(res.body.reviewers.interface.by).toBe(a.user.name);
    expect(res.body.reviewers.calendar.by).toBe(b.user.name);

    // withdrawing the calendar review clears only the calendar reviewer
    await b.post('/api/admin/module-languages/ar/review').send({ ethiopicMonthsReviewed: false }).expect(200);
    const after = await prisma.moduleLanguage.findUniqueOrThrow({ where: { code: 'ar' } });
    expect(after.reviewedById).toBe(a.user.id);
    expect(after.calendarReviewedById).toBeNull();
    const list = await b.get('/api/admin/module-languages').expect(200);
    expect(list.body.languages.find((l: { code: string }) => l.code === 'ar').reviewers.interface.by).toBe(a.user.name);
  });

  it('reviewing only the months does not mark the interface reviewed or stamp it', async () => {
    const a = await admin();
    await a.post('/api/admin/module-languages').send({ code: 'ar', name: 'Arabic', nativeName: 'العربية' });
    await a.put('/api/admin/module-languages/ar').send({ ethiopicMonths: Array.from({ length: 13 }, (_, i) => `M${i + 1}`) }).expect(200);
    await a.post('/api/admin/module-languages/ar/review').send({ ethiopicMonthsReviewed: true }).expect(200);
    const row = await prisma.moduleLanguage.findUniqueOrThrow({ where: { code: 'ar' } });
    expect(row.reviewed).toBe(false);
    expect(row.reviewedById).toBeNull();
    expect(row.calendarReviewedById).toBe(a.user.id);
  });
});
