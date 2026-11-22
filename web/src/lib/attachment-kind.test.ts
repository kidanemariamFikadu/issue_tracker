import { describe, expect, it } from 'vitest';
import { capText, kindOf } from './attachment-kind';

describe('kindOf', () => {
  it.each(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])('%s is an image', (m) => {
    expect(kindOf(m)).toBe('image');
  });
  it.each(['video/mp4', 'video/webm', 'video/quicktime'])('%s is a video', (m) => {
    expect(kindOf(m)).toBe('video');
  });
  it('knows pdf and text', () => {
    expect(kindOf('application/pdf')).toBe('pdf');
    expect(kindOf('text/plain')).toBe('text');
    expect(kindOf('text/plain; charset=utf-8')).toBe('text');
    expect(kindOf('IMAGE/PNG')).toBe('image');
  });
  it('treats everything else as other', () => {
    expect(kindOf('application/zip')).toBe('other');
    expect(kindOf('text/html')).toBe('other');
    expect(kindOf('')).toBe('other');
  });
});

describe('capText', () => {
  it('keeps everything under the cap', () => {
    const r = capText([new Uint8Array([1, 2]), new Uint8Array([3])], 10);
    expect([...r.bytes]).toEqual([1, 2, 3]);
    expect(r.truncated).toBe(false);
  });
  it('cuts across chunks at the cap', () => {
    const r = capText([new Uint8Array([1, 2]), new Uint8Array([3, 4])], 3);
    expect([...r.bytes]).toEqual([1, 2, 3]);
    expect(r.truncated).toBe(true);
  });
});
