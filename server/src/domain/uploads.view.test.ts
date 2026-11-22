import { describe, expect, it } from 'vitest';
import { dispositionFor, fileHeaders, isViewable } from './uploads.js';

describe('viewing a stored file (NFR-3)', () => {
  it('images and videos are always inline; PDFs and logs only when asked', () => {
    expect(dispositionFor('image/png', false)).toBe('inline');
    expect(dispositionFor('video/mp4', false)).toBe('inline');
    expect(dispositionFor('application/pdf', false)).toBe('attachment');
    expect(dispositionFor('application/pdf', true)).toBe('inline');
    expect(dispositionFor('text/plain', false)).toBe('attachment');
    expect(dispositionFor('text/plain', true)).toBe('inline');
  });

  it('never opens a type that is not on the allow-list, whatever is asked', () => {
    for (const bad of [
      'text/html',
      'image/svg+xml',
      'application/javascript',
      'application/x-msdownload',
    ]) {
      expect(isViewable(bad)).toBe(false);
      expect(dispositionFor(bad, true)).toBe('attachment');
    }
  });

  it('keeps every file sandboxed and nosniff, except a PDF in a frame of our own origin', () => {
    const png = fileHeaders('image/png', 'a.png', false);
    expect(png['Content-Security-Policy']).toBe("default-src 'none'; sandbox");
    expect(png['X-Content-Type-Options']).toBe('nosniff');

    const log = fileHeaders('text/plain', 'app.log', true);
    expect(log['Content-Type']).toBe('text/plain; charset=utf-8');
    expect(log['Content-Security-Policy']).toBe("default-src 'none'; sandbox");
    expect(log['Content-Disposition']).toMatch(/^inline;/);

    const pdfDownload = fileHeaders('application/pdf', 'a.pdf', false);
    expect(pdfDownload['Content-Disposition']).toMatch(/^attachment;/);
    expect(pdfDownload['Content-Security-Policy']).toBe("default-src 'none'; sandbox");

    const pdfView = fileHeaders('application/pdf', 'a.pdf', true);
    expect(pdfView['Content-Disposition']).toMatch(/^inline;/);
    expect(pdfView['Content-Security-Policy']).toBe("default-src 'none'; frame-ancestors 'self'");
    expect(pdfView['X-Frame-Options']).toBe('SAMEORIGIN');
    expect(pdfView['X-Content-Type-Options']).toBe('nosniff');
  });

  it('cannot be tricked by a hostile file name', () => {
    const h = fileHeaders('application/pdf', 'x".pdf\r\nSet-Cookie: a=b', true);
    expect(h['Content-Disposition']).not.toMatch(/[\r\n]/);
    expect(h['Content-Disposition']).toContain('filename="x_.pdf__Set-Cookie: a=b"');
  });
});
