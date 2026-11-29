import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

/**
 * A dish page answers for the people picked under "Who's eating?" on the
 * menu, at the strictness that menu was toggled to. Both come from the
 * same cookies the menu reads — not from the link — so there is no path
 * (the back link, a sign-in round trip, a reload) on which they can be
 * dropped and the page quietly answer for someone else.
 */

const mockFetchItem = vi.fn();
vi.mock('../../../../../../../../../lib/restaurants', () => ({
  fetchRestaurant: async () => ({
    name: 'Ninis',
    slug: 'ninis',
    web_path: '/restaurants/usa/colorado/durango/ninis',
  }),
  fetchItem: (slug: string, id: string, opts: unknown) => mockFetchItem(slug, id, opts),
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

const mockTable = vi.fn();
const mockStrictness = vi.fn();
const mockFetchDinersServer = vi.fn();
vi.mock('../../../../../../../../../lib/diners-server', () => ({
  readSelectionCookie: () => mockTable(),
  readStrictnessCookie: (slug: string) => mockStrictness(slug),
  fetchDinersServer: () => mockFetchDinersServer(),
}));

vi.mock('next/navigation', () => ({
  notFound: (): never => {
    throw new Error('NEXT_NOT_FOUND');
  },
  permanentRedirect: (): never => {
    throw new Error('NEXT_REDIRECT');
  },
  redirect: (): never => {
    throw new Error('NEXT_REDIRECT');
  },
}));

// The interactive islands are not what is under test here.
vi.mock('../_FavoriteDishButton', () => ({ default: () => null }));
vi.mock('../_DetectedIngredients', () => ({ default: () => null }));
vi.mock('../_DishPhotoOffer', () => ({ DishPhotoOffer: () => null }));
vi.mock('../ReviewsClient', () => ({ ReviewsClient: () => null }));
vi.mock('../SuggestFixClient', () => ({ SuggestFixClient: () => null }));

import { ApiError } from '../../../../../../../../../lib/api';
import ItemDetailPage from '../page';

const MAX = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ANA = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const params = Promise.resolve({
  country: 'usa',
  region: 'colorado',
  city: 'durango',
  slug: 'ninis',
  id: 'i-1',
});
const open = (search: Record<string, string> = {}) =>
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
  mockTable.mockReset().mockResolvedValue(null);
  mockStrictness.mockReset().mockResolvedValue(null);
  mockFetchDinersServer.mockReset().mockResolvedValue([]);
  mockFetchItem.mockReset().mockResolvedValue(dish());
});

describe('who a dish page answers for', () => {
  it('asks the API about the table picked on the menu', async () => {
    mockTable.mockResolvedValue(['me', MAX]);

    await open();

    expect(mockFetchItem).toHaveBeenCalledWith(
      'ninis',
      'i-1',
      expect.objectContaining({ diners: `me,${MAX}`, jwt: 'jwt-1' }),
    );
  });

  // A `?diners=` typed or left in an address is not a second source of
  // truth: the page answers for the table the menu is on.
  it('does not take the table from the link', async () => {
    mockTable.mockResolvedValue([ANA]);

    await open({ diners: MAX });

    expect(mockFetchItem).toHaveBeenCalledWith(
      'ninis',
      'i-1',
      expect.objectContaining({ diners: ANA }),
    );
  });

  it('answers for the reader alone when no table is picked', async () => {
    render(await open());

    expect(mockFetchItem).toHaveBeenCalledWith(
      'ninis',
      'i-1',
      expect.objectContaining({ diners: null }),
    );
    expect(screen.queryByTestId('diners-context')).not.toBeInTheDocument();
  });

  // Diners belong to an account. Signed out, the cookie is ignored and
  // the page is the ordinary public one — never a 401 on a public dish.
  it('ignores a remembered table when signed out', async () => {
    mockJwt.mockResolvedValue(null);
    mockTable.mockResolvedValue([MAX]);

    await open();

    expect(mockFetchItem).toHaveBeenCalledWith(
      'ninis',
      'i-1',
      expect.objectContaining({ diners: null }),
    );
  });

  // A dish hidden for Max's allergy must not look like one that passed.
  it("shows the server's hidden verdict and whose restriction it is", async () => {
    mockTable.mockResolvedValue([MAX]);
    mockFetchItem.mockResolvedValue(
      dish({
        status: 'hidden',
        reasons: [
          {
            kind: 'avoid_ingredient',
            ingredient_id: 'ing-peanut',
            ingredient_name: 'Peanut',
            ingredient_family: 'nut',
            diners: [{ id: MAX, name: 'Max' }],
          },
        ],
      }),
    );

    render(await open());

    expect(screen.getByTestId('dish-hidden-verdict')).toHaveTextContent(
      'Hidden for the people you picked.',
    );
    expect(screen.getByTestId('chip-avoid_ingredient')).toHaveTextContent(
      'Contains nut (Peanut) · Max',
    );
  });

  it("still shows a hidden verdict from the reader's own filter", async () => {
    mockFetchItem.mockResolvedValue(
      dish({
        status: 'hidden',
        reasons: [{ kind: 'unconfirmed_strict', confidence: 'suggested' }],
      }),
    );

    render(await open());

    expect(screen.getByTestId('dish-hidden-verdict')).toHaveTextContent('Hidden by your filter.');
  });

  // The way back needs nothing extra: the menu reads the same cookies.
  it('links back to the menu without carrying the table in the address', async () => {
    mockTable.mockResolvedValue([MAX]);

    render(await open());

    expect(screen.getByRole('link', { name: /Ninis/ })).toHaveAttribute(
      'href',
      '/restaurants/usa/colorado/durango/ninis',
    );
  });
});

describe('the strictness a dish page answers at', () => {
  // The menu was raised to strict. A dish hidden there as unconfirmed must
  // not be recomputed here at the saved, lower setting and shown as fine.
  it('is what this restaurant’s menu was toggled to', async () => {
    mockStrictness.mockResolvedValue('strict');

    await open();

    expect(mockStrictness).toHaveBeenCalledWith('ninis');
    expect(mockFetchItem).toHaveBeenCalledWith(
      'ninis',
      'i-1',
      expect.objectContaining({ strictness: 'strict' }),
    );
  });

  // The chat's results pane links here under the strictness the assistant
  // read the menu with; that explicit link still wins.
  it('lets an explicit ?strictness= from the chat win', async () => {
    mockStrictness.mockResolvedValue('relaxed');

    await open({ strictness: 'strict' });

    expect(mockFetchItem).toHaveBeenCalledWith(
      'ninis',
      'i-1',
      expect.objectContaining({ strictness: 'strict' }),
    );
  });
});

describe('when someone at the table has been deleted', () => {
  // Ana is still at the table. Answering for the reader alone would wave
  // through a dish she must avoid.
  it('answers for whoever is left, and says so', async () => {
    mockTable.mockResolvedValue(['me', MAX, ANA]);
    mockFetchItem.mockRejectedValueOnce(new ApiError(404, '404 ')).mockResolvedValue(dish());
    mockFetchDinersServer.mockResolvedValue([{ id: ANA }]);

    render(await open());

    expect(mockFetchItem).toHaveBeenLastCalledWith(
      'ninis',
      'i-1',
      expect.objectContaining({ diners: `me,${ANA}` }),
    );
    expect(screen.getByTestId('diners-dropped-notice')).toHaveTextContent(
      'everyone else you picked',
    );
  });

  it('answers for the reader alone only when nobody else picked is left', async () => {
    mockTable.mockResolvedValue([MAX]);
    mockFetchItem.mockRejectedValueOnce(new ApiError(404, '404 ')).mockResolvedValue(dish());

    render(await open());

    expect(mockFetchItem).toHaveBeenLastCalledWith(
      'ninis',
      'i-1',
      expect.objectContaining({ diners: null }),
    );
    expect(screen.getByTestId('diners-dropped-notice')).toHaveTextContent('you alone');
  });

  // Everyone picked still exists, so the 404 is about the dish itself.
  it('does not fall back when every picked diner still exists', async () => {
    mockTable.mockResolvedValue([MAX]);
    mockFetchItem.mockRejectedValue(new ApiError(404, '404 '));
    mockFetchDinersServer.mockResolvedValue([{ id: MAX }]);

    await expect(open()).rejects.toThrow('NEXT_NOT_FOUND');
    expect(mockFetchItem).toHaveBeenCalledTimes(1);
  });

  // A timeout or 5xx says nothing about the diners. Answering for a
  // smaller table would be a different question, asked silently.
  it('does not fall back on any other failure', async () => {
    mockTable.mockResolvedValue([MAX]);
    mockFetchItem.mockRejectedValue(new ApiError(502, '502 '));

    await expect(open()).rejects.toThrow('NEXT_NOT_FOUND');
    expect(mockFetchItem).toHaveBeenCalledTimes(1);
  });
});
