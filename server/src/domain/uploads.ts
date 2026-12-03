import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileTypeFromBuffer } from 'file-type';
import { env } from '../env.js';
import { unprocessable } from '../lib/errors.js';

/**
 * FR-1.2 / NFR-3 - allowed types and limits.
 *   images (PNG, JPG, WebP, GIF)      10 MB
 *   videos (MP4, WebM, MOV)           50 MB
 *   PDF documents                     10 MB
 *   text logs (.txt, .log)            10 MB
 * Other types are rejected. Max 10 files per issue or comment.
 */
export const MAX_FILES = 10;
const MB = 1024 * 1024;

export type FileKind = 'image' | 'video' | 'document' | 'log';

type Spec = { kind: FileKind; maxBytes: number; extensions: string[] };

export const ALLOWED: Record<string, Spec> = {
  'image/png': { kind: 'image', maxBytes: 10 * MB, extensions: ['.png'] },
  'image/jpeg': { kind: 'image', maxBytes: 10 * MB, extensions: ['.jpg', '.jpeg'] },
  'image/webp': { kind: 'image', maxBytes: 10 * MB, extensions: ['.webp'] },
  'image/gif': { kind: 'image', maxBytes: 10 * MB, extensions: ['.gif'] },
  'video/mp4': { kind: 'video', maxBytes: 50 * MB, extensions: ['.mp4'] },
  'video/webm': { kind: 'video', maxBytes: 50 * MB, extensions: ['.webm'] },
  'video/quicktime': { kind: 'video', maxBytes: 50 * MB, extensions: ['.mov'] },
  'application/pdf': { kind: 'document', maxBytes: 10 * MB, extensions: ['.pdf'] },
  'text/plain': { kind: 'log', maxBytes: 10 * MB, extensions: ['.txt', '.log'] },
};

export const MAX_UPLOAD_BYTES = 50 * MB;

/**
 * FR-10.1 / GAP-13 - a profile photo is an image and nothing else, and a far
 * smaller one than an issue attachment: it is only ever shown as an avatar.
 */
export const AVATAR_MAX_BYTES = 2 * MB;

export async function validateAvatar(file: {
  originalname: string;
  mimetype: string;
  buffer: Buffer;
}): Promise<void> {
  const { kind } = await validateUpload(file);
  if (kind !== 'image') {
    throw unprocessable('A profile photo has to be an image: PNG, JPG, WebP or GIF.');
  }
  if (file.buffer.byteLength > AVATAR_MAX_BYTES) {
    throw unprocessable(
      `That image is ${(file.buffer.byteLength / MB).toFixed(1)} MB; a profile photo can be up to ${
        AVATAR_MAX_BYTES / MB
      } MB.`,
    );
  }
}

/** NFR-3 - images and videos are shown inline; PDFs and logs are downloads. */
export function isInline(mimeType: string): boolean {
  const kind = ALLOWED[mimeType]?.kind;
  return kind === 'image' || kind === 'video';
}

/**
 * NFR-3 - what a stored file may be opened as in the browser. Images and videos
 * always display inline. A PDF or a text log is a download unless the caller
 * asks to view it (`?view=1`), so a plain link still saves the file and the
 * viewer opts in. Nothing else is ever inline.
 */
export function isViewable(mimeType: string): boolean {
  const spec = ALLOWED[mimeType];
  if (!spec) return false;
  return isInline(mimeType) || mimeType === 'application/pdf' || spec.kind === 'log';
}

export function dispositionFor(mimeType: string, view: boolean): 'inline' | 'attachment' {
  if (isInline(mimeType)) return 'inline';
  return view && isViewable(mimeType) ? 'inline' : 'attachment';
}

/**
 * The response headers for a stored file. Everything keeps the sandboxed,
 * script-free policy and nosniff, so a file can never run as a page in the app's
 * origin. The one exception is a PDF shown in a frame: Chromium refuses to draw
 * a PDF whose response is sandboxed, so it gets the same lockdown minus
 * `sandbox`, framable by the app itself only. The bytes were sniffed as a real
 * PDF at upload (validateUpload), and the viewer runs a PDF's scripts in its own
 * sandbox.
 */
export function fileHeaders(
  mimeType: string,
  originalName: string,
  view: boolean,
): Record<string, string> {
  const disposition = dispositionFor(mimeType, view);
  // The quoted fallback must be ASCII: res.setHeader throws on anything outside
  // Latin-1, which would turn a file named in Amharic into a 500. The real name
  // travels in filename*, percent-encoded.
  const safeName = originalName.replace(/[^\x20-\x7e]|["\\]/g, '_');
  const pdfInline = disposition === 'inline' && mimeType === 'application/pdf';
  return {
    'Content-Type': ALLOWED[mimeType]?.kind === 'log' ? `${mimeType}; charset=utf-8` : mimeType,
    'Content-Disposition': `${disposition}; filename="${safeName}"; filename*=UTF-8''${encodeRfc5987(originalName)}`,
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': pdfInline
      ? "default-src 'none'; frame-ancestors 'self'"
      : "default-src 'none'; sandbox",
    ...(pdfInline ? { 'X-Frame-Options': 'SAMEORIGIN' } : {}),
    'Cache-Control': 'private, max-age=0, must-revalidate',
  };
}

/** RFC 5987 value-chars: encodeURIComponent leaves ' ( ) * unescaped. */
function encodeRfc5987(value: string): string {
  return encodeURIComponent(value).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

export type StoredFile = {
  path: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
};

/**
 * GAP-10 - validate the real content, not the client-supplied Content-Type.
 * Text logs have no magic bytes, so they are accepted by extension plus a
 * control-character check that rejects binaries renamed to .log.
 */
export async function validateUpload(file: {
  originalname: string;
  mimetype: string;
  buffer: Buffer;
}): Promise<{ mimeType: string; kind: FileKind }> {
  const ext = path.extname(file.originalname).toLowerCase();
  const sniffed = await fileTypeFromBuffer(file.buffer);

  if (sniffed && ALLOWED[sniffed.mime]) {
    const spec = ALLOWED[sniffed.mime]!;
    if (!spec.extensions.includes(ext)) {
      throw unprocessable(
        `${file.originalname}: the file contents are ${sniffed.mime} but the name ends in ${ext || 'nothing'}.`,
      );
    }
    assertSize(file, spec);
    return { mimeType: sniffed.mime, kind: spec.kind };
  }

  // No recognised signature: the only legitimate case is a plain-text log.
  if (ext === '.txt' || ext === '.log') {
    const spec = ALLOWED['text/plain']!;
    assertSize(file, spec);
    if (looksBinary(file.buffer)) {
      throw unprocessable(`${file.originalname}: this does not look like a text log.`);
    }
    return { mimeType: 'text/plain', kind: 'log' };
  }

  throw unprocessable(
    `${file.originalname}: this file type is not accepted. Allowed: PNG, JPG, WebP, GIF, MP4, WebM, MOV, PDF, TXT, LOG.`,
  );
}

function assertSize(file: { originalname: string; buffer: Buffer }, spec: Spec) {
  if (file.buffer.byteLength > spec.maxBytes) {
    throw unprocessable(
      `${file.originalname} is ${(file.buffer.byteLength / MB).toFixed(1)} MB; the limit for this type is ${spec.maxBytes / MB} MB.`,
    );
  }
}

function looksBinary(buffer: Buffer): boolean {
  const sample = buffer.subarray(0, 4096);
  let suspicious = 0;
  for (const byte of sample) {
    if (byte === 0) return true;
    // Allow tab, newline, carriage return; count other control bytes.
    if (byte < 0x09 || (byte > 0x0d && byte < 0x20)) suspicious += 1;
  }
  return suspicious > sample.byteLength * 0.1;
}

/**
 * NFR-3 / GAP-9 - written to a private disk outside any served directory, under
 * a generated name. The original name is kept in the database only, so a
 * crafted filename cannot escape the storage root or be guessed over HTTP.
 */
export async function storeFile(
  file: { originalname: string; mimetype: string; buffer: Buffer },
  /** 'incidents' - FR-13.2 / NFR-10: stored like issue files, served behind the incident rule. */
  scope: 'issues' | 'comments' | 'avatars' | 'branding' | 'incidents',
): Promise<StoredFile> {
  const { mimeType } = await validateUpload(file);
  const ext = path.extname(file.originalname).toLowerCase();
  const now = new Date();
  const dir = path.join(
    scope,
    String(now.getUTCFullYear()),
    String(now.getUTCMonth() + 1).padStart(2, '0'),
  );
  const name = `${crypto.randomUUID()}${ext}`;
  const relative = path.posix.join(dir.split(path.sep).join('/'), name);

  const absoluteDir = path.join(env.storageRoot, dir);
  await fs.mkdir(absoluteDir, { recursive: true });
  await fs.writeFile(path.join(absoluteDir, name), file.buffer);

  return {
    path: relative,
    originalName: path.basename(file.originalname).slice(0, 255),
    mimeType,
    sizeBytes: file.buffer.byteLength,
  };
}

/** Resolve a stored path, refusing anything that escapes the storage root. */
export function resolveStoredPath(relative: string): string {
  const absolute = path.resolve(env.storageRoot, relative);
  const root = path.resolve(env.storageRoot);
  if (absolute !== root && !absolute.startsWith(root + path.sep)) {
    throw unprocessable('Invalid attachment path.');
  }
  return absolute;
}

export async function deleteStoredFile(relative: string): Promise<void> {
  await fs.rm(resolveStoredPath(relative), { force: true });
}

/** The stored name keeps the original extension, which is enough for an image. */
export function lookupMime(storedPath: string): string {
  const extension = storedPath.slice(storedPath.lastIndexOf('.')).toLowerCase();
  switch (extension) {
    case '.png':
      return 'image/png';
    case '.webp':
      return 'image/webp';
    case '.gif':
      return 'image/gif';
    default:
      return 'image/jpeg';
  }
}
