import { describe, expect, it } from 'vitest';
import { colorHint, contrastRatio } from './branding';
import { suggestColors } from './palette';

type Rgb = [number, number, number];
const px = (c: Rgb, n: number, a = 255) => Array.from({ length: n }, () => [...c, a]).flat();
const hex = (h: string): Rgb => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb;
const hueOf = (h: string) => {
  const [r, g, b] = hex(h).map((v) => v / 255) as Rgb;
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  const x = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (x * 60 + 360) % 360;
};
const near = (a: number, b: number, tol: number) => {
  const d = Math.abs(a - b) % 360;
  return Math.min(d, 360 - d) <= tol;
};

describe('suggestColors', () => {
  it('fits a solid colour to the rules and keeps its hue', () => {
    const out = suggestColors(px(hex('#e11d48'), 200))!;
    expect(out).not.toBeNull();
    expect(near(hueOf(out.primary), hueOf('#e11d48'), 6)).toBe(true);
    expect(colorHint('primary', out.primary)).toBeNull();
    expect(colorHint('secondary', out.secondary)).toBeNull();
    // single hue: secondary is analogous (+30 degrees)
    expect(near(hueOf(out.secondary), hueOf('#e11d48') + 30, 8)).toBe(true);
  });

  it('orders teal and orange by prominence', () => {
    const out = suggestColors([...px(hex('#009688'), 300), ...px(hex('#ff9800'), 100)])!;
    expect(near(hueOf(out.primary), 174, 8)).toBe(true);
    expect(near(hueOf(out.secondary), 36, 8)).toBe(true);
    const flipped = suggestColors([...px(hex('#009688'), 100), ...px(hex('#ff9800'), 300)])!;
    expect(near(hueOf(flipped.primary), 36, 8)).toBe(true);
    expect(near(hueOf(flipped.secondary), 174, 8)).toBe(true);
  });

  it('ignores transparent pixels and a white background', () => {
    const data = [
      ...px(hex('#ff0000'), 500, 0),
      ...px([255, 255, 255], 500),
      ...px(hex('#2563eb'), 50),
    ];
    const out = suggestColors(data)!;
    expect(near(hueOf(out.primary), hueOf('#2563eb'), 8)).toBe(true);
  });

  it('returns null for black, white and grey', () => {
    const data = [...px([0, 0, 0], 100), ...px([255, 255, 255], 100), ...px([128, 128, 128], 100)];
    expect(suggestColors(data)).toBeNull();
    expect(suggestColors([])).toBeNull();
    expect(suggestColors(px(hex('#2563eb'), 50, 10))).toBeNull();
  });

  it('darkens a very light colour until it passes', () => {
    const out = suggestColors(px(hex('#ffeb3b'), 200))!;
    expect(contrastRatio(out.primary, '#ffffff')).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(out.secondary, '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(colorHint('primary', out.primary)).toBeNull();
    expect(colorHint('secondary', out.secondary)).toBeNull();
  });

  it('always returns valid #rrggbb', () => {
    for (const c of ['#ffeb3b', '#00ffff', '#ff00ff', '#123456', '#abcdef', '#7fff00']) {
      const out = suggestColors(px(hex(c), 30))!;
      expect(out.primary).toMatch(/^#[0-9a-f]{6}$/);
      expect(out.secondary).toMatch(/^#[0-9a-f]{6}$/);
    }
  });
});
