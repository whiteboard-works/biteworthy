/**
 * Server-only half of "Who's eating": reading the table the reader picked
 * last (and the strictness they toggled this menu to), so the menu and
 * dish pages are rendered for them from the start. One place every page
 * reads, rather than parameters each link has to remember to carry.
 */
import { cookies } from 'next/headers';
import { api } from './api';
import type { Strictness } from '@biteworthy/api-types';
import {
  DINER_SELECTION_COOKIE,
  STRICTNESS_COOKIE,
  parseSelection,
  parseStrictnessCookie,
  type DinersResponse,
} from './diners';

/** The remembered table, or null for "just the reader". */
export async function readSelectionCookie(): Promise<string[] | null> {
  const jar = await cookies();
  return parseSelection(jar.get(DINER_SELECTION_COOKIE)?.value);
}

/** The strictness this restaurant's menu was toggled to, or null. */
export async function readStrictnessCookie(slug: string): Promise<Strictness | null> {
  const jar = await cookies();
  const raw = jar.get(STRICTNESS_COOKIE)?.value;
  return parseStrictnessCookie(raw ? decodeURIComponent(raw) : raw, slug);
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
