import { describe, expect, it } from 'vitest';
import { buildGallery, displayOrder } from './attachment-gallery';

const file = (id: string, mimeType: string, purgedAt: string | null = null) => ({
  id,
  originalName: id,
  mimeType,
  sizeBytes: 1,
  purgedAt,
});

describe('displayOrder', () => {
  it('shows images, then videos, then the rest, and skips purged files', () => {
    const list = [
      file('log', 'text/plain'),
      file('vid', 'video/mp4'),
      file('img', 'image/png'),
      file('gone', 'image/png', '2026-01-01'),
      file('pdf', 'application/pdf'),
    ];
    expect(displayOrder(list).map((a) => a.id)).toEqual(['img', 'vid', 'log', 'pdf']);
  });
});

describe('buildGallery', () => {
  it('runs issue files then every comment in thread order, each with its own route', () => {
    const gallery = buildGallery(
      [file('i1', 'text/plain'), file('i2', 'image/png')],
      [
        { removed: false, attachments: [file('c1', 'application/pdf')] },
        { removed: true, attachments: [file('hidden', 'image/png')] },
        { removed: false, attachments: [file('c2', 'video/mp4'), file('c3', 'image/jpeg')] },
      ],
    );
    expect(gallery.map((g) => `${g.scope}:${g.id}`)).toEqual([
      'issue:i2',
      'issue:i1',
      'comment:c1',
      'comment:c3',
      'comment:c2',
    ]);
  });
  it('is empty when there is nothing', () => expect(buildGallery([], [])).toEqual([]));
});
