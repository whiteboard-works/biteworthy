const mockPush = jest.fn();
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  router: {
    push: (...args: unknown[]) => mockPush(...args),
    replace: jest.fn(),
    back: jest.fn(),
  },
  useLocalSearchParams: () => mockParams,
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
const forMax = () => menu({ source: 'diners', diners: [{ id: MAX, name: 'Max' }] }, []);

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
