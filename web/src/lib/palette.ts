import { MIN_PRIMARY_CONTRAST, MIN_SECONDARY_CONTRAST, contrastRatio } from './branding';

/**
 * Suggest brand colours from a logo's pixels. Pure: no DOM, no React.
 *
 * Algorithm: skip transparent (alpha < 128), near-white (all channels > 235),
 * near-black (HSL lightness < 0.08) and grey (HSL saturation < 0.15) pixels,
 * then bucket the rest at 4 bits per channel. Each bucket is weighted by its
 * pixel count times (1 + saturation / 2) using its mean colour. The heaviest
 * bucket is the primary; the secondary is the heaviest bucket whose hue is at
 * least 30 degrees away, or, if the logo is single-hued, the primary's hue
 * shifted +30 degrees (an analogous colour). Both are then darkened in HSL,
 * keeping hue and saturation, until they meet the app's contrast rules.
 */

type Hsl = { h: number; s: number; l: number };

const MIN_SATURATION = 0.15;
const MIN_LIGHTNESS = 0.08;
const MIN_HUE_GAP = 30;

function rgbToHsl(r: number, g: number, b: number): Hsl {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h: number;
  if (max === rn) h = ((gn - bn) / d) % 6;
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return { h: (h * 60 + 360) % 360, s, l };
}

function hslToHex({ h, s, l }: Hsl): string {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] =
    h < 60
      ? [c, x, 0]
      : h < 120
        ? [x, c, 0]
        : h < 180
          ? [0, c, x]
          : h < 240
            ? [0, x, c]
            : h < 300
              ? [x, 0, c]
              : [c, 0, x];
  return (
    '#' +
    [r, g, b]
      .map((v) =>
        Math.round(Math.min(1, Math.max(0, v! + m)) * 255)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}

function hueDistance(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

/** Darken (lower HSL lightness) until the colour reaches `min` contrast against white. */
function fit(color: Hsl, min: number): string {
  let { l } = color;
  let hex = hslToHex({ ...color, l });
  while (contrastRatio(hex, '#ffffff') < min && l > 0) {
    l = Math.max(0, l - 0.01);
    hex = hslToHex({ ...color, l });
  }
  return hex;
}

export function suggestColors(
  rgba: Uint8ClampedArray | number[],
): { primary: string; secondary: string } | null {
  const buckets = new Map<number, { n: number; r: number; g: number; b: number }>();
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    const r = rgba[i]!;
    const g = rgba[i + 1]!;
    const b = rgba[i + 2]!;
    if (rgba[i + 3]! < 128) continue;
    if (r > 235 && g > 235 && b > 235) continue;
    const { s, l } = rgbToHsl(r, g, b);
    if (s < MIN_SATURATION || l < MIN_LIGHTNESS) continue;
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const bucket = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    bucket.n += 1;
    bucket.r += r;
    bucket.g += g;
    bucket.b += b;
    buckets.set(key, bucket);
  }
  if (buckets.size === 0) return null;

  const ranked = [...buckets.values()]
    .map((bk) => {
      const color = rgbToHsl(bk.r / bk.n, bk.g / bk.n, bk.b / bk.n);
      return { color, weight: bk.n * (1 + color.s / 2) };
    })
    .sort((a, b) => b.weight - a.weight);

  const primary = ranked[0]!.color;
  const other = ranked.find((c) => hueDistance(c.color.h, primary.h) >= MIN_HUE_GAP);
  const secondary = other ? other.color : { ...primary, h: (primary.h + MIN_HUE_GAP) % 360 };

  return {
    primary: fit(primary, MIN_PRIMARY_CONTRAST),
    secondary: fit(secondary, MIN_SECONDARY_CONTRAST),
  };
}
