import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../prisma.js';
import { api, makeApplication, makeIntegration, makeUser, signIn } from '../../test/factories.js';
import { refreshLanguageOverlay } from './language-store.js';

/**
 * Q17 / FR-8.6 - every language can have translated month names and chooses its
 * calendar; each list is reviewed on its own.
 */

beforeEach(async () => {
  await refreshLanguageOverlay();
});

const admin = async () => signIn(await makeUser({ role: 'admin' }));
const twelve = Array.from({ length: 12 }, (_, i) => `G${i + 1}`);
const thirteen = Array.from({ length: 13 }, (_, i) => `E${i + 1}`);

describe('calendar translation for every language', () => {
  it('lets Oromo have both Gregorian and Ethiopian names and the choice of calendar', async () => {
    const a = await admin();
    const res = await a
      .put('/api/admin/module-languages/om')
      .send({ gregorianMonths: twelve, ethiopicMonths: thirteen, calendar: 'ethiopic' })
      .expect(200);
    expect(res.body).toMatchObject({
      calendar: 'ethiopic',
      calendarIsDefault: false,
      gregorianMonths: twelve,
      ethiopicMonths: thirteen,
      gregorianMonthsReviewed: false,
      ethiopicMonthsReviewed: false,
    });
  });

  it('keeps the old defaults until someone chooses: Amharic Ethiopian, Somali Gregorian', async () => {
    const a = await admin();
    const list = await a.get('/api/admin/module-languages').expect(200);
    const by = (code: string) => list.body.languages.find((l: { code: string }) => l.code === code);
    expect(by('am')).toMatchObject({ calendar: 'ethiopic', calendarIsDefault: true });
    expect(by('so')).toMatchObject({ calendar: 'gregorian', calendarIsDefault: true });
  });

  it('works for a language an admin adds, and the translator gets English reference names', async () => {
    const a = await admin();
    await a.post('/api/admin/module-languages').send({ code: 'ar', name: 'Arabic', nativeName: 'العربية' }).expect(201);
    await a.put('/api/admin/module-languages/ar').send({ gregorianMonths: twelve }).expect(200);

    const detail = await a.get('/api/admin/module-languages/ar').expect(200);
    expect(detail.body.gregorianMonths).toEqual(twelve);
    expect(detail.body.reference.gregorianMonths).toHaveLength(12);
    expect(detail.body.reference.gregorianMonths[0]).toBe('January');
    expect(detail.body.reference.ethiopicMonths).toHaveLength(13);
    expect(detail.body.reference.ethiopicMonths[12]).toBe('Pagume');
  });

  it('refuses the wrong number of names and a calendar that does not exist', async () => {
    const a = await admin();
    await a.put('/api/admin/module-languages/om').send({ gregorianMonths: twelve.slice(1) }).expect(422);
    await a.put('/api/admin/module-languages/om').send({ ethiopicMonths: twelve }).expect(422);
    await a.put('/api/admin/module-languages/om').send({ gregorianMonths: [...twelve.slice(1), ''] }).expect(422);
    await a.put('/api/admin/module-languages/om').send({ calendar: 'martian' }).expect(422);
  });
});

describe('the review of each list', () => {
  it('needs a complete list before it can be marked reviewed', async () => {
    const a = await admin();
    await a.post('/api/admin/module-languages/om/review').send({ gregorianMonthsReviewed: true }).expect(422);
    await a.post('/api/admin/module-languages/om/review').send({ ethiopicMonthsReviewed: true }).expect(422);

    await a.put('/api/admin/module-languages/om').send({ gregorianMonths: twelve }).expect(200);
    const ok = await a.post('/api/admin/module-languages/om/review').send({ gregorianMonthsReviewed: true }).expect(200);
    expect(ok.body.gregorianMonthsReviewed).toBe(true);
    expect(ok.body.ethiopicMonthsReviewed).toBe(false);
  });

  it('editing one list clears only its own review', async () => {
    const a = await admin();
    await a.put('/api/admin/module-languages/om').send({ gregorianMonths: twelve, ethiopicMonths: thirteen }).expect(200);
    await a
      .post('/api/admin/module-languages/om/review')
      .send({ gregorianMonthsReviewed: true, ethiopicMonthsReviewed: true })
      .expect(200);

    const edited = await a
      .put('/api/admin/module-languages/om')
      .send({ gregorianMonths: [...twelve.slice(0, 11), 'changed'] })
      .expect(200);
    expect(edited.body).toMatchObject({
      gregorianMonthsReviewed: false,
      ethiopicMonthsReviewed: true,
      reviewCleared: true,
    });

    // Saving the same names again does not un-review anything.
    await a.post('/api/admin/module-languages/om/review').send({ gregorianMonthsReviewed: true }).expect(200);
    const same = await a
      .put('/api/admin/module-languages/om')
      .send({ gregorianMonths: [...twelve.slice(0, 11), 'changed'] })
      .expect(200);
    expect(same.body.gregorianMonthsReviewed).toBe(true);
  });

  it('a plain save can never mark a list reviewed', async () => {
    const a = await admin();
    await a
      .put('/api/admin/module-languages/om')
      .send({ gregorianMonths: twelve, gregorianMonthsReviewed: true, ethiopicMonthsReviewed: true })
      .expect(200);
    const row = await prisma.moduleLanguage.findUnique({ where: { code: 'om' } });
    expect(row?.gregorianMonthsReviewed).toBe(false);
    expect(row?.ethiopicMonthsReviewed).toBe(false);
  });

  it('only an admin can change any of it', async () => {
    const dev = await signIn(await makeUser({ role: 'dev' }));
    await dev.put('/api/admin/module-languages/om').send({ gregorianMonths: twelve }).expect(403);
    await dev.post('/api/admin/module-languages/om/review').send({ gregorianMonthsReviewed: true }).expect(403);
  });
});

describe('the module page', () => {
  it('ships translated month names only for the languages cleared to use them', async () => {
    const a = await admin();
    const app = await makeApplication('Embedded');
    const { publicKey } = await makeIntegration(app, { allowedOrigins: ['https://app.example.com'] });

    await a.put('/api/admin/module-languages/so').send({ gregorianMonths: twelve }).expect(200);
    await a
      .put('/api/admin/module-languages/om')
      .send({ calendar: 'ethiopic', ethiopicMonths: thirteen })
      .expect(200);

    const page = await api().get(`/api/embed/module?key=${publicKey}&lang=so&preview=1`).expect(200);
    expect(page.text).toContain('var GREGORIAN = {"so":["G1","G2"');
    expect(page.text).toContain('"om":["E1","E2"'); // Oromo now shows Ethiopian dates
    expect(page.text).not.toContain('"am":["E1"'); // Amharic keeps its own, unrelated names
  });
});
