import { describe, expect, it } from 'vitest';
import { api, makeUser, signIn } from '../../test/factories.js';

/** The product name and logo: anyone signed in reads, only admins change. */

// A 1x1 PNG.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

describe('branding', () => {
  it('reads as the default for a signed-in user, and not at all when anonymous', async () => {
    const user = await signIn(await makeUser({ role: 'user' }));
    const res = await user.get('/api/branding').expect(200);
    expect(res.body).toMatchObject({ productName: 'Issue Tracker', hasLogo: false });
    await user.get('/api/branding/logo').expect(404);
    await api().get('/api/branding').expect(401);
    await api().get('/api/branding/logo').expect(401);
  });

  it('refuses a developer and a reporter changing it', async () => {
    for (const role of ['dev', 'user'] as const) {
      const a = await signIn(await makeUser({ role }));
      await a.put('/api/admin/branding').send({ productName: 'X' }).expect(403);
      await a.post('/api/admin/branding/logo').attach('photo', PNG, 'logo.png').expect(403);
      await a.delete('/api/admin/branding/logo').expect(403);
    }
  });

  it('lets an admin rename the product, rejecting blanks and long names', async () => {
    const a = await signIn(await makeUser({ role: 'admin' }));
    await a.put('/api/admin/branding').send({ productName: '   ' }).expect(422);
    await a.put('/api/admin/branding').send({ productName: 'x'.repeat(41) }).expect(422);
    const res = await a.put('/api/admin/branding').send({ productName: ' Lersha Support ' }).expect(200);
    expect(res.body.productName).toBe('Lersha Support');
  });

  it('stores a real image, serves it to a signed-in user, and removes it', async () => {
    const a = await signIn(await makeUser({ role: 'admin' }));
    const reader = await signIn(await makeUser({ role: 'user' }));
    const up = await a.post('/api/admin/branding/logo').attach('photo', PNG, 'logo.png').expect(201);
    expect(up.body.hasLogo).toBe(true);

    const img = await reader.get('/api/branding/logo').expect(200);
    expect(img.headers['content-type']).toBe('image/png');
    expect(img.headers['x-content-type-options']).toBe('nosniff');

    await a.delete('/api/admin/branding/logo').expect(200);
    await reader.get('/api/branding/logo').expect(404);
  });

  it('refuses SVG, and a file whose bytes are not an image whatever its name', async () => {
    const a = await signIn(await makeUser({ role: 'admin' }));
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    await a.post('/api/admin/branding/logo').attach('photo', svg, 'logo.svg').expect(422);
    await a.post('/api/admin/branding/logo').attach('photo', svg, 'logo.png').expect(422);
    const state = await a.get('/api/branding').expect(200);
    expect(state.body.hasLogo).toBe(false);
  });
});

describe('brand colours', () => {
  it('defaults, then stores a valid pair and reports them', async () => {
    const a = await signIn(await makeUser({ role: 'admin' }));
    const before = await a.get('/api/branding').expect(200);
    expect(before.body).toMatchObject({
      primaryColor: '#171717',
      secondaryColor: '#4f46e5',
      customColors: false,
    });
    const res = await a
      .put('/api/admin/branding')
      .send({ primaryColor: '#0F766E', secondaryColor: '#1d4ed8' })
      .expect(200);
    expect(res.body).toMatchObject({
      primaryColor: '#0f766e',
      secondaryColor: '#1d4ed8',
      customColors: true,
    });
  });

  it('refuses colours that would be unreadable, naming the field', async () => {
    const a = await signIn(await makeUser({ role: 'admin' }));
    const res = await a
      .put('/api/admin/branding')
      .send({ primaryColor: '#ffeb3b', secondaryColor: '#16a34a' })
      .expect(422);
    expect(Object.keys(res.body.error.details.fieldErrors).sort()).toEqual([
      'primaryColor',
      'secondaryColor',
    ]);
  });

  it('refuses anything that is not six-digit hex, including CSS injection', async () => {
    const a = await signIn(await makeUser({ role: 'admin' }));
    for (const bad of ['red', '#fff', '#000;background:url(x)', 'var(--x)']) {
      await a.put('/api/admin/branding').send({ primaryColor: bad }).expect(422);
    }
  });

  it('resets to the defaults with null, and leaves the name alone on a colour-only save', async () => {
    const a = await signIn(await makeUser({ role: 'admin' }));
    await a.put('/api/admin/branding').send({ productName: 'Acme', primaryColor: '#0f766e' }).expect(200);
    const kept = await a.put('/api/admin/branding').send({ secondaryColor: '#1d4ed8' }).expect(200);
    expect(kept.body.productName).toBe('Acme');
    const reset = await a
      .put('/api/admin/branding')
      .send({ primaryColor: null, secondaryColor: null })
      .expect(200);
    expect(reset.body).toMatchObject({ primaryColor: '#171717', customColors: false });
  });
});
