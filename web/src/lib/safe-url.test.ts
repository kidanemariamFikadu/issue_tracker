import { describe, expect, it } from 'vitest';
import { isSafeHttpUrl } from './safe-url';

describe('isSafeHttpUrl', () => {
  it('accepts http and https', () => {
    expect(isSafeHttpUrl('https://x')).toBe(true);
    expect(isSafeHttpUrl('http://x')).toBe(true);
    expect(isSafeHttpUrl('https://example.com/a?b=c#d')).toBe(true);
  });
  it('rejects script and data schemes in any case', () => {
    expect(isSafeHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeHttpUrl('JAVASCRIPT:alert(1)')).toBe(false);
    expect(isSafeHttpUrl('data:text/html,x')).toBe(false);
  });
  it('rejects protocol-relative URLs', () => {
    expect(isSafeHttpUrl('//evil.com')).toBe(false);
  });
  it('rejects leading spaces and control characters', () => {
    expect(isSafeHttpUrl('  https://x')).toBe(false);
    expect(isSafeHttpUrl('\tjavascript:alert(1)')).toBe(false);
    expect(isSafeHttpUrl('java\nscript:alert(1)')).toBe(false);
    expect(isSafeHttpUrl('\u0001https://x')).toBe(false);
  });
  it('rejects invalid strings and non-strings', () => {
    expect(isSafeHttpUrl('')).toBe(false);
    expect(isSafeHttpUrl('not a url')).toBe(false);
    expect(isSafeHttpUrl(undefined)).toBe(false);
  });
});
