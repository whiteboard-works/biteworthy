import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RestaurantSearch } from '../_RestaurantSearch';
import type { RestaurantSummary } from '../../../lib/restaurants';

const summary = (
  slug: string,
  name: string,
  city = 'Durango',
  coords: [number, number] | null = null,
): RestaurantSummary => ({
  id: slug,
  slug,
  name,
  status: 'published',
  web_path: `/restaurants/usa/colorado/${city.toLowerCase()}/${slug}`,
  city: { slug: city.toLowerCase(), name: city, region: 'Colorado' },
  logo_url: null,
  street: null,
  latitude: coords ? coords[0] : null,
  longitude: coords ? coords[1] : null,
  time_zone: null,
  hours: [],
});

const LIST = [
  summary('chamayo', 'Chamayo'),
  summary('zia-taqueria', 'Zia Taqueria'),
  summary('rgp-s-wraps', "RGP's Wraps"),
];

describe('RestaurantSearch', () => {
  it('shows the full list with no query', () => {
    render(<RestaurantSearch restaurants={LIST} />);
    expect(screen.getAllByTestId(/restaurant-card-/)).toHaveLength(3);
  });

  it('filters by name, case-insensitively', () => {
    render(<RestaurantSearch restaurants={LIST} />);
    fireEvent.change(screen.getByTestId('restaurant-search'), { target: { value: 'zia' } });
    const cards = screen.getAllByTestId(/restaurant-card-/);
    expect(cards).toHaveLength(1);
    expect(screen.getByTestId('restaurant-card-zia-taqueria')).toBeInTheDocument();
  });

  it('no-match query gets its own empty state, and Clear search restores the list', () => {
    render(<RestaurantSearch restaurants={LIST} />);
    fireEvent.change(screen.getByTestId('restaurant-search'), { target: { value: 'zzz' } });
    expect(screen.getByTestId('restaurants-empty')).toHaveTextContent(/No restaurants match/);

    fireEvent.click(screen.getByTestId('restaurants-clear-search'));
    // Controlled input: clearing must reset the box AND the list — the
    // uncontrolled defaultValue version left stale text after a clear.
    expect(screen.getByTestId('restaurant-search')).toHaveValue('');
    expect(screen.getAllByTestId(/restaurant-card-/)).toHaveLength(3);
  });

  it('keeps the add-a-menu empty state when the list itself is empty', () => {
    render(<RestaurantSearch restaurants={[]} />);
    expect(screen.getByTestId('restaurants-empty')).toHaveTextContent(/No published menus yet/);
    expect(screen.getByTestId('restaurants-empty-chat')).toBeInTheDocument();
  });
});

const MANY = Array.from({ length: 30 }, (_, i) =>
  summary(`spot-${i}`, `Spot ${String(i).padStart(2, '0')}`),
);

// A–Z order as the API sends it; Denver is ~235 mi from the Durango pins.
const TWO_CITIES = [
  summary('ajax', 'Ajax Diner', 'Denver', [39.7392, -104.9903]),
  summary('chamayo', 'Chamayo', 'Durango', [37.2925, -107.8738]),
  summary('zia-taqueria', 'Zia Taqueria', 'Durango', [37.2753, -107.8801]),
];
const IN_DURANGO = { latitude: 37.2753, longitude: -107.8801 };

const visibleCards = (): HTMLElement[] =>
  screen.queryAllByTestId(/^restaurant-card-/).filter((el) => !el.closest('[hidden]'));

const cardSlugs = (): string[] =>
  visibleCards().map((el) => el.getAttribute('data-testid')!.replace('restaurant-card-', ''));

function stubGeolocation(
  result: { latitude: number; longitude: number } | 'denied',
): ReturnType<typeof vi.fn> {
  const getCurrentPosition = vi.fn((ok: (p: unknown) => void, fail: (e: unknown) => void): void => {
    if (result === 'denied') fail({ code: 1, PERMISSION_DENIED: 1 });
    else ok({ coords: result });
  });
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true,
    value: { getCurrentPosition },
  });
  return getCurrentPosition;
}

function stubPermission(state: 'granted' | 'prompt'): void {
  Object.defineProperty(navigator, 'permissions', {
    configurable: true,
    value: { query: vi.fn(() => Promise.resolve({ state })) },
  });
}

afterEach(() => {
  Reflect.deleteProperty(navigator, 'permissions');
  window.history.replaceState(null, '', '/restaurants');
  window.localStorage.clear();
  Reflect.deleteProperty(navigator, 'geolocation');
});

describe('RestaurantSearch paging', () => {
  it('shows the first page, and Load more reveals the next until nothing is left', () => {
    render(<RestaurantSearch restaurants={MANY} />);
    expect(visibleCards()).toHaveLength(12);
    expect(screen.getByTestId('restaurants-count')).toHaveTextContent('Showing 12 of 30');
    // Paged, not dropped: crawlers and find-in-page still reach every card.
    expect(screen.getAllByTestId(/^restaurant-card-/)).toHaveLength(30);

    fireEvent.click(screen.getByTestId('restaurants-load-more'));
    expect(visibleCards()).toHaveLength(24);

    fireEvent.click(screen.getByTestId('restaurants-load-more'));
    expect(visibleCards()).toHaveLength(30);
    expect(screen.queryByTestId('restaurants-load-more')).not.toBeInTheDocument();
    expect(screen.queryByTestId('restaurants-show-all')).not.toBeInTheDocument();
  });

  it('Show all reveals every match in one tap', () => {
    render(<RestaurantSearch restaurants={MANY} />);
    fireEvent.click(screen.getByTestId('restaurants-show-all'));
    expect(visibleCards()).toHaveLength(30);
    expect(screen.getByTestId('restaurants-count')).toHaveTextContent('Showing 30 of 30');
  });

  it('a new search starts back at the first page', () => {
    render(<RestaurantSearch restaurants={MANY} />);
    fireEvent.click(screen.getByTestId('restaurants-show-all'));
    fireEvent.change(screen.getByTestId('restaurant-search'), { target: { value: 'spot' } });
    expect(visibleCards()).toHaveLength(12);
  });
});

describe('RestaurantSearch city filter', () => {
  it('is hidden when every restaurant is in one city', () => {
    render(<RestaurantSearch restaurants={LIST} />);
    expect(screen.queryByTestId('city-filter')).not.toBeInTheDocument();
  });

  it('narrows to the picked city, keeps it in the URL, and All restores the list', () => {
    render(<RestaurantSearch restaurants={TWO_CITIES} />);
    fireEvent.click(screen.getByTestId('city-filter-denver'));
    expect(cardSlugs()).toEqual(['ajax']);
    expect(window.location.search).toBe('?city=denver');

    fireEvent.click(screen.getByTestId('city-filter-all'));
    expect(cardSlugs()).toEqual(['ajax', 'chamayo', 'zia-taqueria']);
    expect(window.location.search).toBe('');
  });

  it('searches within the picked city, and Clear filters resets both', () => {
    render(<RestaurantSearch restaurants={TWO_CITIES} />);
    fireEvent.click(screen.getByTestId('city-filter-denver'));
    fireEvent.change(screen.getByTestId('restaurant-search'), { target: { value: 'zia' } });
    expect(screen.getByTestId('restaurants-empty')).toHaveTextContent(/in this city/);

    fireEvent.click(screen.getByTestId('restaurants-clear-search'));
    expect(cardSlugs()).toHaveLength(3);
  });

  it('preselects the city from a shared ?city= link', () => {
    window.history.replaceState(null, '', '/restaurants?city=durango');
    render(<RestaurantSearch restaurants={TWO_CITIES} />);
    expect(cardSlugs()).toEqual(['chamayo', 'zia-taqueria']);
    expect(screen.getByTestId('city-filter-durango')).toHaveAttribute('aria-pressed', 'true');
  });

  it('treats an unknown ?city= as All rather than an empty page', () => {
    window.history.replaceState(null, '', '/restaurants?city=atlantis');
    render(<RestaurantSearch restaurants={TWO_CITIES} />);
    expect(cardSlugs()).toHaveLength(3);
  });
});

describe('RestaurantSearch near me', () => {
  it('does not ask for a location until the person taps Near me', () => {
    const getCurrentPosition = stubGeolocation(IN_DURANGO);
    render(<RestaurantSearch restaurants={TWO_CITIES} />);
    expect(getCurrentPosition).not.toHaveBeenCalled();
    expect(cardSlugs()).toEqual(['ajax', 'chamayo', 'zia-taqueria']);
  });

  it('selects the nearest city and sorts closest first, with the distance shown', () => {
    stubGeolocation(IN_DURANGO);
    render(<RestaurantSearch restaurants={TWO_CITIES} />);
    fireEvent.click(screen.getByTestId('near-me'));

    expect(screen.getByTestId('city-filter-durango')).toHaveAttribute('aria-pressed', 'true');
    expect(cardSlugs()).toEqual(['zia-taqueria', 'chamayo']);
    expect(screen.getByTestId('restaurant-distance-chamayo')).toHaveTextContent('1.2 mi');

    // The whole list is still one tap away, nearest first.
    fireEvent.click(screen.getByTestId('city-filter-all'));
    expect(cardSlugs()).toEqual(['zia-taqueria', 'chamayo', 'ajax']);
  });

  it('a city the person picked wins over the nearest one', () => {
    stubGeolocation(IN_DURANGO);
    render(<RestaurantSearch restaurants={TWO_CITIES} />);
    fireEvent.click(screen.getByTestId('city-filter-denver'));
    fireEvent.click(screen.getByTestId('near-me'));
    expect(cardSlugs()).toEqual(['ajax']);
  });

  it('a search looks past the auto-selected city, so a place one city over is still found', () => {
    stubGeolocation(IN_DURANGO);
    render(<RestaurantSearch restaurants={TWO_CITIES} />);
    fireEvent.click(screen.getByTestId('near-me'));
    fireEvent.change(screen.getByTestId('restaurant-search'), { target: { value: 'ajax' } });
    expect(cardSlugs()).toEqual(['ajax']);
  });

  it('an unknown ?city= does not switch off the nearest-city default', () => {
    window.history.replaceState(null, '', '/restaurants?city=atlantis');
    stubGeolocation(IN_DURANGO);
    render(<RestaurantSearch restaurants={TWO_CITIES} />);
    fireEvent.click(screen.getByTestId('near-me'));
    expect(cardSlugs()).toEqual(['zia-taqueria', 'chamayo']);
  });

  it('remembers the choice, so a return visit sorts without another tap', async () => {
    stubGeolocation(IN_DURANGO);
    stubPermission('granted');
    const first = render(<RestaurantSearch restaurants={TWO_CITIES} />);
    fireEvent.click(screen.getByTestId('near-me'));
    first.unmount();

    render(<RestaurantSearch restaurants={TWO_CITIES} />);
    await waitFor(() => expect(cardSlugs()).toEqual(['zia-taqueria', 'chamayo']));
  });

  it('a return visit never raises a permission prompt on its own', async () => {
    const getCurrentPosition = stubGeolocation(IN_DURANGO);
    stubPermission('prompt');
    window.localStorage.setItem('bw_browse_near_me', 'on');
    render(<RestaurantSearch restaurants={TWO_CITIES} />);
    await Promise.resolve();
    await Promise.resolve();
    expect(getCurrentPosition).not.toHaveBeenCalled();
  });

  it('a failed attempt is not remembered', () => {
    stubGeolocation('denied');
    render(<RestaurantSearch restaurants={TWO_CITIES} />);
    fireEvent.click(screen.getByTestId('near-me'));
    expect(window.localStorage.getItem('bw_browse_near_me')).toBeNull();
  });

  it('stays A–Z and says why when location is blocked', () => {
    stubGeolocation('denied');
    render(<RestaurantSearch restaurants={TWO_CITIES} />);
    fireEvent.click(screen.getByTestId('near-me'));
    expect(screen.getByTestId('near-me-note')).toHaveTextContent(/blocked/);
    expect(cardSlugs()).toEqual(['ajax', 'chamayo', 'zia-taqueria']);
  });
});
