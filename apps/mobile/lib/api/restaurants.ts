/**
 * Phase 3.3 + 3.4 + 3.7 — restaurant + filtered-items fetchers (mobile).
 *
 * Wire-format types live in `@biteworthy/filter-engine` (the single
 * source of truth as of Phase 3.7). This module just adds the
 * fetchers + the mobile-specific Restaurant header type.
 */

import type {
  DinerLabel,
  FilterableItem,
  FilteredItem,
  FilterSource,
  HideReason,
  ItemSection,
  ItemVariant,
  Strictness,
  TasteReason,
} from '@biteworthy/filter-engine';

export type {
  FilteredItem,
  HideReason,
  ItemSection,
  Strictness,
  TasteReason,
} from '@biteworthy/filter-engine';

import { API_BASE } from '../api-base';

export interface FetchOptions {
  fetchImpl?: typeof fetch;
}

export interface RestaurantCity {
  id: string;
  slug: string;
  name: string;
  region: string;
}

export interface Restaurant {
  id: string;
  slug: string;
  name: string;
  about: string | null;
  phone: string | null;
  website: string | null;
  status: string;
  city: RestaurantCity;
  /** Owner-set branding (square WebP logo, 8:3 WebP banner); null when none. */
  logo_url: string | null;
  banner_url: string | null;
}

export type ItemStatus = 'visible' | 'hidden';

export interface RestaurantItem extends FilterableItem {
  restaurant_id: string;
  name: string;
  description: string;
  status: ItemStatus;
  reasons: HideReason[];
  /** Phase 4.2 — set by the API when authenticated. */
  overridden_by_user?: boolean;
  /** Phase 4.4 — total review count, populated for both anon + auth. */
  reviews_count?: number;
  /**
   * Phase 4.11.3 — signed `rails_blob_url` for the dish photo cropped
   * out of the source menu page. Null for items extracted before
   * 4.11.2 / for menu items with no inline photo.
   */
  photo_url: string | null;
  /** Sizes and prices, in menu order; a size may have no price. */
  variants?: ItemVariant[];
  /**
   * Phase 8.2 — taste ranks, never hides. Null unless the signed-in
   * caller's profile carries taste signals (Phase 8.1 arrays).
   */
  taste_score?: number | null;
  /** Which liked tags/ingredients matched — the "because you like…" line. */
  taste_reasons?: TasteReason[];
}

export interface FilterSummary {
  source: FilterSource;
  preset_slug: string | null;
  strictness: Strictness;
  avoid_ingredient_ids: string[];
  avoid_tag_ids: string[];
  /** Who the menu was filtered for; empty unless `diners` was sent. */
  diners?: DinerLabel[];
}

export interface RestaurantItemsResponse {
  restaurant_id: string;
  filter: FilterSummary;
  items: RestaurantItem[];
}

export class RestaurantFetchError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'RestaurantFetchError';
  }
}

export async function fetchRestaurant(id: string, opts: FetchOptions = {}): Promise<Restaurant> {
  const { fetchImpl = fetch } = opts;
  const res = await fetchImpl(`${API_BASE}/api/v1/restaurants/${id}`);
  if (!res.ok)
    throw new RestaurantFetchError(res.status, `fetchRestaurant ${id} failed: ${res.status}`);
  return (await res.json()) as Restaurant;
}

export interface FetchItemsOptions extends FetchOptions {
  jwt?: string;
  presetSlug?: string;
  strictness?: Strictness;
  /**
   * Who's eating: comma-separated diner ids, `me` for the caller (see
   * lib/diner-selection `selectionParam`). Signed-in only — the API 401s
   * otherwise, and 404s when an id is not one of the caller's diners.
   */
  diners?: string;
}

export async function fetchRestaurantItems(
  id: string,
  opts: FetchItemsOptions = {},
): Promise<RestaurantItemsResponse> {
  const { fetchImpl = fetch, jwt, presetSlug, strictness, diners } = opts;
  const url = new URL(`${API_BASE}/api/v1/restaurants/${id}/items`);
  if (presetSlug) url.searchParams.set('profile', presetSlug);
  if (strictness) url.searchParams.set('strictness', strictness);
  // Diners belong to an account; never send them anonymously.
  if (diners && jwt) url.searchParams.set('diners', diners);

  const headers: Record<string, string> = {};
  if (jwt) headers.Authorization = `Bearer ${jwt}`;

  const res = await fetchImpl(url.toString(), { headers });
  if (!res.ok)
    throw new RestaurantFetchError(res.status, `fetchRestaurantItems ${id} failed: ${res.status}`);
  return (await res.json()) as RestaurantItemsResponse;
}

// Re-export from filter-engine so mobile callers don't need a second import.
export { groupItemsBySection } from '@biteworthy/filter-engine';

/**
 * Phase 4.2 — POST/DELETE the persistent never-hide override.
 * Idempotent on both ends; returns the new state.
 */
export async function setNeverHide(
  itemId: string,
  jwt: string,
  opts: FetchOptions = {},
): Promise<{ item_id: string; overridden_by_user: boolean }> {
  const { fetchImpl = fetch } = opts;
  const res = await fetchImpl(`${API_BASE}/api/v1/items/${encodeURIComponent(itemId)}/never_hide`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${jwt}`, Accept: 'application/json' },
  });
  if (!res.ok)
    throw new RestaurantFetchError(res.status, `setNeverHide ${itemId} failed: ${res.status}`);
  return (await res.json()) as { item_id: string; overridden_by_user: boolean };
}

export async function clearNeverHide(
  itemId: string,
  jwt: string,
  opts: FetchOptions = {},
): Promise<{ item_id: string; overridden_by_user: boolean }> {
  const { fetchImpl = fetch } = opts;
  const res = await fetchImpl(`${API_BASE}/api/v1/items/${encodeURIComponent(itemId)}/never_hide`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${jwt}`, Accept: 'application/json' },
  });
  if (!res.ok)
    throw new RestaurantFetchError(res.status, `clearNeverHide ${itemId} failed: ${res.status}`);
  return (await res.json()) as { item_id: string; overridden_by_user: boolean };
}

/**
 * Phase 6.6 — community restaurant creation (mobile twin of the web
 * flow). 409 possible_duplicate is a flow state, not an error: the
 * caller renders the candidates as "did you mean…?" rows.
 */

export interface DuplicateCandidate {
  /** null for someone else's draft, which the API returns as a name only. */
  id: string | null;
  slug: string | null;
  name: string;
  status: string;
  street: string | null;
  /** Whether the scan door would accept this caller for this restaurant. */
  scannable: boolean;
}

export interface CreatedRestaurant {
  id: string;
  slug: string;
  name: string;
  status: string;
}

export type CreateRestaurantResult =
  | { kind: 'created'; restaurant: CreatedRestaurant }
  | { kind: 'duplicates'; candidates: DuplicateCandidate[] };

export class RestaurantCreateError extends Error {
  status: number;
  body: unknown;
  constructor(status: number, body: unknown) {
    super(`Restaurant create failed: ${status}`);
    this.status = status;
    this.body = body;
  }
}

export async function createRestaurant(opts: {
  name: string;
  citySlug: string;
  street?: string;
  postalCode?: string;
  force?: boolean;
  jwt: string;
  fetchImpl?: typeof fetch;
}): Promise<CreateRestaurantResult> {
  const { fetchImpl = fetch } = opts;
  const res = await fetchImpl(`${API_BASE}/api/v1/restaurants`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${opts.jwt}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: opts.name,
      city_slug: opts.citySlug,
      street: opts.street,
      postal_code: opts.postalCode,
      force: opts.force ? 'true' : undefined,
    }),
  });

  if (res.status === 409) {
    const body = (await res.json()) as { candidates: DuplicateCandidate[] };
    return { kind: 'duplicates', candidates: body.candidates ?? [] };
  }
  if (!res.ok) {
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      // ignore
    }
    throw new RestaurantCreateError(res.status, body);
  }
  return { kind: 'created', restaurant: (await res.json()) as CreatedRestaurant };
}

/**
 * Phase 7.2 — list/search for the home screen. `q` is a
 * case-insensitive substring match; server caps at 25 rows.
 */
export interface RestaurantSummary {
  id: string;
  slug: string;
  name: string;
  status: string;
  city: { slug: string; name: string; region: string };
  street: string | null;
  latitude: number | null;
  longitude: number | null;
  /** Square WebP of the owner-set logo; null when none. */
  logo_url: string | null;
}

export async function searchRestaurants(
  q?: string,
  opts: FetchOptions = {},
): Promise<RestaurantSummary[]> {
  const { fetchImpl = fetch } = opts;
  const query = q?.trim() ? `?q=${encodeURIComponent(q.trim())}` : '';
  const res = await fetchImpl(`${API_BASE}/api/v1/restaurants${query}`);
  if (!res.ok) throw new Error(`searchRestaurants failed: ${res.status}`);
  const json = (await res.json()) as { restaurants: RestaurantSummary[] };
  return json.restaurants;
}
