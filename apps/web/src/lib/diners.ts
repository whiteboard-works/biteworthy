/**
 * Saved diners — the people the signed-in user orders for (a spouse, a
 * child, a friend) — and the "who's eating" selection a menu is filtered
 * for.
 *
 * Nothing here filters. The selection is sent to the API as `?diners=`
 * and `Menus::Filter` combines the avoid lists; the client renders the
 * `status` / `reasons` that come back.
 */
import type { Diner, Strictness } from '@biteworthy/api-types';
import { DINER_ME } from '@biteworthy/filter-engine';
import { NotSignedInError } from './profile';

export type { Diner };

/** Mirrors `Diner::NAME_MAX_LENGTH` in the API. */
export const DINER_NAME_MAX_LENGTH = 40;

export interface DinersResponse {
  diners: Diner[];
  /** The per-account cap (`Diner::MAX_PER_USER`). */
  max: number;
}

export interface DinerPatch {
  name?: string;
  strictness?: Strictness;
  /**
   * Changes to the avoid lists, applied to the list as stored now. Use
   * these from a form: it holds a copy loaded earlier, and sending that
   * whole copy back would erase an allergen added from another tab or
   * device in the meantime.
   */
  add_avoid_ingredient_ids?: string[];
  remove_avoid_ingredient_ids?: string[];
  add_avoid_tag_ids?: string[];
  remove_avoid_tag_ids?: string[];
}

type Opts = { fetchImpl?: typeof fetch };

/** The API's own sentence when it sent one ("Name has already been taken"). */
async function failure(res: Response, action: string): Promise<Error> {
  if (res.status === 401) return new NotSignedInError();
  try {
    const body = (await res.json()) as { error?: string };
    if (body.error) return new Error(body.error.replace(/^Validation failed: /, ''));
  } catch {
    // Non-JSON body — fall through to the status.
  }
  return new Error(`${action} failed (${res.status})`);
}

async function send<T>(path: string, method: string, body: unknown, opts: Opts): Promise<T> {
  const { fetchImpl = fetch } = opts;
  const res = await fetchImpl(path, {
    method,
    credentials: 'same-origin',
    headers: {
      Accept: 'application/json',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!res.ok) throw await failure(res, `${method} ${path}`);
  return (res.status === 204 ? undefined : await res.json()) as T;
}

export function fetchDiners(opts: Opts = {}): Promise<DinersResponse> {
  return send<DinersResponse>('/api/profile/diners', 'GET', undefined, opts);
}

export function createDiner(diner: DinerPatch & { name: string }, opts: Opts = {}): Promise<Diner> {
  return send<Diner>('/api/profile/diners', 'POST', diner, opts);
}

export function updateDiner(id: string, patch: DinerPatch, opts: Opts = {}): Promise<Diner> {
  return send<Diner>(`/api/profile/diners/${encodeURIComponent(id)}`, 'PATCH', patch, opts);
}

export function deleteDiner(id: string, opts: Opts = {}): Promise<void> {
  return send<void>(`/api/profile/diners/${encodeURIComponent(id)}`, 'DELETE', undefined, opts);
}

// ─── Who's eating ─────────────────────────────────────────────────

/** Per-browser, so the table you picked follows you from menu to menu. */
export const DINER_SELECTION_KEY = 'bw_diners';

/** Just the signed-in user: the menu exactly as it is with no selection. */
export const DEFAULT_SELECTION: readonly string[] = [DINER_ME];

export function isDefaultSelection(selection: readonly string[]): boolean {
  return selection.length === 1 && selection[0] === DINER_ME;
}

/**
 * The `?diners=` value for a selection, or undefined for the default —
 * the plain request already filters for the caller, and stays cacheable
 * and history-recording the way it always was.
 */
export function selectionParam(selection: readonly string[]): string | undefined {
  return isDefaultSelection(selection) || selection.length === 0 ? undefined : selection.join(',');
}

/**
 * Flip one person in or out. Never empties the table: a menu with nobody
 * picked would read as "no filter", so the last one stays.
 */
export function toggleSelection(selection: readonly string[], id: string): string[] {
  if (!selection.includes(id)) return [...selection, id];
  const next = selection.filter((s) => s !== id);
  return next.length === 0 ? [...selection] : next;
}

/**
 * The stored selection, limited to diners that still exist. A diner
 * removed on another device simply drops out; if that leaves nobody, the
 * menu is the caller's own again.
 */
export function loadSelection(diners: readonly Diner[]): string[] {
  let stored: unknown = null;
  try {
    stored = JSON.parse(window.localStorage.getItem(DINER_SELECTION_KEY) ?? 'null');
  } catch {
    // Unreadable storage or a corrupt value: the default is the safe read.
  }
  if (!Array.isArray(stored)) return [...DEFAULT_SELECTION];

  const known = new Set([DINER_ME, ...diners.map((d) => d.id)]);
  const kept = stored.filter((id): id is string => typeof id === 'string' && known.has(id));
  return kept.length === 0 ? [...DEFAULT_SELECTION] : [...new Set(kept)];
}

/** Whether this browser was left on a table other than the reader alone. */
export function hasStoredSelection(): boolean {
  try {
    return window.localStorage.getItem(DINER_SELECTION_KEY) !== null;
  } catch {
    return false;
  }
}

export function saveSelection(selection: readonly string[]): void {
  try {
    if (isDefaultSelection(selection)) window.localStorage.removeItem(DINER_SELECTION_KEY);
    else window.localStorage.setItem(DINER_SELECTION_KEY, JSON.stringify(selection));
  } catch {
    // Private mode / storage full: the selection lasts for this page only.
  }
}
