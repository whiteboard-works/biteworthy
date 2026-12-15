import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { tasteReasonLine, TopPicksRow, topPicksFromScores } from '../TopPicksRow';
import type { RestaurantItem } from '../../../../../../../lib/restaurants';

/**
 * Phase 8.3 — Top Picks row. Renders only from server-provided
 * taste_score/taste_reasons (Phase 8.2); anonymous payloads carry
 * null scores, so the row must vanish entirely — that's the
 * "anonymous unchanged" contract.
 */

const item = (overrides: Partial<RestaurantItem> & { id: string }): RestaurantItem => ({
  restaurant_id: 'rest-1',
  name: overrides.id,
  description: '',
  ingredient_ids: [],
  tag_ids: [],
  confidence: 'confirmed',
  menu_section_id: null,
  menu_section_name: null,
  status: 'visible',
  reasons: [],
  photo_url: null,
  ...overrides,
});

const scored = (id: string, taste_score: number) => item({ id, taste_score });

describe('topPicksFromScores', () => {
  it('returns [] below 3 positive-score items (no fake enthusiasm)', () => {
    expect(topPicksFromScores([scored('a', 2), scored('b', 1), scored('c', 0)])).toEqual([]);
  });

  it('returns [] when scores are null (anonymous / zero-signal payload)', () => {
    const items = [item({ id: 'a' }), item({ id: 'b' }), item({ id: 'c' })];
    expect(topPicksFromScores(items)).toEqual([]);
  });

  it('excludes hidden items even with positive scores', () => {
    const items = [
      scored('a', 3),
      scored('b', 2),
      { ...scored('hidden', 5), status: 'hidden' as const },
      scored('c', 1),
    ];
    expect(topPicksFromScores(items).map((i) => i.id)).toEqual(['a', 'b', 'c']);
  });

  it('caps at 5, sorted score desc → name asc', () => {
    const items = [
      scored('f', 1),
      scored('e', 2),
      scored('d', 3),
      scored('tie-z', 4),
      scored('tie-a', 4),
      scored('best', 5),
    ];
    expect(topPicksFromScores(items).map((i) => i.id)).toEqual([
      'best',
      'tie-a',
      'tie-z',
      'd',
      'e',
    ]);
  });
});

describe('tasteReasonLine', () => {
  it('joins tag + ingredient names into the "because you like…" line', () => {
    expect(
      tasteReasonLine([
        { kind: 'liked_tag', tag_id: 't1', tag_name: 'Spicy' },
        { kind: 'liked_ingredient', ingredient_id: 'i1', ingredient_name: 'Basil' },
      ]),
    ).toBe('Because you like Spicy & Basil');
  });

  it('handles a single name and null names', () => {
    expect(tasteReasonLine([{ kind: 'liked_tag', tag_id: 't1', tag_name: 'Spicy' }])).toBe(
      'Because you like Spicy',
    );
    expect(tasteReasonLine([{ kind: 'liked_tag', tag_id: 't1', tag_name: null }])).toBeNull();
    expect(tasteReasonLine(undefined)).toBeNull();
  });
});

describe('TopPicksRow', () => {
  const threePicks = [
    {
      ...scored('curry', 4),
      name: 'Spicy Basil Curry',
      taste_reasons: [
        { kind: 'liked_tag' as const, tag_id: 't1', tag_name: 'Spicy' },
        { kind: 'liked_ingredient' as const, ingredient_id: 'i1', ingredient_name: 'Basil' },
      ],
    },
    { ...scored('pad', 2), name: 'Pad Thai' },
    { ...scored('soup', 1), name: 'Tom Kha Soup' },
  ];

  it('renders the row with a reason line per pick at ≥3 positive scores', () => {
    render(
      <TopPicksRow
        items={threePicks}
        basePath="/restaurants/usa/colorado/durango/ninis"
        signedIn
      />,
    );

    expect(screen.getByTestId('top-picks')).toBeInTheDocument();
    expect(screen.getByText('Your best bets here')).toBeInTheDocument();
    expect(screen.getByTestId('pick-reason-curry')).toHaveTextContent(
      'Because you like Spicy & Basil',
    );
  });

  // Price and section tell a diner what the pick is and what it costs
  // before they open it; a chip with nothing behind it would be noise.
  it('shows price and menu-section chips when the dish has them, and nothing when not', () => {
    render(
      <TopPicksRow
        items={[
          {
            ...threePicks[0]!,
            menu_section_name: 'Curries',
            variants: [
              { size: 'Half', price_cents: 900, currency: 'USD' },
              { size: 'Full', price_cents: 1400, currency: 'USD' },
            ],
          },
          { ...threePicks[1]!, menu_section_name: 'Noodles', variants: [] },
          {
            ...threePicks[2]!,
            menu_section_name: null,
            variants: [{ size: null, price_cents: 750, currency: 'USD' }],
          },
        ]}
        basePath="/restaurants/usa/colorado/durango/ninis"
        signedIn
      />,
    );

    expect(screen.getByTestId('pick-price-curry')).toHaveTextContent('$9–$14');
    expect(screen.getByTestId('pick-section-curry')).toHaveTextContent('Curries');
    expect(screen.queryByTestId('pick-price-pad')).not.toBeInTheDocument();
    expect(screen.getByTestId('pick-section-pad')).toHaveTextContent('Noodles');
    expect(screen.getByTestId('pick-price-soup')).toHaveTextContent('$7.50');
    expect(screen.queryByTestId('pick-section-soup')).not.toBeInTheDocument();
  });

  it('gives photo-less picks a placeholder only when another pick has a photo', () => {
    const { rerender } = render(
      <TopPicksRow
        items={[
          { ...threePicks[0]!, photo_url: 'https://example.com/c.jpg' },
          ...threePicks.slice(1),
        ]}
        basePath="/restaurants/usa/colorado/durango/ninis"
        signedIn
      />,
    );
    expect(screen.getByTestId('pick-photo-placeholder-pad')).toBeInTheDocument();

    rerender(
      <TopPicksRow
        items={threePicks}
        basePath="/restaurants/usa/colorado/durango/ninis"
        signedIn
      />,
    );
    expect(screen.queryByTestId('pick-photo-placeholder-pad')).not.toBeInTheDocument();
  });

  it('"Why these?" toggles the explainer (taste ≠ safety copy)', () => {
    render(
      <TopPicksRow
        items={threePicks}
        basePath="/restaurants/usa/colorado/durango/ninis"
        signedIn
      />,
    );

    expect(screen.queryByTestId('why-these-explainer')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('why-these'));
    expect(screen.getByTestId('why-these-explainer')).toHaveTextContent(
      /about taste only: it says nothing about allergens/,
    );
  });

  it('links each pick to its item page', () => {
    render(
      <TopPicksRow
        items={threePicks}
        basePath="/restaurants/usa/colorado/durango/ninis"
        signedIn
      />,
    );
    const link = screen.getByTestId('top-pick-curry').querySelector('a');
    expect(link).toHaveAttribute('href', '/restaurants/usa/colorado/durango/ninis/items/curry');
  });

  it('offers an "Improve my picks" link to the taste screen and back to this menu', () => {
    render(
      <TopPicksRow
        items={threePicks}
        basePath="/restaurants/usa/colorado/durango/ninis"
        signedIn
      />,
    );
    expect(screen.getByTestId('improve-picks')).toHaveAttribute(
      'href',
      `/onboarding?next=${encodeURIComponent('/restaurants/usa/colorado/durango/ninis')}`,
    );
  });

  // Below the MIN_POSITIVE_PICKS threshold the row used to render nothing
  // at all — a near-empty strict menu or a brand-new signed-out visitor
  // saw no explanation for the missing section. Each empty case now
  // says why, tailored to what would actually unlock it.
  describe('empty state explains why, instead of silently rendering nothing', () => {
    it('signed-out visitor with nothing picked is sent to the taste screen, no account needed', () => {
      // An anonymous payload with no taste sent carries null scores on
      // every item.
      const anonymous = threePicks.map(({ taste_score: _score, taste_reasons: _r, ...rest }) => ({
        ...rest,
        taste_score: null,
      }));
      render(<TopPicksRow items={anonymous} basePath="/restaurants/usa/colorado/durango/ninis" />);
      expect(screen.queryByTestId('top-picks')).not.toBeInTheDocument();
      expect(screen.getByTestId('top-picks-no-taste')).toHaveTextContent(
        'Tell us a few things you like and we’ll rank this menu for you. No account needed.',
      );
      expect(screen.getByTestId('top-picks-taste-link')).toHaveAttribute(
        'href',
        `/onboarding?next=${encodeURIComponent('/restaurants/usa/colorado/durango/ninis')}`,
      );
    });

    // Coming back from the taste screen without the filter would show dishes it hid.
    it('keeps the diet preset on the trip to the taste screen', () => {
      const anonymous = threePicks.map(({ taste_score: _s, taste_reasons: _r, ...rest }) => ({
        ...rest,
        taste_score: null,
      }));
      render(
        <TopPicksRow
          items={anonymous}
          basePath="/restaurants/usa/colorado/durango/ninis"
          presetSlug="celiac"
        />,
      );
      expect(screen.getByTestId('top-picks-taste-link')).toHaveAttribute(
        'href',
        `/onboarding?next=${encodeURIComponent('/restaurants/usa/colorado/durango/ninis?profile=celiac')}`,
      );
    });

    it('keeps a share link token on the trip to the taste screen', () => {
      const anonymous = threePicks.map(({ taste_score: _s, taste_reasons: _r, ...rest }) => ({
        ...rest,
        taste_score: null,
      }));
      render(
        <TopPicksRow
          items={anonymous}
          basePath="/restaurants/usa/colorado/durango/ninis"
          profileToken="tok123"
        />,
      );
      expect(screen.getByTestId('top-picks-taste-link')).toHaveAttribute(
        'href',
        `/onboarding?next=${encodeURIComponent('/restaurants/usa/colorado/durango/ninis?p=tok123')}`,
      );
    });

    it('a signed-out visitor whose picks the server scored sees them, with no account', () => {
      render(<TopPicksRow items={threePicks} basePath="/restaurants/usa/colorado/durango/ninis" />);
      expect(screen.getByTestId('top-picks')).toBeInTheDocument();
      expect(screen.queryByTestId('top-picks-no-taste')).not.toBeInTheDocument();
    });

    it('signed-in visitor with no taste signals anywhere is nudged to rate dishes', () => {
      const noScores = threePicks.map(
        ({ taste_score: _score, taste_reasons: _r, ...rest }) => rest,
      );
      render(
        <TopPicksRow
          items={noScores}
          basePath="/restaurants/usa/colorado/durango/ninis"
          signedIn
        />,
      );
      expect(screen.queryByTestId('top-picks')).not.toBeInTheDocument();
      expect(screen.getByTestId('top-picks-no-signals')).toHaveTextContent(
        'Save or rate dishes you like and we’ll pick your best bets.',
      );
    });

    it('shows the row for a single match: a taste of two or three things rarely matches three dishes', () => {
      render(
        <TopPicksRow
          items={threePicks.slice(0, 1)}
          basePath="/restaurants/usa/colorado/durango/ninis"
          signedIn
        />,
      );
      expect(screen.getByTestId('top-picks')).toBeInTheDocument();
    });

    it('a scored menu with no match gets a quiet line, not a banner', () => {
      render(
        <TopPicksRow
          items={threePicks.map((item) => ({ ...item, taste_score: 0, taste_reasons: [] }))}
          basePath="/restaurants/usa/colorado/durango/ninis"
          signedIn
        />,
      );
      expect(screen.queryByTestId('top-picks')).not.toBeInTheDocument();
      expect(screen.queryByTestId('top-picks-no-signals')).not.toBeInTheDocument();
      expect(screen.getByTestId('top-picks-almost')).toHaveTextContent(
        'Nothing here matches what you like yet.',
      );
    });
  });
});
