import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

import {
  DEFAULT_SELECTION,
  DINER_SELECTION_COOKIE,
  STRICTNESS_COOKIE,
  saveSelection,
  saveStrictness,
} from '../../../../../../../lib/diners';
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

type MenuProps = Partial<Parameters<typeof RestaurantClient>[0]>;

function renderMenu(props: MenuProps = {}) {
  return render(
    <RestaurantClient
      slug="ninis"
      basePath={restaurant.web_path}
      restaurant={restaurant}
      initialItems={items()}
      signedIn
      {...props}
    />,
  );
}

/** The table the cookie remembers (raw ids: the fixtures are not uuids). */
function rememberedTable(): string[] | null {
  const value = document.cookie.match(new RegExp(`${DINER_SELECTION_COOKIE}=([^;]*)`))?.[1];
  return value ? value.split('.') : null;
}

const forMax = () =>
  items({ source: 'diners', strictness: 'strict', diners: [{ id: 'd-max', name: 'Max' }] });

beforeEach(() => {
  saveSelection(DEFAULT_SELECTION);
  mockFetchDiners.mockReset().mockResolvedValue({ diners: [max], max: 10 });
  mockFetchItems.mockReset().mockResolvedValue(forMax());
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
    renderMenu({ signedIn: false });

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
    expect(await screen.findByTestId('filter-badge')).toHaveTextContent('For Max · strict');
  });

  // Between the tap and the answer, the chips name people the items on
  // screen were not filtered for. The list comes down for that stretch:
  // a lit "Max" over the reader's own menu shows his allergens as fine.
  it("takes the old menu down until the new table's menu arrives", async () => {
    let arrive: (res: RestaurantItemsResponse) => void = () => {};
    mockFetchItems.mockReturnValue(new Promise((resolve) => (arrive = resolve)));
    renderMenu({ initialItems: { ...items(), items: [pad_thai] } });
    expect(screen.getByTestId('item-i-1')).toBeInTheDocument();

    fireEvent.click(await screen.findByTestId('diner-chip-d-max'));

    expect(await screen.findByTestId('table-switching')).toBeInTheDocument();
    expect(screen.queryByTestId('item-i-1')).not.toBeInTheDocument();
    expect(screen.queryByTestId('who-is-eating-hint')).not.toBeInTheDocument();

    await act(async () => arrive({ ...forMax(), items: [] }));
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
});

describe('a table the server already rendered for', () => {
  // The server reads the remembered table and filters the first render for
  // it. The chips have to start on that table — and there must be no
  // second fetch, during which the reader's own menu would be on screen.
  it('starts the chips on that table without refetching', async () => {
    renderMenu({ initialSelection: ['d-max'], initialItems: { ...forMax(), items: [pad_thai] } });

    expect(await screen.findByTestId('diner-chip-d-max')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('diner-chip-me')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('item-i-1')).toBeInTheDocument();
    expect(screen.getByTestId('filter-badge')).toHaveTextContent('For Max');
    expect(mockFetchItems).not.toHaveBeenCalled();
  });

  it('says so when the server had to leave out a diner who was deleted', async () => {
    saveSelection(['d-gone']);

    renderMenu({ initialSelection: null, dinersDropped: true });

    expect(await screen.findByTestId('table-notice-gone')).toHaveTextContent('your own menu');
    // And stops asking for them on every later menu.
    expect(rememberedTable()).toBeNull();
  });
});

describe('a remembered table that lost one diner', () => {
  // The server left out the deleted diner and rendered for Ana. Calling
  // that "your own menu" would put dishes the reader avoids under a
  // statement that the reader's filter is applied.
  it("says who the menu is for, not that it is the reader's own", async () => {
    renderMenu({ initialSelection: ['d-ana'], dinersDropped: true });

    const notice = await screen.findByTestId('table-notice-gone');
    expect(notice).toHaveTextContent('everyone else you picked');
    expect(notice).not.toHaveTextContent('your own menu');
  });
});

describe('the strictness toggle', () => {
  const rememberedStrictness = () =>
    decodeURIComponent(
      document.cookie.match(new RegExp(`${STRICTNESS_COOKIE}=([^;]*)`))?.[1] ?? '',
    );

  afterEach(() => saveStrictness('ninis', null));

  // The server reads this back for the dish pages and on reload, so the
  // verdict there is computed at the strictness the menu was raised to.
  it('is remembered for this restaurant once the menu has come back for it', async () => {
    mockFetchItems.mockResolvedValue(items({ strictness: 'strict' }));
    renderMenu();
    await screen.findByTestId('who-is-eating');

    fireEvent.click(screen.getByRole('button', { name: 'Strict' }));

    await waitFor(() => expect(rememberedStrictness()).toBe('ninis~strict'));
  });

  it('is not remembered when the refetch for it fails', async () => {
    mockFetchItems.mockRejectedValue(new ItemsRequestError('Request failed (502)', 502));
    renderMenu();
    await screen.findByTestId('who-is-eating');

    fireEvent.click(screen.getByRole('button', { name: 'Strict' }));

    await screen.findByText(/Could not refresh items/);
    expect(rememberedStrictness()).toBe('');
  });

  // Max's table holds strict. "Relaxed" tapped there was not applied, so
  // it must not be remembered — the dish pages and the reader's own menu
  // would otherwise come up relaxed without anyone having chosen that.
  it('is not remembered, or carried to the next table, when the table refused it', async () => {
    renderMenu({ initialSelection: ['me', 'd-max'], initialItems: forMax() });
    await screen.findByTestId('who-is-eating');

    fireEvent.click(screen.getByRole('button', { name: 'Relaxed' }));
    await screen.findByTestId('strictness-held');
    expect(rememberedStrictness()).toBe('');

    mockFetchItems.mockResolvedValue(items());
    fireEvent.click(screen.getByTestId('diner-chip-d-max'));

    await waitFor(() =>
      expect(mockFetchItems).toHaveBeenLastCalledWith(
        'ninis',
        expect.objectContaining({ diners: undefined, strictness: undefined }),
      ),
    );
    expect(rememberedStrictness()).toBe('');
  });

  // "Relaxed" honoured at one table is still that table's setting. On the reader's own menu it would show unconfirmed
  // dishes they never asked to see.
  it('does not follow the reader to another table unless it is strict', async () => {
    const relaxedForMax = items({
      source: 'diners',
      strictness: 'relaxed',
      diners: [{ id: 'd-max', name: 'Max' }],
    });
    mockFetchItems.mockResolvedValue(relaxedForMax);
    renderMenu({
      initialSelection: ['me', 'd-max'],
      initialItems: {
        ...relaxedForMax,
        filter: { ...relaxedForMax.filter, strictness: 'balanced' },
      },
    });
    await screen.findByTestId('who-is-eating');
    fireEvent.click(screen.getByRole('button', { name: 'Relaxed' }));
    await waitFor(() => expect(rememberedStrictness()).toBe('ninis~relaxed'));

    mockFetchItems.mockResolvedValue(items());
    fireEvent.click(screen.getByTestId('diner-chip-d-max'));

    await waitFor(() =>
      expect(mockFetchItems).toHaveBeenLastCalledWith(
        'ninis',
        expect.objectContaining({ diners: undefined, strictness: undefined }),
      ),
    );
    expect(rememberedStrictness()).toBe('');
  });

  it('stays strict across a table change: strict only ever hides more', async () => {
    mockFetchItems.mockResolvedValue(items({ strictness: 'strict' }));
    renderMenu();
    await screen.findByTestId('who-is-eating');
    fireEvent.click(screen.getByRole('button', { name: 'Strict' }));
    await waitFor(() => expect(rememberedStrictness()).toBe('ninis~strict'));

    mockFetchItems.mockResolvedValue(forMax());
    fireEvent.click(screen.getByTestId('diner-chip-d-max'));

    await waitFor(() =>
      expect(mockFetchItems).toHaveBeenLastCalledWith(
        'ninis',
        expect.objectContaining({ diners: 'me,d-max', strictness: 'strict' }),
      ),
    );
    expect(rememberedStrictness()).toBe('ninis~strict');
  });

  // The server already filtered with the remembered setting.
  it('starts where the server rendered it, without refetching', async () => {
    renderMenu({
      initialStrictness: 'strict',
      initialItems: { ...items({ strictness: 'strict' }), items: [pad_thai] },
    });

    await screen.findByTestId('who-is-eating');
    expect(screen.getByRole('button', { name: 'Strict' })).toHaveAttribute('aria-pressed', 'true');
    expect(mockFetchItems).not.toHaveBeenCalled();
  });
});

describe('dish links', () => {
  // The table and the strictness live in cookies every page reads. A link
  // that also carried them would be one more thing to forget on the next
  // path that builds a link.
  it('carry neither the table nor the strictness', async () => {
    renderMenu({ initialSelection: ['d-max'], initialItems: { ...forMax(), items: [pad_thai] } });
    await screen.findByTestId('who-is-eating');

    const href = screen
      .getByTestId('item-i-1')
      .querySelector('a[href*="/items/i-1"]')!
      .getAttribute('href');
    expect(href).toBe(`${restaurant.web_path}/items/i-1`);
  });
});

describe('a menu left open while another tab changes the table', () => {
  const MAX_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const realMax: Diner = { ...max, id: MAX_ID };
  const comeBack = () => act(async () => void window.dispatchEvent(new Event('focus')));

  // The table is shared by every tab, and a dish page answers for
  // whatever it is now. A menu that stayed on the old table would show
  // Max's peanut dishes as hidden for him, then open them — checked for
  // the reader alone — with no warning.
  it('catches up to the remembered table when it comes back into view', async () => {
    mockFetchDiners.mockResolvedValue({ diners: [realMax], max: 10 });
    mockFetchItems.mockResolvedValue(items());
    renderMenu({
      initialSelection: [MAX_ID],
      initialItems: { ...forMax(), items: [pad_thai] },
    });
    await screen.findByTestId(`diner-chip-${MAX_ID}`);

    // Another tab goes back to the reader alone.
    saveSelection(DEFAULT_SELECTION);
    await comeBack();

    await waitFor(() =>
      expect(mockFetchItems).toHaveBeenCalledWith(
        'ninis',
        expect.objectContaining({ diners: undefined }),
      ),
    );
    expect(screen.getByTestId('diner-chip-me')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId(`diner-chip-${MAX_ID}`)).toHaveAttribute('aria-pressed', 'false');
  });

  it('catches up to a strictness another tab toggled this menu to', async () => {
    mockFetchItems.mockResolvedValue(items({ strictness: 'strict' }));
    renderMenu();
    await screen.findByTestId('who-is-eating');

    saveStrictness('ninis', 'strict');
    await comeBack();

    await waitFor(() =>
      expect(mockFetchItems).toHaveBeenCalledWith(
        'ninis',
        expect.objectContaining({ strictness: 'strict' }),
      ),
    );
    saveStrictness('ninis', null);
  });

  it('does nothing when nothing changed', async () => {
    renderMenu();
    await screen.findByTestId('who-is-eating');

    await comeBack();

    expect(mockFetchItems).not.toHaveBeenCalled();
  });
});

describe('when a picked diner is deleted while the menu is open', () => {
  // The API refuses rather than filter without them.
  it("falls back to the reader's own menu and says so", async () => {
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
    await waitFor(() =>
      expect(screen.getByTestId('table-notice-gone')).toHaveTextContent('your own menu'),
    );
    // Still there after the fallback refetch succeeds, and the switcher
    // is still available to pick someone else.
    await act(async () => {});
    expect(screen.getByTestId('table-notice-gone')).toBeInTheDocument();
    expect(screen.getByTestId('who-is-eating')).toBeInTheDocument();
    expect(rememberedTable()).toBeNull();
  });

  // The menu on screen was filtered for Max alone, so it can show dishes
  // the reader avoids. Once Max is gone the chips say "You" — and those
  // dishes must not sit under that name while the reader's menu loads.
  it("hides the deleted diner's menu until the reader's own arrives", async () => {
    let arrive: (res: RestaurantItemsResponse) => void = () => {};
    mockFetchItems
      .mockRejectedValueOnce(new ItemsRequestError("Couldn't find Diner d-max", 404))
      .mockReturnValueOnce(new Promise((resolve) => (arrive = resolve)));
    renderMenu({ initialSelection: ['d-max'], initialItems: { ...forMax(), items: [pad_thai] } });
    await screen.findByTestId('who-is-eating');

    // Any refetch for the table finds Max gone; the strictness toggle is one.
    fireEvent.click(screen.getByRole('button', { name: 'Relaxed' }));

    expect(await screen.findByTestId('table-notice-gone')).toBeInTheDocument();
    expect(screen.getByTestId('diner-chip-me')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByTestId('item-i-1')).not.toBeInTheDocument();
    expect(screen.getByTestId('table-switching')).toBeInTheDocument();

    await act(async () => arrive({ ...items(), items: [pad_thai] }));
    expect(screen.getByTestId('item-i-1')).toBeInTheDocument();
  });
});

describe('when one of several picked diners is deleted while the menu is open', () => {
  const ana: Diner = { ...max, id: 'd-ana', name: 'Ana' };

  // Max is still at the table. Dropping to the reader alone would take
  // his avoids away with Ana's and show his allergens as fine.
  it('keeps the diners who are still saved', async () => {
    mockFetchDiners
      .mockResolvedValueOnce({ diners: [max, ana], max: 10 })
      // Asked again once the API says someone is gone: Ana no longer exists.
      .mockResolvedValue({ diners: [max], max: 10 });
    let arrive: (res: RestaurantItemsResponse) => void = () => {};
    mockFetchItems
      .mockRejectedValueOnce(new ItemsRequestError("Couldn't find Diner d-ana", 404))
      .mockReturnValueOnce(new Promise((resolve) => (arrive = resolve)));
    renderMenu({
      initialSelection: ['me', 'd-max', 'd-ana'],
      initialItems: { ...forMax(), items: [pad_thai] },
    });
    await screen.findByTestId('diner-chip-d-ana');

    fireEvent.click(screen.getByRole('button', { name: 'Relaxed' }));

    await waitFor(() =>
      expect(mockFetchItems).toHaveBeenLastCalledWith(
        'ninis',
        expect.objectContaining({ diners: 'me,d-max' }),
      ),
    );
    // Nothing from the old table shows while the survivors' menu loads.
    expect(screen.queryByTestId('item-i-1')).not.toBeInTheDocument();
    expect(screen.getByTestId('table-notice-gone')).toHaveTextContent('everyone else you picked');

    await act(async () => arrive({ ...forMax(), items: [pad_thai] }));
    expect(screen.getByTestId('item-i-1')).toBeInTheDocument();
    expect(screen.getByTestId('diner-chip-d-max')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByTestId('diner-chip-d-ana')).not.toBeInTheDocument();
    expect(rememberedTable()).toEqual(['me', 'd-max']);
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
    expect(rememberedTable()).toBeNull();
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
