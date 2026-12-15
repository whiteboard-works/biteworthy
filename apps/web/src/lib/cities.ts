/**
 * Cities we cover, and adding restaurants to them.
 *
 * `fetchCities` is the public list (server-side); it includes cities with
 * no published restaurants yet, which is what lets a brand-new city take
 * its first restaurant. `createCity` is admin-only; `createRestaurant` is
 * any signed-in user and goes through the cookie proxy.
 */
import type { paths } from '@biteworthy/api-types';
import { api } from './api';
import { postAdminJson } from './admin/shared';
import { NotSignedInError } from './chat';

export type City =
  paths['/api/v1/cities']['get']['responses']['200']['content']['application/json']['cities'][number];

/**
 * Server-side, uncached: pass `edgeHeaders()` so Rails throttles the
 * visitor rather than the Next server's shared bucket.
 */
export async function fetchCities(
  opts: { fetchImpl?: typeof fetch; edgeHeaders?: Record<string, string> } = {},
): Promise<City[]> {
  const body = await api<{ cities: City[] }>('/cities', {
    fetchImpl: opts.fetchImpl,
    headers: opts.edgeHeaders,
    cache: 'no-store',
  });
  return body.cities;
}

/**
 * The same list from the browser, through the Next proxy at `/api/cities`
 * — same-origin like every other signed-in page call, so the visitor is
 * the one Rails throttles and nothing depends on CORS.
 */
export async function fetchCitiesClient(): Promise<City[]> {
  const res = await fetch('/api/cities', { credentials: 'same-origin', cache: 'no-store' });
  if (!res.ok) throw new Error(`Request failed (${res.status})`);
  const body = (await res.json()) as { cities: City[] };
  return body.cities;
}

export async function createCity(
  input: { name: string; region: string; country?: string },
  fetchImpl: typeof fetch = fetch,
): Promise<City> {
  return postAdminJson<City>('/api/admin/cities', { body: input }, fetchImpl);
}

export interface DuplicateCandidate {
  /** null for someone else's draft, which comes back as a name only. */
  id: string | null;
  slug: string | null;
  name: string;
  status: string;
  street: string | null;
  /** Whether the scan door would accept this caller for this restaurant. */
  scannable: boolean;
}

export type CreateRestaurantResult =
  | { kind: 'created'; slug: string; web_path: string }
  | { kind: 'duplicate'; candidates: DuplicateCandidate[] };

/** `createRestaurant` rejects with this message when a guest has added its three for the day. */
export const GUEST_RESTAURANT_LIMIT = 'guest_restaurant_limit';
export const TOO_MANY_REQUESTS = 'too_many_requests';

export async function createRestaurant(
  input: {
    name: string;
    city_slug: string;
    street?: string;
    postal_code?: string;
    force?: boolean;
  },
  fetchImpl: typeof fetch = fetch,
): Promise<CreateRestaurantResult> {
  const res = await fetchImpl('/api/restaurants', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (res.status === 409) {
    const body = (await res.json()) as { candidates: DuplicateCandidate[] };
    return { kind: 'duplicate', candidates: body.candidates };
  }
  if (res.status === 401) throw new NotSignedInError();
  // The general API throttle also answers 429, to accounts as well.
  if (res.status === 429) {
    const body = (await res.json().catch(() => ({}))) as { code?: string };
    throw new Error(
      body.code === 'guest_quota_exceeded' ? GUEST_RESTAURANT_LIMIT : TOO_MANY_REQUESTS,
    );
  }
  if (!res.ok) throw new Error(`createRestaurant failed: ${res.status}`);
  const body = (await res.json()) as { slug: string; web_path: string };
  return { kind: 'created', slug: body.slug, web_path: body.web_path };
}

/**
 * Upload a logo and/or banner for a restaurant the caller may brand: its
 * verified owner, an admin, or, while it is still a draft, the person who
 * just added it (which is the /restaurants/new case). Only the images
 * given are sent; the API leaves the other alone.
 */
export async function brandRestaurant(
  slug: string,
  images: { logo?: File | null; banner?: File | null },
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const form = new FormData();
  if (images.logo) form.append('logo', images.logo);
  if (images.banner) form.append('banner', images.banner);
  const res = await fetchImpl(`/api/restaurants/${encodeURIComponent(slug)}/branding`, {
    method: 'PATCH',
    credentials: 'same-origin',
    body: form,
  });
  if (res.status === 401) throw new NotSignedInError();
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `brandRestaurant failed: ${res.status}`);
  }
}
