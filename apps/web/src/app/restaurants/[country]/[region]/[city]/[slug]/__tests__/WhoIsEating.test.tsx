import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Diner } from '../../../../../../../lib/diners';
import type { Restaurant, RestaurantItemsResponse } from '../../../../../../../lib/restaurants';

/**
 * "Who's eating" picks whose avoid lists the API combines. The client's
 * whole job is to send the right `?diners=` and render what comes back —
 * so these tests pin the request, not a verdict computed here.
 */

vi.mock('../../../../../../_PostHogProvider', () => ({
  useTracker: () => ({ track: vi.fn() }),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

const mockFetchDiners = vi.fn();
vi.mock('../../../../../../../lib/diners', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../../../lib/diners')>()),
  fetchDiners: () => mockFetchDiners(),
}));

const mockFetchItems = vi.fn();
vi.mock('../../../../../../../lib/restaurants', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../../../lib/restaurants')>()),
  fetchRestaurantItemsClient: (slug: string, opts: unknown) => mockFetchItems(slug, opts),
}));

import { DINER_SELECTION_KEY } from '../../../../../../../lib/diners';
import { ItemsRequestError } from '../../../../../../../lib/restaurants';
import { RestaurantClient } from '../RestaurantClient';
import { HiddenReasonChip } from '../SectionList';
import { FilterControls } from '../FilterControls';

const max: Diner = {
  id: 'd-max',
  name: 'Max',
  strictness: 'strict',
  avoid_ingredient_ids: ['ing-peanut'],
  avoid_tag_ids: [],
  avoid_ingredients: [{ id: 'ing-peanut', slug: 'nut-peanut', name: 'Peanut' }],
  avoid_tags: [],
};

const restaurant = {
  id: 'rest-1',
  slug: 'ninis',
  name: 'Ninis',
  about: null,
  phone: null,
  website: null,
  status: 'published',
  web_path: '/restaurants/usa/co/durango/ninis',
  claimed_at: null,
  claimed_by_user_id: null,
  city: { id: 'c-1', slug: 'durango', name: 'Durango', region: 'CO' },
  time_zone: null,
  hours: [],
  logo_url: null,
  banner_url: null,
} as unknown as Restaurant;

const items = (
  filter: Partial<RestaurantItemsResponse['filter']> = {},
): RestaurantItemsResponse => ({
  restaurant_id: 'rest-1',
  filter: {
    source: 'user_profile',
    preset_slug: null,
    strictness: 'balanced',
    avoid_ingredient_ids: [],
    avoid_tag_ids: [],
    diners: [],
    ...filter,
  },
  items: [],
});

const pad_thai = {
  id: 'i-1',
  restaurant_id: 'rest-1',
  name: 'Pad Thai',
  description: null,
  confidence: 'confirmed',
  ingredient_ids: [],
  tag_ids: [],
  status: 'visible',
  reasons: [],
} as unknown as RestaurantItemsResponse['items'][number];

function renderMenu(signedIn = true) {
  return render(
    <RestaurantClient
      slug="ninis"
      basePath={restaurant.web_path}
      restaurant={restaurant}
      initialItems={items()}
      signedIn={signedIn}
    />,
  );
}

beforeEach(() => {
  window.localStorage.clear();
  mockFetchDiners.mockReset().mockResolvedValue({ diners: [max], max: 10 });
  mockFetchItems.mockReset().mockResolvedValue(
    items({
      source: 'diners',
      strictness: 'strict',
      diners: [{ id: 'd-max', name: 'Max' }],
    }),
  );
});

describe('Who’s eating on the menu', () => {
  it('offers the reader and their saved diners, with only the reader picked', async () => {
    renderMenu();

    expect(await screen.findByTestId('diner-chip-d-max')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('diner-chip-me')).toHaveAttribute('aria-pressed', 'true');
    // The server-rendered menu is already the reader's own.
    expect(mockFetchItems).not.toHaveBeenCalled();
  });

  it('is not offered to an anonymous reader', async () => {
    renderMenu(false);

    await act(async () => {});
    expect(screen.queryByTestId('who-is-eating')).not.toBeInTheDocument();
    expect(mockFetchDiners).not.toHaveBeenCalled();
  });

  it('refetches for everyone picked and remembers the table', async () => {
    renderMenu();

    fireEvent.click(await screen.findByTestId('diner-chip-d-max'));

    await waitFor(() =>
      expect(mockFetchItems).toHaveBeenCalledWith(
        'ninis',
        expect.objectContaining({ diners: 'me,d-max', signedIn: true }),
      ),
    );
    expect(JSON.parse(window.localStorage.getItem(DINER_SELECTION_KEY)!)).toEqual(['me', 'd-max']);
    expect(await screen.findByTestId('filter-badge')).toHaveTextContent('For Max · strict');
  });

  // Between the tap and the answer, the chips name people the items on
  // screen were not filtered for. The list comes down for that stretch:
  // a lit "Max" over the reader's own menu shows his allergens as fine.
  it("takes the old menu down until the new table's menu arrives", async () => {
    let arrive: (res: RestaurantItemsResponse) => void = () => {};
    mockFetchItems.mockReturnValue(new Promise((resolve) => (arrive = resolve)));
    render(
      <RestaurantClient
        slug="ninis"
        basePath={restaurant.web_path}
        restaurant={restaurant}
        initialItems={{ ...items(), items: [pad_thai] }}
        signedIn
      />,
    );
    expect(screen.getByTestId('item-i-1')).toBeInTheDocument();

    fireEvent.click(await screen.findByTestId('diner-chip-d-max'));

    expect(await screen.findByTestId('table-switching')).toBeInTheDocument();
    expect(screen.queryByTestId('item-i-1')).not.toBeInTheDocument();
    expect(screen.queryByTestId('who-is-eating-hint')).not.toBeInTheDocument();

    await act(async () =>
      arrive({ ...items({ source: 'diners', diners: [{ id: 'd-max', name: 'Max' }] }), items: [] }),
    );
    expect(screen.queryByTestId('table-switching')).not.toBeInTheDocument();
  });

  it('switches to one diner alone when the reader steps out', async () => {
    renderMenu();

    fireEvent.click(await screen.findByTestId('diner-chip-d-max'));
    await waitFor(() => expect(mockFetchItems).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByTestId('diner-chip-me'));

    await waitFor(() =>
      expect(mockFetchItems).toHaveBeenLastCalledWith(
        'ninis',
        expect.objectContaining({ diners: 'd-max' }),
      ),
    );
    // Picks are ranked by the reader's taste; they are not eating.
    expect(screen.queryByTestId('top-picks')).not.toBeInTheDocument();
  });

  it('comes back to the table picked on an earlier menu', async () => {
    window.localStorage.setItem(DINER_SELECTION_KEY, JSON.stringify(['d-max']));

    renderMenu();

    await waitFor(() =>
      expect(mockFetchItems).toHaveBeenCalledWith(
        'ninis',
        expect.objectContaining({ diners: 'd-max' }),
      ),
    );
  });

  // The API refuses rather than filter without a deleted diner. The page
  // must not keep showing the old table's menu under a selection that no
  // longer exists.
  it('falls back to the reader’s own menu, and says so, when a picked diner is gone', async () => {
    mockFetchItems
      .mockRejectedValueOnce(new ItemsRequestError("Couldn't find Diner d-max", 404))
      .mockResolvedValue(items());
    renderMenu();

    fireEvent.click(await screen.findByTestId('diner-chip-d-max'));

    await waitFor(() =>
      expect(mockFetchItems).toHaveBeenLastCalledWith(
        'ninis',
        expect.objectContaining({ diners: undefined }),
      ),
    );
    expect(await screen.findByTestId('table-notice-gone')).toHaveTextContent('your own menu');
    // Still there after the fallback refetch succeeds.
    await act(async () => {});
    expect(screen.getByTestId('table-notice-gone')).toBeInTheDocument();
    // The switcher is still there to pick someone else.
    expect(screen.getByTestId('who-is-eating')).toBeInTheDocument();
    expect(window.localStorage.getItem(DINER_SELECTION_KEY)).toBeNull();
  });
});

describe('when the menu for a new table cannot be loaded', () => {
  // The chips are a claim about the menu below them. If the fetch for
  // "You + Max" fails, the menu is still the reader's own — and a lit
  // "Max" chip over it would show peanut dishes as fine for Max.
  it('puts the chips back to the table the menu is actually for', async () => {
    mockFetchItems.mockRejectedValueOnce(new ItemsRequestError('Request failed (502)', 502));
    renderMenu();

    fireEvent.click(await screen.findByTestId('diner-chip-d-max'));

    expect(await screen.findByTestId('table-notice-failed')).toHaveTextContent('has not changed');
    expect(screen.getByTestId('diner-chip-d-max')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('diner-chip-me')).toHaveAttribute('aria-pressed', 'true');
    // Not remembered either: the next menu must not open on a table that
    // never loaded.
    expect(window.localStorage.getItem(DINER_SELECTION_KEY)).toBeNull();
  });

  // The items endpoint also 404s for an unpublished restaurant or a stale
  // preset. That must not be read as "your diner was deleted".
  it('does not treat every 404 as a deleted diner', async () => {
    mockFetchItems.mockRejectedValueOnce(new ItemsRequestError('Restaurant not found', 404));
    renderMenu();

    fireEvent.click(await screen.findByTestId('diner-chip-d-max'));

    expect(await screen.findByTestId('table-notice-failed')).toBeInTheDocument();
    expect(screen.queryByTestId('table-notice-gone')).not.toBeInTheDocument();
  });

  // Left on "Max only" last time; today the diners list will not load, so
  // the menu is the reader's own. Say so rather than let it pass as Max's.
  it('says the remembered table was not applied when diners fail to load', async () => {
    window.localStorage.setItem(DINER_SELECTION_KEY, JSON.stringify(['d-max']));
    mockFetchDiners.mockRejectedValue(new Error('500'));

    renderMenu();

    expect(await screen.findByTestId('table-notice-unloaded')).toHaveTextContent('your own menu');
    expect(mockFetchItems).not.toHaveBeenCalled();
  });
});

describe('sharing on a diners menu', () => {
  // A share link encodes the filter's avoid lists. On this menu those are
  // the diners', which the settings page and /privacy say are never shared.
  it('offers no share link', async () => {
    renderMenu();
    expect(screen.getByTestId('share-link')).toBeInTheDocument();

    fireEvent.click(await screen.findByTestId('diner-chip-d-max'));

    await waitFor(() => expect(screen.queryByTestId('share-link')).not.toBeInTheDocument());
  });
});

describe('HiddenReasonChip on a diners menu', () => {
  it('says whose restriction hid the dish', () => {
    render(
      <HiddenReasonChip
        reason={{
          kind: 'avoid_ingredient',
          ingredient_id: 'ing-peanut',
          ingredient_name: 'Peanut',
          ingredient_family: 'nut',
          diners: [{ id: 'd-max', name: 'Max' }],
        }}
      />,
    );

    expect(screen.getByTestId('chip-avoid_ingredient')).toHaveTextContent(
      'Contains nut (Peanut) · Max',
    );
  });
});

describe('strictness toggle on a diners menu', () => {
  // The API keeps the strictest setting at the table. A toggle that shows
  // "relaxed" over a menu filtered strict would misstate what was applied.
  it('shows the applied setting and explains a tap the server did not honour', () => {
    render(
      <FilterControls
        filter={
          items({ source: 'diners', strictness: 'strict', diners: [{ id: 'd-max', name: 'Max' }] })
            .filter
        }
        strictnessOverride="relaxed"
        isPending={false}
        onStrictnessChange={vi.fn()}
        slug="ninis"
        basePath={restaurant.web_path}
        unconfirmedStrictCount={0}
      />,
    );

    expect(screen.getByRole('button', { name: 'Strict' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('strictness-held')).toHaveTextContent('Kept at strict');
  });
});
