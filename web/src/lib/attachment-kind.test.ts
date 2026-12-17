import { describe, expect, it } from 'vitest';
import { capText, firstLines, kindOf, pickedKind } from './attachment-kind';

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

describe('firstLines', () => {
  it('keeps the first non-empty lines and trims long ones', () => {
    expect(firstLines('a\n\nb\r\nc\nd', 3)).toEqual(['a', 'b', 'c']);
    expect(firstLines('x'.repeat(200), 1, 10)).toEqual(['xxxxxxxxxx…']);
  });
  it('drops control characters but keeps tabs', () => {
    expect(firstLines('ab\u0000c\td')).toEqual(['abc\td']);
  });
});

describe('pickedKind', () => {
  it('uses the type, then the extension for logs without one', () => {
    expect(pickedKind({ type: 'video/mp4', name: 'a.mp4' })).toBe('video');
    expect(pickedKind({ type: '', name: 'server.LOG' })).toBe('text');
    expect(pickedKind({ type: '', name: 'a.exe' })).toBe('other');
  });
});
