import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PRIMARY,
  DEFAULT_SECONDARY,
  checkPrimary,
  checkSecondary,
  contrastRatio,
  isHexColor,
} from './brand-colors.js';

describe('brand colours', () => {
  it('computes the standard contrast ratios', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 0);
    expect(contrastRatio('#ffffff', '#ffffff')).toBeCloseTo(1, 5);
  });

  it('accepts only six-digit hex', () => {
    expect(isHexColor('#1d4ed8')).toBe(true);
    for (const bad of ['1d4ed8', '#fff', '#12345g', 'red', '#1d4ed8;x', 'url(x)']) {
      expect(isHexColor(bad)).toBe(false);
    }
  });

  it('keeps the shipped defaults acceptable', () => {
    expect(checkPrimary(DEFAULT_PRIMARY)).toBeNull();
    expect(checkSecondary(DEFAULT_SECONDARY)).toBeNull();
  });

  it('refuses a primary that would vanish on white, allows a mid-dark one', () => {
    expect(checkPrimary('#ffeb3b')).not.toBeNull();
    expect(checkPrimary('#ffffff')).not.toBeNull();
    expect(checkPrimary('#16a34a')).toBeNull();
    expect(checkPrimary('#0f766e')).toBeNull();
  });

  it('holds a secondary to the text bar, which is stricter', () => {
    // Passes as a fill (3:1) but not as text (4.5:1).
    expect(checkPrimary('#16a34a')).toBeNull();
    expect(checkSecondary('#16a34a')).not.toBeNull();
    expect(checkSecondary('#1d4ed8')).toBeNull();
  });
});
