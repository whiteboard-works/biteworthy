import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';

/**
 * WBW-203: `/restaurants` is the indexable restaurant list. An ItemList
 * JSON-LD that invents ratings or "safe" claims would be a medical/SEO
 * lie; one that omits the restaurants the page actually renders would
 * be invisible to crawlers. This pins the payload to name + url from
 * the summaries already on the page.
 */

const { mockFetchRestaurants } = vi.hoisted(() => ({
  mockFetchRestaurants: vi.fn(),
}));

vi.mock('../../../lib/restaurants', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../lib/restaurants')>();
  return {
    ...actual,
    fetchRestaurants: (...args: unknown[]) => mockFetchRestaurants(...args),
  };
});

vi.mock('../_OnboardingSuccess', () => ({
  OnboardingSuccess: () => null,
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn() }),
}));

import RestaurantsPage from '../page';
import type { RestaurantSummary } from '../../../lib/restaurants';

const restaurants: RestaurantSummary[] = [
  {
    id: 'r-1',
    slug: 'tacos',
    name: 'Tacos',
    status: 'published',
    web_path: '/restaurants/usa/colorado/durango/tacos',
    city: { slug: 'durango', name: 'Durango', region: 'Colorado' },
    street: '123 Main',
    latitude: 37.27,
    longitude: -107.88,
    time_zone: 'America/Denver',
    hours: [],
    logo_url: null,
  },
  {
    id: 'r-2',
    slug: 'hidden-spot',
    name: 'Hidden Spot',
    status: 'published',
    web_path: '/restaurants/usa/colorado/durango/hidden-spot',
    city: { slug: 'durango', name: 'Durango', region: 'Colorado' },
    street: null,
    latitude: null,
    longitude: null,
    time_zone: null,
    hours: [],
    logo_url: null,
  },
];

beforeEach(() => {
  mockFetchRestaurants.mockReset().mockResolvedValue(restaurants);
});

function parsedJsonLd(container: HTMLElement): unknown[] {
  return [...container.querySelectorAll('script[type="application/ld+json"]')].map((el) =>
    JSON.parse(el.innerHTML),
  );
}

describe('RestaurantsPage JSON-LD', () => {
  it('emits an ItemList of the restaurants shown, name and url only', async () => {
    const ui = await RestaurantsPage();
    const { container } = render(ui);

    const blocks = parsedJsonLd(container);
    const list = blocks.find(
      (
        b,
      ): b is {
        '@type': string;
        itemListElement: Array<{
          '@type': string;
          position: number;
          item: { '@type': string; name: string; url: string };
        }>;
      } =>
        typeof b === 'object' && b !== null && (b as { '@type'?: string })['@type'] === 'ItemList',
    );
    expect(list).toBeDefined();
    expect(list!.itemListElement).toHaveLength(2);

    const names = list!.itemListElement.map((el) => el.item.name);
    expect(names).toEqual(['Tacos', 'Hidden Spot']);

    for (const el of list!.itemListElement) {
      expect(el['@type']).toBe('ListItem');
      expect(el.item['@type']).toBe('Restaurant');
      expect(el.item.url).toMatch(/^https:\/\/bite-worthy\.com\/restaurants\//);
      expect(el.item).not.toHaveProperty('address');
      expect(el.item).not.toHaveProperty('aggregateRating');
      expect(JSON.stringify(el.item)).not.toMatch(/safe/i);
    }
  });

  it('omits ItemList when the browse fetch is empty', async () => {
    mockFetchRestaurants.mockResolvedValueOnce([]);
    const ui = await RestaurantsPage();
    const { container } = render(ui);
    expect(parsedJsonLd(container)).toEqual([]);
  });
});
