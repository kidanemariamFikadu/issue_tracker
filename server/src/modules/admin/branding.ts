import fs from 'node:fs';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../prisma.js';
import { handler } from '../../lib/http.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { currentUser, requirePermission } from '../../middleware/auth.js';
import { uploadAvatar } from '../../middleware/upload.js';
import {
  deleteStoredFile,
  lookupMime,
  resolveStoredPath,
  storeFile,
  validateAvatar,
} from '../../domain/uploads.js';

/**
 * The product name and logo in the app's chrome.
 *
 * Reading is for any signed-in user; changing is `settings.manage`. The logo is
 * a raster image that went through `validateAvatar` (the bytes are sniffed, SVG
 * is refused because it can carry script) and lives on the private disk, served
 * only here behind a session. Login stays unbranded on purpose: the login and
 * invite screens are the only open surface and should serve nothing from disk.
 */
export const brandingRouter = Router();

const DEFAULT_NAME = 'Issue Tracker';

async function current() {
  return prisma.branding.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} });
}

function view(row: { productName: string; logoPath: string | null; updatedAt: Date }) {
  return {
    productName: row.productName,
    hasLogo: row.logoPath !== null,
    // Changes whenever the branding does, so the browser refetches the image.
    version: row.updatedAt.getTime(),
  };
}

brandingRouter.get(
  '/branding',
  handler(async (_req, res) => {
    res.json(view(await current()));
  }),
);

brandingRouter.get(
  '/branding/logo',
  handler(async (_req, res) => {
    const row = await current();
    if (!row.logoPath) throw notFound('No logo has been set.');
    const absolute = resolveStoredPath(row.logoPath);
    if (!fs.existsSync(absolute)) throw notFound('The logo file is missing.');
    res.setHeader('Content-Type', lookupMime(row.logoPath));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cache-Control', 'private, max-age=300');
    fs.createReadStream(absolute).pipe(res);
  }),
);

const manage = requirePermission('settings.manage');

const nameSchema = z.object({
  productName: z.string().trim().min(1, 'Enter a name.').max(40, 'Keep the name to 40 characters.'),
});

brandingRouter.put(
  '/admin/branding',
  manage,
  handler(async (req, res) => {
    const { productName } = nameSchema.parse(req.body);
    await current();
    const row = await prisma.branding.update({
      where: { id: 1 },
      data: { productName, updatedById: currentUser(req).id },
    });
    res.json(view(row));
  }),
);

brandingRouter.post(
  '/admin/branding/logo',
  manage,
  uploadAvatar,
  handler(async (req, res) => {
    const file = req.file;
    if (!file) throw badRequest('Choose an image to upload.');
    await validateAvatar(file);
    const stored = await storeFile(file, 'branding');
    const previous = await current();
    const row = await prisma.branding.update({
      where: { id: 1 },
      data: { logoPath: stored.path, updatedById: currentUser(req).id },
    });
    if (previous.logoPath) await deleteStoredFile(previous.logoPath).catch(() => undefined);
    res.status(201).json(view(row));
  }),
);

brandingRouter.delete(
  '/admin/branding/logo',
  manage,
  handler(async (req, res) => {
    const previous = await current();
    const row = await prisma.branding.update({
      where: { id: 1 },
      data: { logoPath: null, updatedById: currentUser(req).id },
    });
    if (previous.logoPath) await deleteStoredFile(previous.logoPath).catch(() => undefined);
    res.json(view(row));
  }),
);

export { DEFAULT_NAME };
