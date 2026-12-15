/**
 * What a visitor with no account likes and dislikes, kept in this browser.
 *
 * A cookie, like the "who's eating" table (lib/diners), because the menu
 * page is rendered on the server and has to rank on the first response.
 * It holds ingredient and tag ids and nothing else, is not HttpOnly (the
 * taste screen writes it), and is ignored once the reader signs in: their
 * saved profile ranks the menu then.
 *
 * Taste only ranks. Nothing stored here hides a dish.
 */

export interface GuestTaste {
  likedIngredientIds: string[];
  dislikedIngredientIds: string[];
  likedTagIds: string[];
  dislikedTagIds: string[];
}

export const GUEST_TASTE_COOKIE = 'bw_taste';
const MAX_AGE = 60 * 60 * 24 * 180;
/** Four lists of 25 ids is about 3.7 KB, under the 4 KB a cookie may hold. */
export const GUEST_TASTE_MAX_IDS = 25;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const LISTS = [
  'likedIngredientIds',
  'dislikedIngredientIds',
  'likedTagIds',
  'dislikedTagIds',
] as const;

/** As stored: the four lists in `LISTS` order split by `.`, ids by `~`. */
export function encodeGuestTaste(taste: GuestTaste): string {
  return LISTS.map((key) => taste[key].slice(0, GUEST_TASTE_MAX_IDS).join('~')).join('.');
}

/** The stored taste, or null when there is none. Anything that is not an id is dropped. */
export function parseGuestTaste(raw: string | null | undefined): GuestTaste | null {
  if (!raw) return null;
  const lists = raw.toLowerCase().split('.');
  const read = (i: number) =>
    (lists[i] ?? '')
      .split('~')
      .filter((id) => ID.test(id))
      .slice(0, GUEST_TASTE_MAX_IDS);
  const taste: GuestTaste = {
    likedIngredientIds: read(0),
    dislikedIngredientIds: read(1),
    likedTagIds: read(2),
    dislikedTagIds: read(3),
  };
  return LISTS.some((key) => taste[key].length > 0) ? taste : null;
}

/** The items endpoint's query params for this taste (anonymous callers only). */
export function guestTasteParams(taste: GuestTaste | null | undefined): Record<string, string> {
  if (!taste) return {};
  const params: Record<string, string> = {};
  if (taste.likedIngredientIds.length)
    params.liked_ingredient_ids = taste.likedIngredientIds.join(',');
  if (taste.dislikedIngredientIds.length)
    params.disliked_ingredient_ids = taste.dislikedIngredientIds.join(',');
  if (taste.likedTagIds.length) params.liked_tag_ids = taste.likedTagIds.join(',');
  if (taste.dislikedTagIds.length) params.disliked_tag_ids = taste.dislikedTagIds.join(',');
  return params;
}

/** The taste this browser remembers (browser only). */
export function rememberedGuestTaste(): GuestTaste | null {
  const raw = document.cookie.match(new RegExp(`(?:^|; )${GUEST_TASTE_COOKIE}=([^;]*)`))?.[1];
  // No decoding: the encoder only writes hex, `-`, `~` and `.`, and a
  // hand-edited `%` would make decodeURIComponent throw.
  return parseGuestTaste(raw);
}

/** Remember the taste (browser only); null or an empty taste forgets it. */
export function saveGuestTaste(taste: GuestTaste | null): void {
  const attrs = `; Path=/; SameSite=Lax${window.location.protocol === 'https:' ? '; Secure' : ''}`;
  const value = taste ? encodeGuestTaste(taste) : '';
  document.cookie = parseGuestTaste(value)
    ? `${GUEST_TASTE_COOKIE}=${value}${attrs}; Max-Age=${MAX_AGE}`
    : `${GUEST_TASTE_COOKIE}=${attrs}; Max-Age=0`;
}
