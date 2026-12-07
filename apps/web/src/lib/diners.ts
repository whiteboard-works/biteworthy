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

/**
 * `share_link` is a filter link the person sent (or just its token). The
 * API reads what they avoid and their strictness out of it and saves
 * those for the new diner; nothing is decoded here.
 */
export function createDiner(
  diner: DinerPatch & { name: string; share_link?: string },
  opts: Opts = {},
): Promise<Diner> {
  return send<Diner>('/api/profile/diners', 'POST', diner, opts);
}

export function updateDiner(id: string, patch: DinerPatch, opts: Opts = {}): Promise<Diner> {
  return send<Diner>(`/api/profile/diners/${encodeURIComponent(id)}`, 'PATCH', patch, opts);
}

export function deleteDiner(id: string, opts: Opts = {}): Promise<void> {
  return send<void>(`/api/profile/diners/${encodeURIComponent(id)}`, 'DELETE', undefined, opts);
}

// ─── Who's eating ─────────────────────────────────────────────────

/**
 * The table picked last, so it follows the reader from menu to menu.
 *
 * A cookie rather than localStorage because the server has to see it: the
 * menu page is rendered on the server, and a selection only the browser
 * knew about meant the reader's own menu was on screen first, with the
 * picked table's menu arriving after. It holds diner ids and nothing else,
 * is not HttpOnly (the switcher writes it), and is read only by this app.
 */
export const DINER_SELECTION_COOKIE = 'bw_diners';
const SELECTION_MAX_AGE = 60 * 60 * 24 * 180;
const SELECTION_ID = /^(me|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
/** Generous next to the API's cap of 10 diners plus the reader. */
const SELECTION_MAX_IDS = 12;

/** Just the signed-in user: the menu exactly as it is with no selection. */
export const DEFAULT_SELECTION: readonly string[] = [DINER_ME];

export function isDefaultSelection(selection: readonly string[]): boolean {
  return selection.length === 1 && selection[0] === DINER_ME;
}

/**
 * The `?diners=` value for a selection, or undefined for the default —
 * the plain request already filters for the caller, and stays the one
 * that records history.
 */
export function selectionParam(selection: readonly string[]): string | undefined {
  return isDefaultSelection(selection) || selection.length === 0 ? undefined : selection.join(',');
}

/**
 * A selection read from the cookie (ids separated by `.`), or null when there is none worth applying: absent,
 * malformed, or just the reader. Anything that is not a diner id drops
 * the whole value rather than being passed to the API.
 */
export function parseSelection(raw: string | null | undefined): string[] | null {
  if (!raw) return null;
  const ids = raw.toLowerCase().split('.').filter(Boolean);
  if (ids.length === 0 || ids.length > SELECTION_MAX_IDS) return null;
  if (!ids.every((id) => SELECTION_ID.test(id))) return null;
  const unique = [...new Set(ids)];
  return isDefaultSelection(unique) ? null : unique;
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

function documentCookie(name: string): string | null {
  const raw = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`))?.[1];
  return raw ? decodeURIComponent(raw) : null;
}

/**
 * The table this browser remembers right now (browser only). Another tab
 * may have changed it since this page rendered.
 */
export function rememberedSelection(): readonly string[] {
  return parseSelection(documentCookie(DINER_SELECTION_COOKIE)) ?? DEFAULT_SELECTION;
}

/** The strictness this restaurant's menu is remembered at right now (browser only). */
export function rememberedStrictness(slug: string): Strictness | null {
  return parseStrictnessCookie(documentCookie(STRICTNESS_COOKIE), slug);
}

/** Remember the table (browser only). The default clears the cookie. */
export function saveSelection(selection: readonly string[]): void {
  const base = `${DINER_SELECTION_COOKIE}=`;
  const attrs = '; Path=/; SameSite=Lax';
  document.cookie = isDefaultSelection(selection)
    ? `${base}${attrs}; Max-Age=0`
    : `${base}${selection.join('.')}${attrs}; Max-Age=${SELECTION_MAX_AGE}`;
}

// ─── The strictness a menu was toggled to ─────────────────────────

/**
 * The strictness toggle is a choice about one menu. It is kept in a
 * cookie, like the table, so the dish pages under that menu and a reload
 * of it are answered at the same strictness — carrying it in links meant
 * every path that built a link was a place to drop it.
 *
 * Kept per restaurant (one cookie, an entry per menu), and a session
 * cookie: a "relaxed" tapped
 * on one menu must not quietly follow the reader to every other menu, or
 * outlive the visit.
 */
export const STRICTNESS_COOKIE = 'bw_strictness';
const STRICTNESSES: readonly Strictness[] = ['relaxed', 'balanced', 'strict'];

/** Enough for the menus open in one sitting; the oldest drops off. */
const STRICTNESS_MAX_MENUS = 12;

/** `slug~strictness` pairs, as stored: `ninis~strict.other-place~relaxed`. */
function strictnessEntries(raw: string | null | undefined): [string, Strictness][] {
  return (raw ?? '').split('.').flatMap((pair): [string, Strictness][] => {
    const at = pair.lastIndexOf('~');
    const strictness = STRICTNESSES.find((s) => s === pair.slice(at + 1));
    return at > 0 && strictness ? [[pair.slice(0, at), strictness]] : [];
  });
}

/** The strictness toggled on this restaurant's menu, or null. */
export function parseStrictnessCookie(
  raw: string | null | undefined,
  slug: string,
): Strictness | null {
  return strictnessEntries(raw).find(([s]) => s === slug)?.[1] ?? null;
}

/**
 * Remember the toggle for this restaurant (browser only); null forgets it.
 * Other restaurants' entries are kept: with two menus open, toggling one
 * must not make the other's dish pages forget what it was raised to.
 */
export function saveStrictness(slug: string, strictness: Strictness | null): void {
  const others = strictnessEntries(documentCookie(STRICTNESS_COOKIE)).filter(([s]) => s !== slug);
  const entries = (strictness ? [...others, [slug, strictness] as const] : others).slice(
    -STRICTNESS_MAX_MENUS,
  );
  const attrs = '; Path=/; SameSite=Lax';
  const value = encodeURIComponent(entries.map(([s, level]) => `${s}~${level}`).join('.'));
  document.cookie =
    entries.length > 0
      ? `${STRICTNESS_COOKIE}=${value}${attrs}`
      : `${STRICTNESS_COOKIE}=${attrs}; Max-Age=0`;
}

/** Whether two selections name the same people in the same order. */
export function sameSelection(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}

/**
 * What is left of a selection once diners who no longer exist are taken
 * out. Falls back to the reader alone when nobody picked remains.
 */
export function pruneSelection(
  selection: readonly string[],
  diners: readonly Pick<Diner, 'id'>[],
): string[] {
  const known = new Set([DINER_ME, ...diners.map((d) => d.id)]);
  const kept = selection.filter((id) => known.has(id));
  return kept.length === 0 ? [...DEFAULT_SELECTION] : kept;
}
