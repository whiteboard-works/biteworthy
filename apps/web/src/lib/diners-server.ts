/**
 * Server-only half of "Who's eating": reading the table the reader picked
 * last, so the menu page can be rendered for that table from the start
 * instead of showing the reader's own menu first.
 */
import { cookies } from 'next/headers';
import { api } from './api';
import { DINER_SELECTION_COOKIE, parseSelection, type DinersResponse } from './diners';

/** The remembered table, or null for "just the reader". */
export async function readSelectionCookie(): Promise<string[] | null> {
  const jar = await cookies();
  return parseSelection(jar.get(DINER_SELECTION_COOKIE)?.value);
}

/** The signed-in reader's diners, straight from the API. */
export async function fetchDinersServer(
  jwt: string,
  edgeHeaders: Record<string, string>,
): Promise<DinersResponse['diners']> {
  const res = await api<DinersResponse>('/profile/diners', {
    headers: { ...edgeHeaders, Authorization: `Bearer ${jwt}` },
    cache: 'no-store',
  });
  return res.diners;
}
