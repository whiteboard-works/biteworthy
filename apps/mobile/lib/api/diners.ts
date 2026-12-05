/**
 * Saved diners — the people the signed-in user orders for (a spouse, a
 * child, a friend). Mobile twin of the web `lib/diners`, against
 * /api/v1/profile/diners.
 *
 * Nothing here filters. A menu is filtered for diners by sending
 * `?diners=` on the items request; the API combines the avoid lists and
 * the screen renders the `status` / `reasons` that come back.
 */
import type { Diner, Strictness } from '@biteworthy/api-types';
import { API_BASE } from '../api-base';

export type { Diner };

/** Mirrors `Diner::NAME_MAX_LENGTH` in the API. */
export const DINER_NAME_MAX_LENGTH = 40;

export interface DinersResponse {
  diners: Diner[];
  /** The per-account cap (`Diner::MAX_PER_USER`). */
  max: number;
}

/**
 * Changes to a diner. The avoid lists are changed with add_/remove_, which
 * the API applies to the list as stored now. A screen holds a copy loaded
 * earlier, and sending that whole copy back would erase an allergen added
 * from another device in the meantime — so there is deliberately no
 * whole-list field here.
 */
export interface DinerPatch {
  name?: string;
  strictness?: Strictness;
  add_avoid_ingredient_ids?: string[];
  remove_avoid_ingredient_ids?: string[];
  add_avoid_tag_ids?: string[];
  remove_avoid_tag_ids?: string[];
}

export class DinerError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'DinerError';
  }
}

export interface FetchOptions {
  fetchImpl?: typeof fetch;
}

// Bumped by every successful write, so a screen that was showing a menu
// for these diners can tell, when it comes back into view, that what it
// has on screen was filtered with an older version of their lists.
let changes = 0;
export function dinersChangedCount(): number {
  return changes;
}

async function send<T>(
  path: string,
  method: string,
  jwt: string,
  body: unknown,
  opts: FetchOptions,
): Promise<T> {
  const { fetchImpl = fetch } = opts;
  const res = await fetchImpl(`${API_BASE}/api/v1/profile/diners${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${jwt}`,
      Accept: 'application/json',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!res.ok) {
    // The API's own sentence when it sent one ("Name has already been
    // taken") — something the person can act on.
    let message = `${method} diners failed: ${res.status}`;
    try {
      const parsed = (await res.json()) as { error?: string };
      if (parsed.error) message = parsed.error.replace(/^Validation failed: /, '');
    } catch {
      // Non-JSON body — keep the status message.
    }
    throw new DinerError(res.status, message);
  }
  if (method !== 'GET') changes += 1;
  return (res.status === 204 ? undefined : await res.json()) as T;
}

export function fetchDiners(jwt: string, opts: FetchOptions = {}): Promise<DinersResponse> {
  return send<DinersResponse>('', 'GET', jwt, undefined, opts);
}

/**
 * `shareLink` is a filter link the person sent (or just its token). The
 * API reads what they avoid and their strictness out of it and saves
 * those for the new diner; nothing is decoded here.
 */
export function createDiner(
  name: string,
  jwt: string,
  opts: FetchOptions & { shareLink?: string } = {},
): Promise<Diner> {
  const { shareLink, ...rest } = opts;
  return send<Diner>('', 'POST', jwt, shareLink ? { name, share_link: shareLink } : { name }, rest);
}

export function updateDiner(
  id: string,
  patch: DinerPatch,
  jwt: string,
  opts: FetchOptions = {},
): Promise<Diner> {
  return send<Diner>(`/${encodeURIComponent(id)}`, 'PATCH', jwt, patch, opts);
}

export function deleteDiner(id: string, jwt: string, opts: FetchOptions = {}): Promise<void> {
  return send<void>(`/${encodeURIComponent(id)}`, 'DELETE', jwt, undefined, opts);
}
