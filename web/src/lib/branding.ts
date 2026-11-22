import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from './api';

export type BrandColors = { primaryColor: string; secondaryColor: string };

export type Branding = {
  productName: string;
  hasLogo: boolean;
  version: number;
  primaryColor: string;
  secondaryColor: string;
  customColors: boolean;
};

export const DEFAULT_PRIMARY = '#171717';
export const DEFAULT_SECONDARY = '#4f46e5';

export const DEFAULT_PRODUCT_NAME = 'Issue Tracker';

const BASE = import.meta.env.VITE_API_URL ?? '/api';

/** The logo is served only to signed-in users; ?v= busts the cache after a change. */
export const logoUrl = (version: number) => `${BASE}/branding/logo?v=${version}`;

/**
 * The sidebar brand. While loading, or if the request fails, callers fall back
 * to the built-in "IT" mark and name, so nothing flickers or breaks.
 */
export function useBranding() {
  return useQuery({
    queryKey: ['branding'],
    queryFn: () => api.get<Branding>('/branding'),
    staleTime: 600_000,
    retry: 1,
  });
}

/* ---------------------------------------------------------------------------
 * Brand colours. The server resolves and validates them; everything here only
 * derives the companion shades and writes CSS variables the Tailwind tokens read.
 * ------------------------------------------------------------------------- */

const CACHE_KEY = 'it.brandColors';
const VARS = ['--primary', '--primary-hover', '--primary-fg', '--secondary', '--secondary-soft'];

/** Accepts #rgb or #rrggbb (with or without #); returns lowercase #rrggbb or null. */
export function normaliseHex(value: string): string | null {
  const v = value.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(v)) {
    return '#' + v.split('').map((c) => c + c).join('').toLowerCase();
  }
  return /^[0-9a-fA-F]{6}$/.test(v) ? '#' + v.toLowerCase() : null;
}

function toRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex([r, g, b]: [number, number, number]): string {
  return '#' + [r, g, b].map((x) => Math.round(x).toString(16).padStart(2, '0')).join('');
}

/** Mix `hex` toward `target` by `amount` (0..1). */
function mix(hex: string, target: [number, number, number], amount: number): string {
  const rgb = toRgb(hex);
  return toHex(rgb.map((c, i) => c + (target[i]! - c) * amount) as [number, number, number]);
}

/** WCAG relative luminance. */
function luminance(hex: string): number {
  const [r, g, b] = toRgb(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two six-digit hex colours. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** The server's rules, mirrored for instant hints only; the server is the authority. */
export const MIN_PRIMARY_CONTRAST = 3;
export const MIN_SECONDARY_CONTRAST = 4.5;

export function colorHint(kind: 'primary' | 'secondary', hex: string): string | null {
  const normal = normaliseHex(hex);
  if (!normal) return 'Enter a colour like #4f46e5.';
  const ratio = contrastRatio(normal, '#ffffff');
  const min = kind === 'primary' ? MIN_PRIMARY_CONTRAST : MIN_SECONDARY_CONTRAST;
  if (ratio < min) {
    return `Too light: contrast against white is ${ratio.toFixed(1)}:1, and ${min}:1 is needed${
      kind === 'secondary' ? ' because it is used as text' : ''
    }.`;
  }
  return null;
}

export function deriveBrandVars({ primaryColor, secondaryColor }: BrandColors) {
  const primary = normaliseHex(primaryColor) ?? DEFAULT_PRIMARY;
  const secondary = normaliseHex(secondaryColor) ?? DEFAULT_SECONDARY;
  // Very dark fills get lighter on hover, others darker, so hover is always visible.
  const hover =
    luminance(primary) < 0.06 ? mix(primary, [255, 255, 255], 0.12) : mix(primary, [0, 0, 0], 0.12);
  const fg =
    contrastRatio(primary, '#ffffff') >= contrastRatio(primary, '#171717') ? '#ffffff' : '#171717';
  return {
    '--primary': primary,
    '--primary-hover': hover,
    '--primary-fg': fg,
    '--secondary': secondary,
    '--secondary-soft': mix(secondary, [255, 255, 255], 0.88),
  };
}

/** Set the theme variables on <html>. Safe to call repeatedly. */
export function applyBrandColors(colors: BrandColors) {
  const style = document.documentElement.style;
  for (const [name, value] of Object.entries(deriveBrandVars(colors))) {
    style.setProperty(name, value);
  }
}

/** Back to the stylesheet defaults. */
export function resetBrandColors() {
  const style = document.documentElement.style;
  for (const name of VARS) style.removeProperty(name);
}

function cacheColors(colors: BrandColors | null) {
  try {
    if (colors) localStorage.setItem(CACHE_KEY, JSON.stringify(colors));
    else localStorage.removeItem(CACHE_KEY);
  } catch {
    /* storage unavailable: the theme still works, it just may flash once */
  }
}

/** Called from main.tsx before first render, to avoid a flash of default colours. */
export function applyCachedBrandColors() {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Partial<BrandColors>;
    if (typeof parsed.primaryColor === 'string' && typeof parsed.secondaryColor === 'string') {
      applyBrandColors({ primaryColor: parsed.primaryColor, secondaryColor: parsed.secondaryColor });
    }
  } catch {
    /* ignore */
  }
}

/** Resolved hex values, for SVG and chart attributes that cannot take CSS variables. */
export function useBrandColors(): BrandColors {
  const { data } = useBranding();
  return {
    primaryColor: normaliseHex(data?.primaryColor ?? '') ?? DEFAULT_PRIMARY,
    secondaryColor: normaliseHex(data?.secondaryColor ?? '') ?? DEFAULT_SECONDARY,
  };
}

/**
 * Mounted inside the signed-in layout: applies the saved colours whenever they
 * change, and puts the defaults back (and clears the cache) when the user
 * leaves, so the login page is default-coloured.
 */
export function useApplyBrandTheme() {
  const { primaryColor, secondaryColor } = useBrandColors();
  const loaded = useBranding().data !== undefined;
  useEffect(() => {
    if (!loaded) return;
    applyBrandColors({ primaryColor, secondaryColor });
    cacheColors({ primaryColor, secondaryColor });
  }, [loaded, primaryColor, secondaryColor]);
  useEffect(
    () => () => {
      resetBrandColors();
      cacheColors(null);
    },
    [],
  );
}
