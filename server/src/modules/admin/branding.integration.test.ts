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
