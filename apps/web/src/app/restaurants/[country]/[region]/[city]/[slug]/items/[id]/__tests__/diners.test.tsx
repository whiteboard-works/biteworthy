import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

/**
 * A dish opened from a "Who's eating?" menu carries `?diners=`. The page
 * has to answer for the same people the menu did — or say plainly that it
 * is not — and never quietly answer for someone else.
 */

const mockFetchItem = vi.fn();
vi.mock('../../../../../../../../../lib/restaurants', () => ({
  fetchRestaurant: async () => ({
    name: 'Ninis',
    slug: 'ninis',
    web_path: '/restaurants/usa/colorado/durango/ninis',
  }),
  fetchItem: (slug: string, id: string, opts: unknown) => mockFetchItem(slug, id, opts),
  itemLinkQuery: ({
    presetSlug,
    diners,
  }: {
    presetSlug?: string | null;
    diners?: string | null;
  }) => {
    const q = new URLSearchParams();
    if (presetSlug) q.set('profile', presetSlug);
    if (diners) q.set('diners', diners);
    return q.size ? `?${q}` : '';
  },
}));
vi.mock('../../../../../../../../../lib/reviews', () => ({
  fetchReviewsServer: async () => null,
}));
vi.mock('../../../../../../../../../lib/edge-headers', () => ({ edgeHeaders: async () => ({}) }));

const mockJwt = vi.fn();
vi.mock('../../../../../../../../../lib/server-auth', () => ({
  getServerJwt: () => mockJwt(),
  getServerUserId: async () => null,
}));

const mockRedirect = vi.fn((_target: string): never => {
  throw new Error('NEXT_REDIRECT');
});
vi.mock('next/navigation', () => ({
  notFound: (): never => {
    throw new Error('NEXT_NOT_FOUND');
  },
  permanentRedirect: (): never => {
    throw new Error('NEXT_REDIRECT');
  },
  redirect: (target: string) => mockRedirect(target),
}));

// The interactive islands are not what is under test here.
vi.mock('../_FavoriteDishButton', () => ({ default: () => null }));
vi.mock('../_DetectedIngredients', () => ({ default: () => null }));
vi.mock('../_DishPhotoOffer', () => ({ DishPhotoOffer: () => null }));
vi.mock('../ReviewsClient', () => ({ ReviewsClient: () => null }));
vi.mock('../SuggestFixClient', () => ({ SuggestFixClient: () => null }));

import { ApiError } from '../../../../../../../../../lib/api';
import ItemDetailPage from '../page';

const params = Promise.resolve({
  country: 'usa',
  region: 'colorado',
  city: 'durango',
  slug: 'ninis',
  id: 'i-1',
});
const open = (search: Record<string, string>) =>
  ItemDetailPage({ params, searchParams: Promise.resolve(search) });

const dish = (over: Record<string, unknown> = {}) => ({
  id: 'i-1',
  name: 'Pad Thai',
  description: null,
  status: 'visible',
  reasons: [],
  ...over,
});

beforeEach(() => {
  mockJwt.mockReset().mockResolvedValue('jwt-1');
  mockFetchItem.mockReset().mockResolvedValue(dish());
  mockRedirect.mockClear();
});

describe('a dish opened from a "Who\'s eating?" menu', () => {
  it('asks the API about the same people', async () => {
    await open({ diners: 'me,d-max' });

    expect(mockFetchItem).toHaveBeenCalledWith(
      'ninis',
      'i-1',
      expect.objectContaining({ diners: 'me,d-max', jwt: 'jwt-1' }),
    );
  });

  // The back link has to return to the menu for the same table. Without
  // the table in it, a browser with no cookie lands on the reader's own.
  it('links back to the menu for the same people', async () => {
    render(await open({ diners: 'me,d-max' }));

    expect(screen.getByRole('link', { name: /Ninis/ })).toHaveAttribute(
      'href',
      '/restaurants/usa/colorado/durango/ninis?diners=me%2Cd-max',
    );
  });

  // A dish hidden for Max's allergy must not look like one that passed.
  it("shows the server's hidden verdict and whose restriction it is", async () => {
    mockFetchItem.mockResolvedValue(
      dish({
        status: 'hidden',
        reasons: [
          {
            kind: 'avoid_ingredient',
            ingredient_id: 'ing-peanut',
            ingredient_name: 'Peanut',
            ingredient_family: 'nut',
            diners: [{ id: 'd-max', name: 'Max' }],
          },
        ],
      }),
    );

    render(await open({ diners: 'd-max' }));

    expect(screen.getByTestId('dish-hidden-verdict')).toHaveTextContent(
      'Hidden for the people you picked.',
    );
    expect(screen.getByTestId('chip-avoid_ingredient')).toHaveTextContent(
      'Contains nut (Peanut) · Max',
    );
  });

  // Diners belong to an account. Fetching anonymously instead would show
  // an unfiltered page under a link that came from a child's menu.
  it('sends a signed-out reader to sign in, back to this link, instead of dropping the diners', async () => {
    mockJwt.mockResolvedValue(null);

    await expect(open({ diners: 'd-max' })).rejects.toThrow('NEXT_REDIRECT');

    expect(mockFetchItem).not.toHaveBeenCalled();
    expect(mockRedirect).toHaveBeenCalledWith(
      `/login?next=${encodeURIComponent('/restaurants/usa/colorado/durango/ninis/items/i-1?diners=d-max')}`,
    );
  });

  it("falls back to the reader's own verdict, and says so, when a linked diner is gone", async () => {
    mockFetchItem.mockRejectedValueOnce(new ApiError(404, '404 ')).mockResolvedValue(dish());

    render(await open({ diners: 'd-gone' }));

    expect(mockFetchItem).toHaveBeenLastCalledWith(
      'ninis',
      'i-1',
      expect.not.objectContaining({ diners: 'd-gone' }),
    );
    expect(screen.getByTestId('diners-dropped-notice')).toHaveTextContent('your own');
  });

  // A timeout or 5xx says nothing about the diners. Answering for the
  // reader alone would be a different question, asked silently.
  it('does not fall back on any other failure', async () => {
    mockFetchItem.mockRejectedValue(new ApiError(502, '502 '));

    await expect(open({ diners: 'd-max' })).rejects.toThrow('NEXT_NOT_FOUND');
    expect(mockFetchItem).toHaveBeenCalledTimes(1);
  });
});

describe('a dish opened without diners', () => {
  it('still shows a hidden verdict from the reader’s own filter', async () => {
    mockFetchItem.mockResolvedValue(
      dish({
        status: 'hidden',
        reasons: [{ kind: 'unconfirmed_strict', confidence: 'suggested' }],
      }),
    );

    render(await open({}));

    expect(screen.getByTestId('dish-hidden-verdict')).toHaveTextContent('Hidden by your filter.');
  });
});
