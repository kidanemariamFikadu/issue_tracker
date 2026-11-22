/**
 * Branding colours - the admin picks a primary and a secondary colour and the
 * whole UI follows. Anything an admin can pick must leave the UI usable, so the
 * rules live here, beside their tests, rather than in the route.
 *
 *  - primary fills buttons and the active menu item, with white or black text
 *    chosen on top. It must stand out from the white page (WCAG 1.4.11, 3:1).
 *  - secondary is used as text (links, figures) on white, so it needs the 4.5:1
 *    that body text does (WCAG 1.4.3).
 */

export const DEFAULT_PRIMARY = '#171717';
export const DEFAULT_SECONDARY = '#4f46e5';

const HEX = /^#[0-9a-fA-F]{6}$/;

export function isHexColor(value: string): boolean {
  return HEX.test(value);
}

function channel(value: number): number {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

export const MIN_PRIMARY_CONTRAST = 3;
export const MIN_SECONDARY_CONTRAST = 4.5;

/** A message for the admin, or null when the colour is acceptable. */
export function checkPrimary(hex: string): string | null {
  if (!isHexColor(hex)) return 'Use a colour like #1d4ed8.';
  if (contrastRatio(hex, '#ffffff') < MIN_PRIMARY_CONTRAST) {
    return 'That primary colour is too light to stand out on a white page. Pick a darker one.';
  }
  return null;
}

export function checkSecondary(hex: string): string | null {
  if (!isHexColor(hex)) return 'Use a colour like #4f46e5.';
  if (contrastRatio(hex, '#ffffff') < MIN_SECONDARY_CONTRAST) {
    return 'That secondary colour is too light to read as text on white. Pick a darker one.';
  }
  return null;
}
