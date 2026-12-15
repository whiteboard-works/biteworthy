import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Location-based URLs — lookup is always by the trailing slug, so a
 * country/region/city segment that doesn't match the restaurant's real
 * location must not silently render — it redirects to the canonical
 * `web_path` (query string preserved). City-only mismatches 307 because
 * city reassignment is reversible; country/region spelling 308s. This
 * only fires once the restaurant has actually been fetched; a failed
 * fetch (a draft, an unknown slug) falls through to notFound() instead.
 */

const mockFetchRestaurant = vi.fn();
const mockFetchRestaurantItems = vi.fn();
vi.mock('../../../../../../../lib/restaurants', () => ({
  fetchRestaurant: (slug: string, opts: unknown) => mockFetchRestaurant(slug, opts),
  fetchRestaurantItems: (slug: string, opts: unknown) => mockFetchRestaurantItems(slug, opts),
}));

vi.mock('../../../../../../../lib/edge-headers', () => ({
  edgeHeaders: async () => ({}),
}));

const mockReadSelectionCookie = vi.fn();
const mockReadStrictnessCookie = vi.fn();
const mockFetchDinersServer = vi.fn();
vi.mock('../../../../../../../lib/diners-server', () => ({
  readSelectionCookie: () => mockReadSelectionCookie(),
  readStrictnessCookie: (slug: string) => mockReadStrictnessCookie(slug),
  fetchDinersServer: () => mockFetchDinersServer(),
}));

const mockReadGuestTasteCookie = vi.fn();
vi.mock('../../../../../../../lib/taste-server', () => ({
  readGuestTasteCookie: () => mockReadGuestTasteCookie(),
}));

const mockGetServerJwt = vi.fn();
vi.mock('../../../../../../../lib/server-auth', () => ({
  getServerJwt: () => mockGetServerJwt(),
  getServerUserId: () => null,
}));

const mockNotFound = vi.fn((): never => {
  throw new Error('NEXT_NOT_FOUND');
});
const mockPermanentRedirect = vi.fn((_target: string): never => {
  throw new Error('NEXT_REDIRECT');
});
const mockRedirect = vi.fn((_target: string): never => {
  throw new Error('NEXT_REDIRECT');
});
vi.mock('next/navigation', () => ({
  notFound: () => mockNotFound(),
  permanentRedirect: (target: string) => mockPermanentRedirect(target),
  redirect: (target: string) => mockRedirect(target),
}));

import RestaurantPage from '../page';

beforeEach(() => {
  mockFetchRestaurant.mockReset();
  mockFetchRestaurantItems.mockReset().mockResolvedValue({
    restaurant_id: 'r-1',
    filter: {
      source: 'none',
      preset_slug: null,
      strictness: 'balanced',
      avoid_ingredient_ids: [],
      avoid_tag_ids: [],
    },
    items: [],
  });
  mockGetServerJwt.mockReset().mockResolvedValue(null);
  mockReadSelectionCookie.mockReset().mockResolvedValue(null);
  mockReadStrictnessCookie.mockReset().mockResolvedValue(null);
  mockReadGuestTasteCookie.mockReset().mockResolvedValue(null);
  mockFetchDinersServer.mockReset().mockResolvedValue([]);
  mockNotFound.mockClear();
  mockPermanentRedirect.mockClear();
  mockRedirect.mockClear();
});

function run(
  params: { country: string; region: string; city: string; slug: string },
  search: Record<string, string | string[] | undefined> = {},
) {
  return RestaurantPage({
    params: Promise.resolve(params),
    searchParams: Promise.resolve(search),
  });
}

describe('RestaurantPage — canonical redirect on a location mismatch', () => {
  it('307s to the real web_path, preserving the query string, when only the city is stale', async () => {
    mockFetchRestaurant.mockResolvedValue({
      web_path: '/restaurants/usa/colorado/durango/rgp-s-wraps',
    });
    await expect(
      run(
        { country: 'usa', region: 'colorado', city: 'silverton', slug: 'rgp-s-wraps' },
        { profile: 'vegan' },
      ),
    ).rejects.toThrow('NEXT_REDIRECT');
    expect(mockRedirect).toHaveBeenCalledWith(
      '/restaurants/usa/colorado/durango/rgp-s-wraps?profile=vegan',
    );
    expect(mockPermanentRedirect).not.toHaveBeenCalled();
  });

  // WBW-247 — after an admin moves a restaurant Ogden → Draper the slug
  // is unchanged. City assignment is reversible, so the old city path
  // must 307 (not 308) or a reverse move can loop in a cached browser.
  it('307s the old city path to the new one after a restaurant changes city', async () => {
    mockFetchRestaurant.mockResolvedValue({
      web_path: '/restaurants/usa/utah/draper/laan-thai-restaurant',
    });
    await expect(
      run({ country: 'usa', region: 'utah', city: 'ogden', slug: 'laan-thai-restaurant' }),
    ).rejects.toThrow('NEXT_REDIRECT');
    expect(mockRedirect).toHaveBeenCalledWith('/restaurants/usa/utah/draper/laan-thai-restaurant');
    expect(mockPermanentRedirect).not.toHaveBeenCalled();
  });

  it('still 308s when country or region spelling is stale', async () => {
    mockFetchRestaurant.mockResolvedValue({
      web_path: '/restaurants/usa/utah/draper/laan-thai-restaurant',
    });
    await expect(
      run({ country: 'us', region: 'utah', city: 'draper', slug: 'laan-thai-restaurant' }),
    ).rejects.toThrow('NEXT_REDIRECT');
    expect(mockPermanentRedirect).toHaveBeenCalledWith(
      '/restaurants/usa/utah/draper/laan-thai-restaurant',
    );
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it('does not redirect when the URL segments already match web_path', async () => {
    mockFetchRestaurant.mockResolvedValue({
      web_path: '/restaurants/usa/colorado/durango/rgp-s-wraps',
    });
    await run({ country: 'usa', region: 'colorado', city: 'durango', slug: 'rgp-s-wraps' });
    expect(mockPermanentRedirect).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it('404s instead of redirecting when the restaurant fetch fails', async () => {
    mockFetchRestaurant.mockRejectedValue(new Error('404'));
    await expect(
      run({ country: 'usa', region: 'colorado', city: 'silverton', slug: 'some-draft' }),
    ).rejects.toThrow('NEXT_NOT_FOUND');
    expect(mockPermanentRedirect).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});

/**
 * "Who's eating": the server renders the menu for the table the reader
 * picked last (a cookie) or the one in the link. If it rendered the
 * reader's own menu first and let the browser catch up, a child's
 * allergens would be on screen as fine to eat under the child's name.
 */
describe('RestaurantPage — who the first render is filtered for', () => {
  const MAX = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const ANA = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const here = { country: 'usa', region: 'colorado', city: 'durango', slug: 'ninis' };
  const props = (page: unknown) => (page as { props: Record<string, unknown> }).props;

  beforeEach(() => {
    mockFetchRestaurant.mockResolvedValue({ web_path: '/restaurants/usa/colorado/durango/ninis' });
    mockGetServerJwt.mockResolvedValue('jwt-1');
  });

  it('fetches the menu for the remembered table', async () => {
    mockReadSelectionCookie.mockResolvedValue(['me', MAX]);

    const page = await run(here);

    expect(mockFetchRestaurantItems).toHaveBeenCalledWith(
      'ninis',
      expect.objectContaining({ diners: `me,${MAX}`, jwt: 'jwt-1' }),
    );
    expect(props(page).initialSelection).toEqual(['me', MAX]);
  });

  // The table is whatever this browser remembers. A `?diners=` in the
  // address is not read: one place to look, nothing for a link to drop.
  it('does not take the table from the link', async () => {
    mockReadSelectionCookie.mockResolvedValue([ANA]);

    const page = await run(here, { diners: MAX } as Record<string, string>);

    expect(mockFetchRestaurantItems).toHaveBeenCalledWith(
      'ninis',
      expect.objectContaining({ diners: ANA }),
    );
    expect(props(page).initialSelection).toEqual([ANA]);
  });

  // The toggle is remembered per restaurant, so a reload or the way back
  // from a dish does not quietly drop to the saved setting.
  it('applies the strictness this menu was toggled to', async () => {
    mockReadStrictnessCookie.mockResolvedValue('strict');

    const page = await run(here);

    expect(mockReadStrictnessCookie).toHaveBeenCalledWith('ninis');
    expect(mockFetchRestaurantItems).toHaveBeenCalledWith(
      'ninis',
      expect.objectContaining({ strictness: 'strict' }),
    );
    expect(props(page).initialStrictness).toBe('strict');
  });

  it('sends no diners for the reader alone', async () => {
    const page = await run(here);

    expect(mockFetchRestaurantItems).toHaveBeenCalledWith(
      'ninis',
      expect.objectContaining({ diners: undefined }),
    );
    expect(props(page).initialSelection).toBeNull();
  });

  // Diners belong to an account; a leftover cookie after sign-out must
  // not turn the public menu into a 401.
  it('ignores a remembered table when signed out', async () => {
    mockGetServerJwt.mockResolvedValue(null);
    mockReadSelectionCookie.mockResolvedValue([MAX]);

    await run(here);

    expect(mockFetchRestaurantItems).toHaveBeenCalledWith(
      'ninis',
      expect.objectContaining({ diners: undefined }),
    );
  });

  // Taste-first: a visitor with no account says what they like, and the
  // very first response is ranked for them.
  it("ranks a signed-out reader's menu by the taste their browser remembers", async () => {
    const taste = {
      likedIngredientIds: ['11111111-1111-4111-8111-111111111111'],
      dislikedIngredientIds: [],
      likedTagIds: [],
      dislikedTagIds: [],
    };
    mockGetServerJwt.mockResolvedValue(null);
    mockReadGuestTasteCookie.mockResolvedValue(taste);

    const page = await run(here);

    expect(mockFetchRestaurantItems).toHaveBeenCalledWith(
      'ninis',
      expect.objectContaining({ taste }),
    );
    expect(props(page).guestTaste).toEqual(taste);
  });

  it('leaves the browser taste out once signed in, where the saved profile ranks', async () => {
    mockGetServerJwt.mockResolvedValue('jwt');
    mockReadGuestTasteCookie.mockResolvedValue({
      likedIngredientIds: ['11111111-1111-4111-8111-111111111111'],
      dislikedIngredientIds: [],
      likedTagIds: [],
      dislikedTagIds: [],
    });

    await run(here);

    expect(mockFetchRestaurantItems).toHaveBeenCalledWith(
      'ninis',
      expect.objectContaining({ taste: null }),
    );
  });

  it('renders for whoever is left when a remembered diner was deleted, and flags it', async () => {
    mockReadSelectionCookie.mockResolvedValue([MAX, ANA]);
    mockFetchRestaurantItems.mockRejectedValueOnce(new Error('404'));
    mockFetchDinersServer.mockResolvedValue([{ id: ANA }]);

    const page = await run(here);

    expect(mockFetchRestaurantItems).toHaveBeenLastCalledWith(
      'ninis',
      expect.objectContaining({ diners: ANA }),
    );
    expect(props(page)).toMatchObject({ initialSelection: [ANA], dinersDropped: true });
  });

  // One diner picked, and deleted: what is left is the reader. Same number
  // of people as before, so this cannot be told by counting.
  it("falls back to the reader's own menu when the only remembered diner was deleted", async () => {
    mockReadSelectionCookie.mockResolvedValue([MAX]);
    mockFetchRestaurantItems.mockRejectedValueOnce(new Error('404'));
    mockFetchDinersServer.mockResolvedValue([]);

    const page = await run(here);

    expect(mockFetchRestaurantItems).toHaveBeenLastCalledWith(
      'ninis',
      expect.objectContaining({ diners: undefined }),
    );
    expect(props(page)).toMatchObject({ initialSelection: null, dinersDropped: true });
  });

  // Every picked diner still exists, so the failure was something else.
  // Rendering the reader's own menu instead would answer a different
  // question without saying so.
  it('does not fall back when the diners are all still there', async () => {
    mockReadSelectionCookie.mockResolvedValue([MAX]);
    mockFetchRestaurantItems.mockRejectedValue(new Error('502'));
    mockFetchDinersServer.mockResolvedValue([{ id: MAX }]);

    await expect(run(here)).rejects.toThrow('NEXT_NOT_FOUND');
    expect(mockFetchRestaurantItems).toHaveBeenCalledTimes(1);
  });
});
