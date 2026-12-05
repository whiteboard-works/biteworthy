const mockPush = jest.fn();
let mockParams: Record<string, string> = {};
let mockOnFocus: () => void = () => {};
let mockDinersChanged = 0;
jest.mock('expo-router', () => ({
  router: {
    push: (...args: unknown[]) => mockPush(...args),
    replace: jest.fn(),
    back: jest.fn(),
  },
  useLocalSearchParams: () => mockParams,
  useFocusEffect: (onFocus: () => void) => {
    mockOnFocus = onFocus;
  },
  Link: 'Link',
}));

jest.mock('expo-image', () => ({ Image: 'Image' }));

jest.mock('../../lib/auth', () => ({
  getJwt: jest.fn(() => Promise.resolve('jwt-1')),
}));

const mockFetchRestaurant = jest.fn();
const mockFetchItems = jest.fn();
jest.mock('../../lib/api/restaurants', () => ({
  ...jest.requireActual('../../lib/api/restaurants'),
  fetchRestaurant: (...args: unknown[]) => mockFetchRestaurant(...args),
  fetchRestaurantItems: (...args: unknown[]) => mockFetchItems(...args),
}));

const mockFetchDiners = jest.fn();
jest.mock('../../lib/api/diners', () => ({
  fetchDiners: (...args: unknown[]) => mockFetchDiners(...args),
  dinersChangedCount: () => mockDinersChanged,
}));

const mockLoadSelection = jest.fn();
const mockSaveSelection = jest.fn();
jest.mock('../../lib/diner-selection', () => ({
  ...jest.requireActual('../../lib/diner-selection'),
  loadSelection: () => mockLoadSelection(),
  saveSelection: (...args: unknown[]) => mockSaveSelection(...args),
}));

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import RestaurantScreen, { HiddenReasonChip } from '../../app/restaurants/[id]';
import { RestaurantFetchError } from '../../lib/api/restaurants';

/**
 * "Who's eating" picks whose avoid lists the API combines. The screen's
 * whole job is to send the right `diners` and render what comes back —
 * so these tests pin the request and what is on screen, not a verdict
 * computed here.
 */

const MAX = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ANA = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const diner = (id: string, name: string) => ({
  id,
  name,
  strictness: 'balanced',
  avoid_ingredient_ids: [],
  avoid_tag_ids: [],
  avoid_ingredients: [],
  avoid_tags: [],
});

const restaurant = {
  id: 'rest-1',
  slug: 'ninis-1',
  name: 'Ninis Taqueria',
  about: null,
  phone: null,
  website: null,
  status: 'published',
  city: { id: 'city-1', slug: 'durango', name: 'Durango', region: 'CO' },
  logo_url: null,
  banner_url: null,
};
const padThai = {
  id: 'i-1',
  restaurant_id: 'rest-1',
  name: 'Pad Thai',
  description: '',
  confidence: 'confirmed',
  ingredient_ids: [],
  tag_ids: [],
  status: 'visible',
  reasons: [],
  photo_url: null,
};
const menu = (filter: Record<string, unknown> = {}, items: unknown[] = [padThai]) => ({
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
  items,
});
const forMax = (items: unknown[] = []) =>
  menu({ source: 'diners', diners: [{ id: MAX, name: 'Max' }] }, items);

beforeEach(() => {
  mockParams = { id: 'rest-1' };
  mockFetchRestaurant.mockReset().mockResolvedValue(restaurant);
  mockFetchItems.mockReset().mockResolvedValue(menu());
  mockFetchDiners.mockReset().mockResolvedValue({ diners: [diner(MAX, 'Max')], max: 10 });
  mockLoadSelection.mockReset().mockResolvedValue(['me']);
  mockSaveSelection.mockReset().mockResolvedValue(undefined);
});

const ready = () => waitFor(() => expect(screen.getByTestId('who-is-eating')).toBeOnTheScreen());

describe('Who’s eating on the menu (mobile)', () => {
  it('offers the reader and their saved diners, with only the reader picked', async () => {
    render(<RestaurantScreen />);
    await ready();

    expect(screen.getByTestId('diner-chip-me').props.accessibilityState.selected).toBe(true);
    expect(screen.getByTestId(`diner-chip-${MAX}`).props.accessibilityState.selected).toBe(false);
    expect(mockFetchItems).toHaveBeenCalledTimes(1);
    expect(mockFetchItems).toHaveBeenCalledWith(
      'rest-1',
      expect.objectContaining({ diners: undefined }),
    );
  });

  // The remembered table is read before the first menu is fetched, so the
  // reader's own menu is never on screen under someone else's name.
  it('fetches the first menu for the remembered table', async () => {
    mockLoadSelection.mockResolvedValue([MAX]);
    mockFetchItems.mockResolvedValue(forMax());

    render(<RestaurantScreen />);
    await ready();

    expect(mockFetchItems).toHaveBeenCalledTimes(1);
    expect(mockFetchItems).toHaveBeenCalledWith('rest-1', expect.objectContaining({ diners: MAX }));
    expect(screen.getByTestId('filter-badge')).toHaveTextContent('For Max · balanced');
  });

  // A diner deleted on another device drops out before anything is asked.
  it('leaves a deleted diner out of the remembered table', async () => {
    mockLoadSelection.mockResolvedValue([ANA]);

    render(<RestaurantScreen />);
    await ready();

    expect(mockFetchItems).toHaveBeenCalledWith(
      'rest-1',
      expect.objectContaining({ diners: undefined }),
    );
    expect(mockSaveSelection).toHaveBeenCalledWith(['me']);
  });

  it('refetches for everyone picked and remembers the table once it loads', async () => {
    render(<RestaurantScreen />);
    await ready();
    mockFetchItems.mockResolvedValue(forMax());

    fireEvent.press(screen.getByTestId(`diner-chip-${MAX}`));

    await waitFor(() =>
      expect(mockFetchItems).toHaveBeenLastCalledWith(
        'rest-1',
        expect.objectContaining({ diners: `me,${MAX}` }),
      ),
    );
    await waitFor(() => expect(mockSaveSelection).toHaveBeenLastCalledWith(['me', MAX]));
  });

  // Between the tap and the answer, the chips name people the dishes on
  // screen were not filtered for. The list comes down for that stretch.
  it("takes the old menu down until the new table's menu arrives", async () => {
    render(<RestaurantScreen />);
    await ready();
    expect(screen.getByTestId('item-i-1')).toBeOnTheScreen();
    let arrive: (value: unknown) => void = () => {};
    mockFetchItems.mockReturnValue(new Promise((resolve) => (arrive = resolve)));

    fireEvent.press(screen.getByTestId(`diner-chip-${MAX}`));

    await waitFor(() => expect(screen.getByTestId('table-switching')).toBeOnTheScreen());
    expect(screen.queryByTestId('item-i-1')).toBeNull();

    await act(async () => arrive(forMax()));
    expect(screen.queryByTestId('table-switching')).toBeNull();
  });

  // If the fetch for "You + Max" fails, the menu is still the reader's
  // own — a lit "Max" chip over it would show his allergens as fine.
  it('puts the chips back when the new table cannot be loaded', async () => {
    render(<RestaurantScreen />);
    await ready();
    mockFetchItems
      .mockRejectedValueOnce(new RestaurantFetchError(502, 'failed: 502'))
      .mockResolvedValue(menu());

    fireEvent.press(screen.getByTestId(`diner-chip-${MAX}`));

    await waitFor(() => expect(screen.getByTestId('table-notice-failed')).toBeOnTheScreen());
    expect(screen.getByTestId(`diner-chip-${MAX}`).props.accessibilityState.selected).toBe(false);
    expect(mockSaveSelection).not.toHaveBeenCalledWith(['me', MAX]);
  });

  // Putting the chips back must not ask for the reader's menu again: it is
  // already on screen, and a second failure would replace the whole
  // screen with an error.
  it('keeps the menu on screen after a failed switch without asking again', async () => {
    render(<RestaurantScreen />);
    await ready();
    mockFetchItems.mockRejectedValue(new RestaurantFetchError(502, 'failed: 502'));

    fireEvent.press(screen.getByTestId(`diner-chip-${MAX}`));

    await waitFor(() => expect(screen.getByTestId('table-notice-failed')).toBeOnTheScreen());
    await act(async () => {});
    expect(mockFetchItems).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('item-i-1')).toBeOnTheScreen();
  });

  // Without the list there is no switcher and no way to know the table
  // still exists, so the reader's own menu is shown. They must be told it
  // is not Max's — and Max must still be picked next time.
  it('says so, and keeps the remembered table, when the diners cannot be loaded', async () => {
    mockLoadSelection.mockResolvedValue([MAX]);
    mockFetchDiners.mockRejectedValue(new Error('fetchDiners failed: 500'));

    render(<RestaurantScreen />);

    await waitFor(() => expect(screen.getByTestId('table-notice-unloaded')).toBeOnTheScreen());
    await waitFor(() => expect(screen.getByTestId('item-i-1')).toBeOnTheScreen());
    expect(mockFetchItems).toHaveBeenLastCalledWith(
      'rest-1',
      expect.objectContaining({ diners: undefined }),
    );
    expect(mockSaveSelection).not.toHaveBeenCalled();
  });

  // Back from Settings → People you order for with Max's list edited: the
  // dishes on screen were filtered with the old one.
  it('takes the menu down and asks again when the diners were edited elsewhere', async () => {
    mockLoadSelection.mockResolvedValue([MAX]);
    mockFetchItems.mockResolvedValue(forMax());
    render(<RestaurantScreen />);
    await ready();
    let arrive: (value: unknown) => void = () => {};
    mockFetchItems.mockReturnValue(new Promise((resolve) => (arrive = resolve)));

    mockDinersChanged += 1;
    act(() => mockOnFocus());

    await waitFor(() => expect(screen.getByTestId('table-switching')).toBeOnTheScreen());
    await waitFor(() => expect(mockFetchItems).toHaveBeenCalledTimes(2));
    expect(mockFetchDiners).toHaveBeenCalledTimes(2);

    await act(async () => arrive(forMax()));
    expect(screen.queryByTestId('table-switching')).toBeNull();
  });

  // If the new lists cannot be fetched, the dishes on screen may show a
  // newly avoided allergen as fine. They stay down until a retry works.
  it('keeps the menu down, with a retry, when the edited diners cannot be loaded', async () => {
    mockLoadSelection.mockResolvedValue([MAX]);
    mockFetchItems.mockResolvedValue(forMax([padThai]));
    render(<RestaurantScreen />);
    await ready();
    expect(screen.getByTestId('item-i-1')).toBeOnTheScreen();
    mockFetchDiners.mockRejectedValueOnce(new Error('fetchDiners failed: 500'));

    mockDinersChanged += 1;
    act(() => mockOnFocus());
    expect(screen.queryByTestId('item-i-1')).toBeNull();

    await waitFor(() => expect(screen.getByTestId('table-stale')).toBeOnTheScreen());
    expect(screen.queryByTestId('item-i-1')).toBeNull();
    expect(mockFetchItems).toHaveBeenCalledTimes(1);

    fireEvent.press(screen.getByTestId('table-stale-retry'));

    await waitFor(() => expect(screen.getByTestId('item-i-1')).toBeOnTheScreen());
    expect(mockFetchItems).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId('table-stale')).toBeNull();
  });

  // Max was deleted on another device; tapping his chip 404s and the
  // table falls back to the reader alone — the menu already on screen.
  it('comes back to the menu on screen when the picked diner turns out deleted', async () => {
    render(<RestaurantScreen />);
    await ready();
    mockFetchItems.mockRejectedValue(new RestaurantFetchError(404, 'failed: 404'));
    mockFetchDiners.mockResolvedValue({ diners: [], max: 10 });

    fireEvent.press(screen.getByTestId(`diner-chip-${MAX}`));

    await waitFor(() => expect(screen.getByTestId('table-notice-gone')).toBeOnTheScreen());
    await waitFor(() => expect(screen.getByTestId('item-i-1')).toBeOnTheScreen());
    expect(screen.queryByTestId('table-switching')).toBeNull();
    expect(screen.getByTestId('diner-chip-me').props.accessibilityState.selected).toBe(true);
  });

  // A "relaxed" tap the shared table refused must not relax the reader's
  // own menu when the other diner is deleted from under the table.
  it('drops a refused strictness tap when the table shrinks on its own', async () => {
    mockLoadSelection.mockResolvedValue(['me', MAX]);
    mockFetchItems.mockResolvedValue(
      menu({ source: 'diners', strictness: 'strict', diners: [{ id: MAX, name: 'Max' }] }),
    );
    render(<RestaurantScreen />);
    await ready();
    fireEvent.press(screen.getByTestId('strictness-relaxed'));
    await waitFor(() => expect(screen.getByTestId('strictness-held')).toBeOnTheScreen());
    mockFetchDiners.mockResolvedValue({ diners: [], max: 10 });
    mockFetchItems.mockResolvedValue(menu());

    mockDinersChanged += 1;
    act(() => mockOnFocus());

    await waitFor(() =>
      expect(mockFetchItems).toHaveBeenLastCalledWith(
        'rest-1',
        expect.objectContaining({ diners: undefined, strictness: undefined }),
      ),
    );
    expect(mockFetchItems).not.toHaveBeenCalledWith(
      'rest-1',
      expect.objectContaining({ diners: undefined, strictness: 'relaxed' }),
    );
  });

  it('does not refetch on focus when no diner changed', async () => {
    render(<RestaurantScreen />);
    await ready();

    act(() => mockOnFocus());
    await act(async () => {});

    expect(mockFetchDiners).toHaveBeenCalledTimes(1);
    expect(mockFetchItems).toHaveBeenCalledTimes(1);
  });

  // "Relaxed" tapped at Max's table is held at his strict. Left in place,
  // it would silently relax the reader's own menu once Max is unpicked.
  it('drops a strictness tap the table refused when the table changes', async () => {
    mockLoadSelection.mockResolvedValue(['me', MAX]);
    const strictForMax = () =>
      menu({ source: 'diners', strictness: 'strict', diners: [{ id: MAX, name: 'Max' }] });
    mockFetchItems.mockResolvedValue(strictForMax());
    render(<RestaurantScreen />);
    await ready();

    fireEvent.press(screen.getByTestId('strictness-relaxed'));
    await waitFor(() => expect(screen.getByTestId('strictness-held')).toBeOnTheScreen());
    mockFetchItems.mockResolvedValue(menu());

    fireEvent.press(screen.getByTestId(`diner-chip-${MAX}`));

    await waitFor(() =>
      expect(mockFetchItems).toHaveBeenLastCalledWith(
        'rest-1',
        expect.objectContaining({ diners: undefined, strictness: undefined }),
      ),
    );
  });

  it('keeps "strict" across a table change: strict only ever hides more', async () => {
    render(<RestaurantScreen />);
    await ready();
    mockFetchItems.mockResolvedValue(menu({ strictness: 'strict' }));
    fireEvent.press(screen.getByTestId('strictness-strict'));
    await waitFor(() =>
      expect(mockFetchItems).toHaveBeenLastCalledWith(
        'rest-1',
        expect.objectContaining({ strictness: 'strict' }),
      ),
    );

    fireEvent.press(screen.getByTestId(`diner-chip-${MAX}`));

    await waitFor(() =>
      expect(mockFetchItems).toHaveBeenLastCalledWith(
        'rest-1',
        expect.objectContaining({ diners: `me,${MAX}`, strictness: 'strict' }),
      ),
    );
  });

  // The API 404s rather than filter without a deleted diner. Max is still
  // at the table: dropping to the reader alone would lose his avoids too.
  it('keeps the diners who are still saved when one was deleted', async () => {
    mockFetchDiners
      .mockResolvedValueOnce({ diners: [diner(MAX, 'Max'), diner(ANA, 'Ana')], max: 10 })
      .mockResolvedValue({ diners: [diner(MAX, 'Max')], max: 10 });
    mockLoadSelection.mockResolvedValue(['me', MAX, ANA]);
    mockFetchItems
      .mockRejectedValueOnce(new RestaurantFetchError(404, 'failed: 404'))
      .mockResolvedValue(forMax());

    render(<RestaurantScreen />);

    await waitFor(() =>
      expect(mockFetchItems).toHaveBeenLastCalledWith(
        'rest-1',
        expect.objectContaining({ diners: `me,${MAX}` }),
      ),
    );
    await waitFor(() => expect(screen.getByTestId('table-notice-gone')).toBeOnTheScreen());
    expect(screen.getByTestId('table-notice-gone')).toHaveTextContent(/everyone else you picked/);
    expect(screen.queryByTestId(`diner-chip-${ANA}`)).toBeNull();
  });

  // A share link encodes the filter's avoid lists. On this menu those are
  // the diners', which the settings screen says are never shared. And
  // "Never hide" is the reader's call about their own restrictions.
  it('offers no share link on a diners menu', async () => {
    mockLoadSelection.mockResolvedValue([MAX]);
    mockFetchItems.mockResolvedValue(forMax());

    render(<RestaurantScreen />);
    await ready();

    expect(screen.queryByTestId('share-link')).toBeNull();
  });

  it('is not offered when signed out', async () => {
    const { getJwt } = jest.requireMock('../../lib/auth') as { getJwt: jest.Mock };
    getJwt.mockImplementationOnce(() => Promise.resolve(null));

    render(<RestaurantScreen />);
    await waitFor(() => expect(screen.getByText('Ninis Taqueria')).toBeOnTheScreen());

    expect(screen.queryByTestId('who-is-eating')).toBeNull();
    expect(mockFetchDiners).not.toHaveBeenCalled();
  });
});

describe('HiddenReasonChip on a diners menu (mobile)', () => {
  it('says whose restriction hid the dish', () => {
    render(
      <HiddenReasonChip
        reason={{
          kind: 'avoid_ingredient',
          ingredient_id: 'ing-peanut',
          ingredient_name: 'Peanut',
          ingredient_family: 'nut',
          diners: [{ id: MAX, name: 'Max' }],
        }}
      />,
    );

    expect(screen.getByTestId('chip-avoid_ingredient')).toHaveTextContent(
      'Contains nut (Peanut) · Max',
    );
  });
});
