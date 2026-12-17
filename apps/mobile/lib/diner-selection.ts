/**
 * "Who's eating": the table picked last, kept on the device so it follows
 * the person from menu to menu. Mobile twin of the web's `bw_diners`
 * cookie; here it lives in expo-secure-store.
 *
 * Diner ids only — never names or what anyone avoids. It belongs to
 * whoever is signed in, so `lib/auth` clears it whenever the session
 * changes hands (sign-in, sign-up, sign-out).
 */
import * as SecureStore from 'expo-secure-store';
import { DINER_ME } from '@biteworthy/filter-engine';

const SELECTION_KEY = 'bw_diners';
const SELECTION_ID = /^(me|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
/** Generous next to the API's cap of 10 diners plus the reader. */
const SELECTION_MAX_IDS = 12;

/** Just the signed-in user: the menu exactly as it is with no selection. */
export const DEFAULT_SELECTION: readonly string[] = [DINER_ME];

export function isDefaultSelection(selection: readonly string[]): boolean {
  return selection.length === 1 && selection[0] === DINER_ME;
}

/** Whether two selections name the same people in the same order. */
export function sameSelection(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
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
 * Flip one person in or out. Never empties the table: a menu with nobody
 * picked would read as "no filter", so the last one stays.
 */
export function toggleSelection(selection: readonly string[], id: string): string[] {
  if (!selection.includes(id)) return [...selection, id];
  const next = selection.filter((s) => s !== id);
  return next.length === 0 ? [...selection] : next;
}

/**
 * What is left of a selection once diners who no longer exist are taken
 * out. Falls back to the reader alone when nobody picked remains.
 */
export function pruneSelection(
  selection: readonly string[],
  diners: readonly { id: string }[],
): string[] {
  const known = new Set([DINER_ME, ...diners.map((d) => d.id)]);
  const kept = selection.filter((id) => known.has(id));
  return kept.length === 0 ? [...DEFAULT_SELECTION] : kept;
}

/**
 * The remembered table, or the reader alone when there is none or what is
 * stored is not made of diner ids.
 */
export async function loadSelection(): Promise<readonly string[]> {
  try {
    const ids = ((await SecureStore.getItemAsync(SELECTION_KEY)) ?? '').split('.').filter(Boolean);
    if (ids.length === 0 || ids.length > SELECTION_MAX_IDS) return DEFAULT_SELECTION;
    if (!ids.every((id) => SELECTION_ID.test(id))) return DEFAULT_SELECTION;
    return [...new Set(ids)];
  } catch {
    return DEFAULT_SELECTION;
  }
}

/** Remember the table. The default forgets it. */
export async function saveSelection(selection: readonly string[]): Promise<void> {
  try {
    if (isDefaultSelection(selection)) await SecureStore.deleteItemAsync(SELECTION_KEY);
    else await SecureStore.setItemAsync(SELECTION_KEY, selection.join('.'));
  } catch {
    // Keychain unavailable: the table lasts for this screen only.
  }
}

export function clearSelection(): Promise<void> {
  return saveSelection(DEFAULT_SELECTION);
}

export { SELECTION_KEY };
