import { describe, expect, it } from 'vitest';
import { validateUpload } from './uploads.js';

/**
 * NFR-3 - an upload is sniffed before anything else. A malformed file must be
 * refused quickly, never hang the process. file-type 19.x looped forever on an
 * ASF header whose sub-header size is zero (GHSA-5v7r-6r5c-r473), so one crafted
 * upload from any user, or any reporter through the module, froze the API.
 */
describe('hostile uploads', () => {
  const asfLoop = Buffer.concat([
    Buffer.from('3026B2758E66CF11A6D900AA0062CE6C', 'hex'), // ASF header object
    Buffer.alloc(8, 0),
    Buffer.alloc(4, 1),
    Buffer.alloc(2, 0),
    Buffer.from('A1DCAB8C47A9CF118EE400C00C205365', 'hex'), // a sub-header
    Buffer.alloc(8, 0), // size zero: the old parser never advanced
    Buffer.alloc(64, 0),
  ]);

  it('refuses a crafted ASF file promptly instead of looping', async () => {
    const started = Date.now();
    await expect(
      validateUpload({ originalname: 'movie.wmv', mimetype: 'video/x-ms-wmv', buffer: asfLoop }),
    ).rejects.toMatchObject({ status: 422 });
    expect(Date.now() - started).toBeLessThan(2000);
  }, 5000);

  it('refuses an executable renamed to an image', async () => {
    const exe = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(200, 1)]);
    await expect(
      validateUpload({ originalname: 'photo.png', mimetype: 'image/png', buffer: exe }),
    ).rejects.toMatchObject({ status: 422 });
  });
});
