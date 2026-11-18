import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { prisma } from '../../prisma.js';
import { env } from '../../env.js';
import { api, makeUser, signIn } from '../../test/factories.js';

/** FR-10.1 / GAP-13 - the profile photo. */

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});

function png(side: number, random = false): Buffer {
  const crc32 = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const b of buf) c = CRC[(c ^ b) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td), 0);
    return Buffer.concat([len, td, crc]);
  };

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(side, 0);
  ihdr.writeUInt32BE(side, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;

  const stride = side * 3;
  const raw = Buffer.alloc((stride + 1) * side);
  if (random) {
    // Incompressible, so the byte count reflects the pixel count.
    for (let y = 0; y < side; y += 1) {
      crypto.randomFillSync(raw, y * (stride + 1) + 1, stride);
    }
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: random ? 0 : 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const upload = (agent: Awaited<ReturnType<typeof signIn>>, body: Buffer, name = 'me.png') =>
  api()
    .post('/api/auth/profile/photo')
    .set('Cookie', agent.cookie)
    .attach('photo', body, name);

describe('uploading', () => {
  it('stores the photo on the private disk and records the path', async () => {
    const agent = await signIn(await makeUser({ role: 'user' }));
    const response = await upload(agent, png(64)).expect(201);

    const stored = response.body.user.profilePhoto as string;
    expect(stored).toMatch(/^avatars\//);
    expect(fs.existsSync(path.join(env.storageRoot, stored))).toBe(true);

    const row = await prisma.user.findUniqueOrThrow({ where: { id: agent.user.id } });
    expect(row.profilePhoto).toBe(stored);
  });

  it('refuses anything that is not an image', async () => {
    const agent = await signIn(await makeUser({ role: 'user' }));
    const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(200, 0x20)]);
    const response = await upload(agent, pdf, 'doc.pdf').expect(422);
    expect(response.body.error.message).toMatch(/has to be an image/i);
  });

  /** GAP-10 - the bytes decide, never the declared type or the extension. */
  it('refuses an executable renamed to .png', async () => {
    const agent = await signIn(await makeUser({ role: 'user' }));
    const exe = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(400, 0)]);
    await upload(agent, exe, 'avatar.png').expect(422);
  });

  it('refuses an image over the 2 MB limit, and says so accurately', async () => {
    const agent = await signIn(await makeUser({ role: 'user' }));
    const big = png(1200, true);
    expect(big.byteLength).toBeGreaterThan(2 * 1024 * 1024);

    const response = await upload(agent, big, 'big.png').expect(422);
    // The attachment route allows 50 MB; quoting that here would mislead.
    expect(response.body.error.message).toMatch(/profile photo/i);
    expect(response.body.error.message).not.toMatch(/50 MB/);
  });

  it('asks for a file when none was sent', async () => {
    const agent = await signIn(await makeUser({ role: 'user' }));
    await api().post('/api/auth/profile/photo').set('Cookie', agent.cookie).expect(400);
  });

  it('replaces the previous photo and deletes the file it replaced', async () => {
    const agent = await signIn(await makeUser({ role: 'user' }));
    const first = (await upload(agent, png(64)).expect(201)).body.user.profilePhoto as string;
    const second = (await upload(agent, png(80)).expect(201)).body.user.profilePhoto as string;

    expect(second).not.toBe(first);
    expect(fs.existsSync(path.join(env.storageRoot, first))).toBe(false);
    expect(fs.existsSync(path.join(env.storageRoot, second))).toBe(true);
  });
});

describe('serving (NFR-3)', () => {
  it('serves it to a signed-in user and refuses an anonymous one', async () => {
    const owner = await makeUser({ role: 'user' });
    const agent = await signIn(owner);
    await upload(agent, png(64)).expect(201);

    const served = await agent.get(`/api/auth/users/${owner.id}/photo`).expect(200);
    expect(served.headers['content-type']).toBe('image/png');
    expect(served.headers['x-content-type-options']).toBe('nosniff');

    await api().get(`/api/auth/users/${owner.id}/photo`).expect(401);
  });

  it('404s for a user with no photo', async () => {
    const other = await makeUser({ role: 'user' });
    const agent = await signIn(await makeUser({ role: 'user' }));
    await agent.get(`/api/auth/users/${other.id}/photo`).expect(404);
  });
});

describe('removing', () => {
  it('clears the column and deletes the file', async () => {
    const agent = await signIn(await makeUser({ role: 'user' }));
    const stored = (await upload(agent, png(64)).expect(201)).body.user.profilePhoto as string;

    const removed = await agent.delete('/api/auth/profile/photo').expect(200);
    expect(removed.body.user.profilePhoto).toBeNull();
    expect(fs.existsSync(path.join(env.storageRoot, stored))).toBe(false);

    await agent.get(`/api/auth/users/${agent.user.id}/photo`).expect(404);
  });

  it('is harmless when there is no photo', async () => {
    const agent = await signIn(await makeUser({ role: 'user' }));
    await agent.delete('/api/auth/profile/photo').expect(200);
  });
});

describe('one person’s photo is their own', () => {
  it('does not let a user change someone else’s', async () => {
    const victim = await makeUser({ role: 'user' });
    const attacker = await signIn(await makeUser({ role: 'user' }));

    // The route only ever writes to the session's own user; there is no id to
    // pass. This is the guard against that ever changing.
    await upload(attacker, png(64)).expect(201);

    const untouched = await prisma.user.findUniqueOrThrow({ where: { id: victim.id } });
    expect(untouched.profilePhoto).toBeNull();
  });
});
