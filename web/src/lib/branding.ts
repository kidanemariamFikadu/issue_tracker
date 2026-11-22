import { useQuery } from '@tanstack/react-query';
import { api } from './api';

export type Branding = { productName: string; hasLogo: boolean; version: number };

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
