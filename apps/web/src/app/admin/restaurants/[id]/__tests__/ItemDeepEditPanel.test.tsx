import type React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

/**
 * The admin deep-edit panel is how a dish that already reached the
 * menu gets corrected. Same discipline as the verify-flow editor:
 * only CHANGED facets travel (slug lists and the variant/modifier
 * arrays replace wholesale server-side, so resending an untouched one
 * would rewrite someone else's work), prices are typed in dollars and
 * sent as cents, and a nameless dish or junk price blocks the save
 * rather than reaching the API.
 */

vi.mock('../../../../../lib/onboarding', () => ({
  searchIngredients: vi.fn().mockResolvedValue([]),
  fetchTags: vi.fn().mockResolvedValue([]),
}));

import {
  ItemDeepEditPanel,
  draftBlockers,
  draftFromItem,
  editsFromDraft,
} from '../_ItemDeepEditPanel';
import type { AdminItemRow } from '../../../../../lib/admin/management';

const item = {
  id: 'i1',
  restaurant_id: 'r1',
  menu_section_id: null,
  name: 'Carne Asada',
  description: 'Grilled steak.',
  status: 'published',
  confidence: 'suggested',
  ingredient_count: 1,
  tag_count: 1,
  ingredients: [{ id: 'ing1', slug: 'meat-beef', name: 'Beef' }],
  tags: [{ id: 't1', slug: 'cuisine-mexican', name: 'Mexican', family: 'cuisine' }],
  modifiers: [{ id: 'm1', name: 'Add avocado', kind: 'addition', price_cents: 200 }],
  variants: [{ id: 'v1', size: null, price_cents: 450, currency: 'USD' }],
  created_at: '2026-07-31T00:00:00Z',
} as unknown as AdminItemRow;

const sections = [{ id: 's1', name: 'Tacos', menuName: 'Dinner' }];

beforeEach(() => {
  vi.clearAllMocks();
});

describe('editsFromDraft', () => {
  it('sends nothing when nothing changed', () => {
    const baseline = draftFromItem(item);
    expect(editsFromDraft(structuredClone(baseline), baseline)).toEqual({});
  });

  it('omits untouched facets so a concurrent edit is not overwritten', () => {
    const baseline = draftFromItem(item);
    const draft = structuredClone(baseline);
    draft.name = 'Carne Asada Taco';

    const edits = editsFromDraft(draft, baseline);

    expect(edits).toEqual({ name: 'Carne Asada Taco' });
    expect(edits).not.toHaveProperty('ingredient_slugs');
    expect(edits).not.toHaveProperty('variants');
    expect(edits).not.toHaveProperty('modifiers');
  });

  it('sends slug lists for chip changes and cents for prices', () => {
    const baseline = draftFromItem(item);
    const draft = structuredClone(baseline);
    draft.ingredientSlugs = ['meat-beef', 'vegetable-onion'];
    draft.variants = [{ size: 'large', price: '9.75', currency: 'USD' }];

    const edits = editsFromDraft(draft, baseline);

    expect(edits.ingredient_slugs).toEqual(['meat-beef', 'vegetable-onion']);
    expect(edits.variants).toEqual([{ size: 'large', price_cents: 975, currency: 'USD' }]);
  });

  /**
   * A half-typed price row must reach the server. Dropping it would
   * lose the admin's typing behind an affirmative Save, with no error
   * and nothing on screen to say it happened.
   */
  it('sends a size the admin typed even before they enter the amount', () => {
    const baseline = draftFromItem(item);
    const draft = structuredClone(baseline);
    draft.variants = [...baseline.variants, { size: 'Large', price: '', currency: 'USD' }];

    expect(editsFromDraft(draft, baseline).variants).toEqual([
      { size: null, price_cents: 450, currency: 'USD' },
      { size: 'Large', price_cents: null, currency: 'USD' },
    ]);
  });

  // A blank currency means "the restaurant's own": the server reads it off
  // the city, so a new price in São Paulo lands in BRL, not USD.
  it('leaves currency off a row with none so the server picks the local one', () => {
    const baseline = draftFromItem({ ...item, variants: [] } as unknown as AdminItemRow);
    const draft = structuredClone(baseline);
    draft.variants = [{ size: '', price: '24.90', currency: '' }];

    expect(editsFromDraft(draft, baseline).variants).toEqual([{ size: null, price_cents: 2490 }]);
  });

  // Re-scan writes size-only rows; editing a sibling must not delete them.
  it('preserves an existing size-only variant when another row is edited', () => {
    const withNullPrice = {
      ...item,
      variants: [
        { id: 'v1', size: 'Small', price_cents: 450, currency: 'USD' },
        { id: 'v2', size: 'Large', price_cents: null, currency: 'USD' },
      ],
    } as unknown as AdminItemRow;
    const baseline = draftFromItem(withNullPrice);
    const draft = structuredClone(baseline);
    draft.variants[0]!.price = '5.00';

    expect(editsFromDraft(draft, baseline).variants).toEqual([
      { size: 'Small', price_cents: 500, currency: 'USD' },
      { size: 'Large', price_cents: null, currency: 'USD' },
    ]);
  });

  it('drops a wholly empty row the admin added but never filled in', () => {
    const baseline = draftFromItem(item);
    const draft = structuredClone(baseline);
    draft.variants = [...baseline.variants, { size: '', price: '', currency: 'USD' }];

    expect(editsFromDraft(draft, baseline)).toEqual({});
  });

  it('carries currency through so a non-USD row is not rewritten to USD', () => {
    const mxn = {
      ...item,
      variants: [{ id: 'v1', size: null, price_cents: 1000, currency: 'MXN' }],
    } as unknown as AdminItemRow;
    const baseline = draftFromItem(mxn);
    const draft = structuredClone(baseline);
    draft.variants[0]!.price = '12.00';

    expect(editsFromDraft(draft, baseline).variants).toEqual([
      { size: null, price_cents: 1200, currency: 'MXN' },
    ]);
  });

  it('clears a description to null rather than storing an empty string', () => {
    const baseline = draftFromItem(item);
    const draft = structuredClone(baseline);
    draft.description = '   ';

    expect(editsFromDraft(draft, baseline).description).toBeNull();
  });

  it('clears a facet with an explicit empty array', () => {
    const baseline = draftFromItem(item);
    const draft = structuredClone(baseline);
    draft.tagSlugs = [];
    draft.modifiers = [];

    const edits = editsFromDraft(draft, baseline);

    expect(edits.tag_slugs).toEqual([]);
    expect(edits.modifiers).toEqual([]);
  });

  it('sends null to unset the section and an id to move it', () => {
    const baseline = draftFromItem({ ...item, menu_section_id: 's1' } as AdminItemRow);
    const cleared = structuredClone(baseline);
    cleared.sectionId = '';
    expect(editsFromDraft(cleared, baseline).menu_section_id).toBeNull();

    const moved = structuredClone(draftFromItem(item));
    moved.sectionId = 's1';
    expect(editsFromDraft(moved, draftFromItem(item)).menu_section_id).toBe('s1');
  });

  it('keeps a priceless modifier as null rather than dropping it', () => {
    const baseline = draftFromItem(item);
    const draft = structuredClone(baseline);
    draft.modifiers = [{ name: 'Side salad', kind: 'side', price: '' }];

    expect(editsFromDraft(draft, baseline).modifiers).toEqual([
      { name: 'Side salad', kind: 'side', price_cents: null },
    ]);
  });
});

describe('draftBlockers', () => {
  it('blocks a nameless dish, a junk price, and a nameless modifier', () => {
    const nameless = draftFromItem(item);
    nameless.name = '  ';
    expect(draftBlockers(nameless)).toMatch(/name/i);

    const badPrice = draftFromItem(item);
    badPrice.variants = [{ size: '', price: '8,95', currency: 'USD' }];
    expect(draftBlockers(badPrice)).toMatch(/8\.95/);

    const badModifier = draftFromItem(item);
    badModifier.modifiers = [{ name: ' ', kind: 'addition', price: '' }];
    expect(draftBlockers(badModifier)).toMatch(/modifier/i);
  });

  it('passes a clean draft', () => {
    expect(draftBlockers(draftFromItem(item))).toBeNull();
  });
});

describe('ItemDeepEditPanel', () => {
  const noop = () => undefined;

  function renderPanel(overrides: Partial<React.ComponentProps<typeof ItemDeepEditPanel>> = {}) {
    const props: React.ComponentProps<typeof ItemDeepEditPanel> = {
      itemId: 'i1',
      draft: draftFromItem(item),
      sections,
      busy: false,
      onChange: vi.fn(),
      onCancel: vi.fn(),
      onSave: vi.fn(),
      ...overrides,
    };
    render(<ItemDeepEditPanel {...props} />);
    return props;
  }

  it('renders existing chips, prices, modifiers and the section select', () => {
    renderPanel();

    expect(screen.getByTestId('remove-ingredients-i1-meat-beef')).toBeInTheDocument();
    expect(screen.getByTestId('remove-tags-i1-cuisine-mexican')).toBeInTheDocument();
    expect(screen.getByTestId('item-variant-price-i1-0')).toHaveValue('4.50');
    expect(screen.getByTestId('item-modifier-name-i1-0')).toHaveValue('Add avocado');
    expect(screen.getByTestId('item-section-i1')).toBeInTheDocument();
  });

  it("lets the admin change a price's currency", () => {
    const props = renderPanel();
    fireEvent.change(screen.getByTestId('item-variant-currency-i1-0'), {
      target: { value: 'BRL' },
    });
    expect(props.onChange).toHaveBeenCalledWith(
      expect.objectContaining({ variants: [expect.objectContaining({ currency: 'BRL' })] }),
    );
  });

  it("starts a new price in the dish's existing currency", () => {
    const draft = draftFromItem(item);
    draft.variants[0]!.currency = 'BRL';
    const props = renderPanel({ draft });
    fireEvent.click(screen.getByTestId('item-variant-add-i1'));
    expect(props.onChange).toHaveBeenCalledWith(
      expect.objectContaining({
        variants: [expect.anything(), { size: '', price: '', currency: 'BRL' }],
      }),
    );
  });

  it("starts a dish's first price in the restaurant's currency", () => {
    const props = renderPanel({ draft: { ...draftFromItem(item), variants: [] } });
    fireEvent.click(screen.getByTestId('item-variant-add-i1'));
    expect(props.onChange).toHaveBeenCalledWith(
      expect.objectContaining({ variants: [{ size: '', price: '', currency: '' }] }),
    );
  });

  it('removing a chip reports the shorter slug list', () => {
    const props = renderPanel();
    fireEvent.click(screen.getByTestId('remove-ingredients-i1-meat-beef'));
    expect(props.onChange).toHaveBeenCalledWith(expect.objectContaining({ ingredientSlugs: [] }));
  });

  it('disables Save while a blocker stands', () => {
    const blocked = draftFromItem(item);
    blocked.name = '';
    renderPanel({ draft: blocked });

    expect(screen.getByTestId('item-save-i1')).toBeDisabled();
    expect(screen.getByTestId('item-blocker-i1')).toBeInTheDocument();
  });

  it('offers discard and save affordances', () => {
    const props = renderPanel();

    fireEvent.click(screen.getByTestId('item-save-i1'));
    expect(props.onSave).toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('item-cancel-i1'));
    expect(props.onCancel).toHaveBeenCalled();
  });

  it('hides the section select when the restaurant has no sections', () => {
    renderPanel({ sections: [] });
    expect(screen.queryByTestId('item-section-i1')).not.toBeInTheDocument();
  });
});
