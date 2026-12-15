import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import {
  HiddenReasonChip,
  RestaurantClient,
  RestaurantContactLine,
  TasteNotice,
} from '../RestaurantClient';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('../../../../../../_PostHogProvider', () => ({
  useTracker: () => ({ track: vi.fn() }),
}));
import type { Restaurant, RestaurantItem } from '../../../../../../../lib/restaurants';

/**
 * Phase post-5 — first JSX render tests for the web app.
 *
 * Targets the already-exported helpers (HiddenReasonChip, …) and the
 * taste-first menu page as a whole.
 *
 * The Phase 4.11.4 ItemRow photo_url contract isn't covered here —
 * ItemRow is a file-private component inside RestaurantClient, and
 * extracting it is a separate scoped follow-up. The infra wiring
 * has to land first; once it does, that follow-up is a small one
 * (~10 lines of render-test code).
 */

describe('HiddenReasonChip', () => {
  it('renders the avoid_ingredient label with name + family', () => {
    render(
      <HiddenReasonChip
        reason={{
          kind: 'avoid_ingredient',
          ingredient_id: 'ing-1',
          ingredient_name: 'Cheddar',
          ingredient_family: 'dairy',
        }}
      />,
    );
    expect(screen.getByTestId('chip-avoid_ingredient')).toBeInTheDocument();
    expect(screen.getByTestId('chip-avoid_ingredient')).toHaveTextContent(
      'Contains dairy (Cheddar)',
    );
  });

  it('renders the avoid_tag label with name + family', () => {
    render(
      <HiddenReasonChip
        reason={{
          kind: 'avoid_tag',
          tag_id: 'tag-1',
          tag_name: 'Contains Dairy',
          tag_family: 'allergen',
        }}
      />,
    );
    expect(screen.getByTestId('chip-avoid_tag')).toHaveTextContent(
      'Tagged allergen: Contains Dairy',
    );
  });

  it('renders the unconfirmed_strict label with the confidence value', () => {
    render(<HiddenReasonChip reason={{ kind: 'unconfirmed_strict', confidence: 'inferred' }} />);
    expect(screen.getByTestId('chip-unconfirmed_strict')).toHaveTextContent('inferred');
  });
});

describe('RestaurantContactLine', () => {
  const restaurant = (over: Partial<Restaurant>): Restaurant => ({
    id: 'r-1',
    slug: 'chamayo',
    name: 'Chamayo',
    about: null,
    phone: null,
    website: null,
    status: 'published',
    web_path: '/restaurants/usa/colorado/durango/chamayo',
    claimed_at: null,
    claimed_by_user_id: null,
    city: { id: 'c-1', slug: 'durango', name: 'Durango', region: 'Colorado' },
    time_zone: null,
    hours: [],
    logo_url: null,
    banner_url: null,
    ...over,
  });

  // "Confirm with the restaurant" is the disclaimer's ask — the page
  // should hand over the number instead of sending the user to Google.
  it('renders a dialable phone link and an external website link', () => {
    render(
      <RestaurantContactLine
        restaurant={restaurant({ phone: '(970) 555-0142', website: 'https://chamayo.example' })}
      />,
    );
    expect(screen.getByTestId('restaurant-phone')).toHaveAttribute('href', 'tel:9705550142');
    const site = screen.getByTestId('restaurant-website');
    expect(site).toHaveAttribute('href', 'https://chamayo.example');
    expect(site).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('drops extensions from the dial string — "ext 2" digits would misdial', () => {
    render(<RestaurantContactLine restaurant={restaurant({ phone: '(970) 555-0142 ext 2' })} />);
    expect(screen.getByTestId('restaurant-phone')).toHaveAttribute('href', 'tel:9705550142');
  });

  it('prefixes https:// on scheme-less websites so they cannot resolve as relative URLs', () => {
    render(<RestaurantContactLine restaurant={restaurant({ website: 'www.chamayo.example' })} />);
    expect(screen.getByTestId('restaurant-website')).toHaveAttribute(
      'href',
      'https://www.chamayo.example',
    );
  });

  it('renders nothing when the restaurant has neither', () => {
    render(<RestaurantContactLine restaurant={restaurant({})} />);
    expect(screen.queryByTestId('restaurant-contact')).toBeNull();
  });
});

describe('TasteNotice', () => {
  it('says the ranking is about taste and sends an allergy to the restaurant', () => {
    render(<TasteNotice />);
    expect(screen.getByTestId('taste-notice')).toHaveTextContent(
      /Ranked by taste, not checked for allergens.*for an allergy, ask the restaurant/,
    );
  });
});

// Taste-first: nothing to configure on a menu. The server still decides
// what is hidden, and this page only renders it.
describe('RestaurantClient', () => {
  const restaurant: Restaurant = {
    id: 'r-1',
    slug: 'chamayo',
    name: 'Chamayo',
    about: null,
    phone: null,
    website: null,
    status: 'published',
    web_path: '/restaurants/usa/colorado/durango/chamayo',
    claimed_at: null,
    claimed_by_user_id: null,
    city: { id: 'c-1', slug: 'durango', name: 'Durango', region: 'Colorado' },
    time_zone: null,
    hours: [],
    logo_url: null,
    banner_url: null,
  };
  const dish = (over: Partial<RestaurantItem>): RestaurantItem => ({
    id: 'item-1',
    restaurant_id: 'r-1',
    name: 'Pad Thai',
    description: 'Rice noodles.',
    confidence: 'confirmed',
    ingredient_ids: [],
    tag_ids: [],
    menu_section_id: null,
    menu_section_name: null,
    status: 'visible',
    reasons: [],
    photo_url: null,
    ...over,
  });
  const menu = (items: RestaurantItem[], source: 'none' | 'user_profile' = 'none') => ({
    restaurant_id: 'r-1',
    filter: {
      source,
      preset_slug: null,
      strictness: 'balanced' as const,
      avoid_ingredient_ids: [],
      avoid_tag_ids: [],
    },
    items,
  });
  const renderMenu = (
    items: RestaurantItem[],
    props: Partial<Parameters<typeof RestaurantClient>[0]> = {},
  ) =>
    render(
      <RestaurantClient
        slug="chamayo"
        basePath="/restaurants/usa/colorado/durango/chamayo"
        restaurant={restaurant}
        initialItems={menu(items)}
        {...props}
      />,
    );

  it('shows the whole menu with no strictness, filter badge or "who\'s eating" controls', () => {
    renderMenu([dish({}), dish({ id: 'item-2', name: 'Green Curry' })]);

    expect(screen.getByTestId('menu-summary')).toHaveTextContent('2 dishes.');
    expect(screen.getByTestId('taste-notice')).toBeInTheDocument();
    expect(screen.getByTestId('scan-menu-link')).toHaveAttribute(
      'href',
      '/restaurants/usa/colorado/durango/chamayo/scan',
    );
    for (const gone of ['strictness-toggle', 'filter-badge', 'share-link', 'who-is-eating']) {
      expect(screen.queryByTestId(gone)).not.toBeInTheDocument();
    }
    expect(screen.queryByTestId('allergen-notice')).not.toBeInTheDocument();
  });

  it('still renders what the server hid for an account that asked not to see it', () => {
    renderMenu([
      dish({}),
      dish({
        id: 'item-2',
        name: 'Cheese Plate',
        status: 'hidden',
        reasons: [
          {
            kind: 'avoid_ingredient',
            ingredient_id: 'ing-1',
            ingredient_name: 'Cheese',
            ingredient_family: 'Dairy',
          },
        ],
      }),
    ]);

    expect(screen.getByTestId('menu-summary')).toHaveTextContent('1 dish, plus 1 hidden.');
    // Not "not checked for allergens": that would contradict the hiding.
    expect(screen.getByTestId('taste-notice')).toHaveTextContent(
      /Dishes are hidden on a best guess.*for an allergy, ask the restaurant/,
    );
  });

  it('says an old diet or share link is out of date instead of pretending it applied', () => {
    renderMenu([dish({})], { presetInvalid: true });
    expect(screen.getByTestId('preset-invalid-notice')).toHaveTextContent(
      'That link is out of date, so what it asked for was not applied.',
    );
  });

  // A refused share link falls back to the reader's own saved list, so
  // the notice must not claim the menu is complete.
  it('does not call the menu full when a refused share link fell back to a saved list', () => {
    renderMenu(
      [
        dish({}),
        dish({
          id: 'item-2',
          name: 'Cheese Plate',
          status: 'hidden',
          reasons: [
            {
              kind: 'avoid_ingredient',
              ingredient_id: 'ing-1',
              ingredient_name: 'Cheese',
              ingredient_family: 'Dairy',
            },
          ],
        }),
      ],
      { shareTokenInvalid: true },
    );
    expect(screen.getByTestId('share-token-notice')).not.toHaveTextContent(/full menu/);
    expect(screen.getByTestId('menu-summary')).toHaveTextContent('1 dish, plus 1 hidden.');
  });
});
