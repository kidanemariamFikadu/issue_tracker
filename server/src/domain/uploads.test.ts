import { describe, expect, it } from 'vitest';
import { ALLOWED, isInline, validateUpload } from './uploads.js';
import { AppError } from '../lib/errors.js';

/**
 * FR-1.2 / GAP-10 - the content is sniffed, so a client-supplied Content-Type
 * cannot smuggle an executable past the allow-list.
 */

const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89,
]);

const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(64, 0x20)]);

// MZ header - a Windows executable.
const EXE = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(200, 0x00)]);

const file = (name: string, mimetype: string, buffer: Buffer) => ({
  originalname: name,
  mimetype,
  buffer,
});

describe('validateUpload', () => {
  it('accepts a real PNG', async () => {
    const result = await validateUpload(file('shot.png', 'image/png', PNG));
    expect(result).toEqual({ mimeType: 'image/png', kind: 'image' });
  });

  it('accepts a real PDF', async () => {
    const result = await validateUpload(file('report.pdf', 'application/pdf', PDF));
    expect(result.kind).toBe('document');
  });

  it('accepts a plain-text log by extension', async () => {
    const result = await validateUpload(
      file('app.log', 'text/plain', Buffer.from('2026-11-15 ERROR something broke\n')),
    );
    expect(result).toEqual({ mimeType: 'text/plain', kind: 'log' });
  });

  it('accepts .txt as a log', async () => {
    const result = await validateUpload(file('notes.txt', '', Buffer.from('plain notes')));
    expect(result.kind).toBe('log');
  });

  it('rejects an executable even when it claims to be a PNG', async () => {
    await expect(validateUpload(file('payload.png', 'image/png', EXE))).rejects.toThrow(AppError);
  });

  it('rejects an executable renamed to .log', async () => {
    await expect(validateUpload(file('payload.log', 'text/plain', EXE))).rejects.toThrow(
      /does not look like a text log/i,
    );
  });

  it('rejects a PNG whose name claims a different type', async () => {
    await expect(validateUpload(file('shot.pdf', 'application/pdf', PNG))).rejects.toThrow(
      /contents are image\/png/i,
    );
  });

  it('rejects a type that is not on the list', async () => {
    const zip = Buffer.concat([
      Buffer.from([0x50, 0x4b, 0x03, 0x04]),
      Buffer.alloc(100, 0x00),
    ]);
    await expect(validateUpload(file('logs.zip', 'application/zip', zip))).rejects.toThrow(
      /not accepted/i,
    );
  });

  it('enforces the 10 MB limit on an image', async () => {
    const big = Buffer.concat([PNG, Buffer.alloc(11 * 1024 * 1024, 0x00)]);
    await expect(validateUpload(file('big.png', 'image/png', big))).rejects.toThrow(/limit/i);
  });
});

describe('isInline', () => {
  it('shows images and videos inline', () => {
    expect(isInline('image/png')).toBe(true);
    expect(isInline('video/mp4')).toBe(true);
  });

  it('serves PDFs and logs as downloads', () => {
    expect(isInline('application/pdf')).toBe(false);
    expect(isInline('text/plain')).toBe(false);
  });
});

describe('the allow-list', () => {
  it('matches the types and limits in FR-1.2', () => {
    const MB = 1024 * 1024;
    expect(Object.keys(ALLOWED).sort()).toEqual(
      [
        'application/pdf',
        'image/gif',
        'image/jpeg',
        'image/png',
        'image/webp',
        'text/plain',
        'video/mp4',
        'video/quicktime',
        'video/webm',
      ].sort(),
    );
    expect(ALLOWED['image/png']!.maxBytes).toBe(10 * MB);
    expect(ALLOWED['application/pdf']!.maxBytes).toBe(10 * MB);
    expect(ALLOWED['text/plain']!.maxBytes).toBe(10 * MB);
    expect(ALLOWED['video/mp4']!.maxBytes).toBe(50 * MB);
  });
});
