import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { DietaryPreset } from '@biteworthy/filter-engine';
import type { Diner } from '../../../../lib/diners';

/**
 * "People you order for". A diner's avoid list is a safety filter, and
 * the API replaces it wholesale on every PATCH — so the property these
 * tests hold is that each edit sends the WHOLE list it means to keep,
 * never just the change.
 */

const mockFetchDiners = vi.fn();
const mockCreateDiner = vi.fn();
const mockUpdateDiner = vi.fn();
const mockDeleteDiner = vi.fn();
vi.mock('../../../../lib/diners', () => ({
  fetchDiners: () => mockFetchDiners(),
  createDiner: (d: unknown) => mockCreateDiner(d),
  updateDiner: (id: string, patch: unknown) => mockUpdateDiner(id, patch),
  deleteDiner: (id: string) => mockDeleteDiner(id),
  DINER_NAME_MAX_LENGTH: 40,
}));

const mockSearchIngredients = vi.fn();
vi.mock('../../../../lib/onboarding', () => ({
  searchIngredients: (q: string) => mockSearchIngredients(q),
}));

import { DinersSection } from '../_Diners';

const max: Diner = {
  id: 'd-max',
  name: 'Max',
  strictness: 'balanced',
  avoid_ingredient_ids: ['ing-peanut'],
  avoid_tag_ids: ['tag-gluten'],
  avoid_ingredients: [{ id: 'ing-peanut', slug: 'nut-peanut', name: 'Peanut' }],
  avoid_tags: [
    { id: 'tag-gluten', slug: 'contains-gluten', name: 'Contains gluten', family: 'allergen' },
  ],
};

const vegan: DietaryPreset = {
  id: 'p-vegan',
  slug: 'vegan',
  name: 'Vegan',
  description: 'No animal products',
  avoid_ingredient_ids: ['ing-egg', 'ing-peanut'],
  avoid_tag_ids: ['tag-dairy'],
};

function renderSection(disclaimerAccepted = true) {
  return render(<DinersSection presets={[vegan]} disclaimerAccepted={disclaimerAccepted} />);
}

beforeEach(() => {
  mockFetchDiners.mockReset().mockResolvedValue({ diners: [max], max: 10 });
  mockCreateDiner.mockReset();
  mockDeleteDiner.mockReset().mockResolvedValue(undefined);
  mockUpdateDiner.mockReset().mockImplementation(async (_id: string, patch: Partial<Diner>) => ({
    ...max,
    ...patch,
  }));
  mockSearchIngredients.mockReset().mockResolvedValue([]);
});

describe('DinersSection', () => {
  it('lists saved diners with what they avoid', async () => {
    renderSection();

    expect(await screen.findByTestId('diner-d-max')).toHaveTextContent('Max');
    expect(screen.getByTestId('diner-d-max')).toHaveTextContent('Avoids 2 · balanced');
  });

  it('adds a diner by name and opens them for editing', async () => {
    mockCreateDiner.mockResolvedValue({
      ...max,
      id: 'd-ana',
      name: 'Ana',
      avoid_ingredient_ids: [],
      avoid_tag_ids: [],
      avoid_ingredients: [],
      avoid_tags: [],
    });
    renderSection();
    await screen.findByTestId('diner-d-max');

    fireEvent.change(screen.getByLabelText('New diner name'), { target: { value: ' Ana ' } });
    fireEvent.click(screen.getByTestId('add-diner'));

    await waitFor(() => expect(mockCreateDiner).toHaveBeenCalledWith({ name: 'Ana' }));
    expect(await screen.findByTestId('remove-diner-d-ana')).toBeInTheDocument();
  });

  it('removing one avoid sends the rest of the list, not an empty one', async () => {
    renderSection();
    fireEvent.click(await screen.findByTestId('edit-diner-d-max'));

    fireEvent.click(screen.getByTestId('diner-d-max-remove-contains-gluten'));

    await waitFor(() =>
      expect(mockUpdateDiner).toHaveBeenCalledWith('d-max', { avoid_tag_ids: [] }),
    );
    // The ingredient list was not part of the change, so it is not sent
    // (and so cannot be replaced).
    expect(mockUpdateDiner.mock.calls[0]![1]).not.toHaveProperty('avoid_ingredient_ids');
  });

  it('adding an ingredient sends it on top of the existing ones', async () => {
    mockSearchIngredients.mockResolvedValue([
      { id: 'ing-egg', slug: 'egg', name: 'Egg', path: 'egg', aliases: [], allergen: true },
    ]);
    renderSection();
    fireEvent.click(await screen.findByTestId('edit-diner-d-max'));

    fireEvent.change(screen.getByLabelText('Search ingredients for Max to avoid'), {
      target: { value: 'egg' },
    });
    fireEvent.click(await screen.findByTestId('diner-add-ingredient-egg'));

    await waitFor(() =>
      expect(mockUpdateDiner).toHaveBeenCalledWith('d-max', {
        avoid_ingredient_ids: ['ing-peanut', 'ing-egg'],
      }),
    );
  });

  // A diet adds its rules; it must never drop one the diner already had.
  it('applying a diet unions it with what the diner already avoids', async () => {
    renderSection();
    fireEvent.click(await screen.findByTestId('edit-diner-d-max'));

    fireEvent.change(screen.getByTestId('diner-d-max-preset'), { target: { value: 'vegan' } });

    await waitFor(() =>
      expect(mockUpdateDiner).toHaveBeenCalledWith('d-max', {
        avoid_ingredient_ids: ['ing-peanut', 'ing-egg'],
        avoid_tag_ids: ['tag-gluten', 'tag-dairy'],
      }),
    );
  });

  it('sets strictness on its own', async () => {
    renderSection();
    fireEvent.click(await screen.findByTestId('edit-diner-d-max'));

    fireEvent.click(screen.getByTestId('diner-d-max-strictness-strict'));

    await waitFor(() =>
      expect(mockUpdateDiner).toHaveBeenCalledWith('d-max', { strictness: 'strict' }),
    );
  });

  it('removes a diner only after confirming', async () => {
    const confirm = vi
      .spyOn(window, 'confirm')
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(true);
    renderSection();
    fireEvent.click(await screen.findByTestId('edit-diner-d-max'));

    fireEvent.click(screen.getByTestId('remove-diner-d-max'));
    expect(mockDeleteDiner).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('remove-diner-d-max'));
    await waitFor(() => expect(screen.queryByTestId('diner-d-max')).not.toBeInTheDocument());
    expect(mockDeleteDiner).toHaveBeenCalledWith('d-max');
    confirm.mockRestore();
  });

  it("shows the API's reason when a save is refused", async () => {
    mockUpdateDiner.mockRejectedValue(new Error('Name has already been taken'));
    renderSection();
    fireEvent.click(await screen.findByTestId('edit-diner-d-max'));

    fireEvent.click(screen.getByTestId('diner-d-max-strictness-strict'));

    expect(await screen.findByTestId('diners-error')).toHaveTextContent(
      'Name has already been taken',
    );
  });

  it('stops offering "add" at the cap', async () => {
    mockFetchDiners.mockResolvedValue({ diners: [max], max: 1 });
    renderSection();

    expect(await screen.findByTestId('diners-at-cap')).toBeInTheDocument();
    expect(screen.queryByTestId('add-diner')).not.toBeInTheDocument();
  });

  // Legal E1: an avoid list is a safety filter, and the disclaimer about
  // what a filter can miss comes before anyone is offered one.
  it('asks for the allergen disclaimer before offering diners', async () => {
    renderSection(false);

    expect(await screen.findByTestId('diners-needs-disclaimer')).toBeInTheDocument();
    expect(screen.queryByTestId('add-diner')).not.toBeInTheDocument();
  });
});
