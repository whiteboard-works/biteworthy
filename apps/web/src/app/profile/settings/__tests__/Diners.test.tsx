import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { DietaryPreset } from '@biteworthy/filter-engine';
import type { Diner } from '../../../../lib/diners';

/**
 * "People you order for". A diner's avoid list is a safety filter, and
 * the same diner can be open in another tab or on another device. So the
 * property these tests hold is that an edit sends only the CHANGE
 * (`add_avoid_*` / `remove_avoid_*`), never the list this page loaded.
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

  // The link goes to the API as pasted. Reading the avoid list out of it
  // is the server's job; a copy of that here would be a second decoder.
  it('sends a pasted share link with the name', async () => {
    mockCreateDiner.mockResolvedValue({ ...max, id: 'd-sam', name: 'Sam' });
    renderSection();
    await screen.findByTestId('diner-d-max');

    fireEvent.change(screen.getByLabelText('New diner name'), { target: { value: 'Sam' } });
    fireEvent.change(screen.getByTestId('new-diner-link'), {
      target: { value: ' https://biteworthy.app/r/ninis-1?p=abc ' },
    });
    fireEvent.click(screen.getByTestId('add-diner'));

    await waitFor(() =>
      expect(mockCreateDiner).toHaveBeenCalledWith({
        name: 'Sam',
        share_link: 'https://biteworthy.app/r/ninis-1?p=abc',
      }),
    );
    await waitFor(() => expect(screen.getByTestId('new-diner-link')).toHaveValue(''));
  });

  it('keeps the name and link in the form when the link is refused', async () => {
    mockCreateDiner.mockRejectedValue(new Error('That share link can\u2019t be used: expired'));
    renderSection();
    await screen.findByTestId('diner-d-max');

    fireEvent.change(screen.getByLabelText('New diner name'), { target: { value: 'Sam' } });
    fireEvent.change(screen.getByTestId('new-diner-link'), { target: { value: 'old-link' } });
    fireEvent.click(screen.getByTestId('add-diner'));

    await waitFor(() => expect(screen.getByText(/expired/)).toBeInTheDocument());
    expect(screen.getByTestId('new-diner-link')).toHaveValue('old-link');
    expect(screen.getByLabelText('New diner name')).toHaveValue('Sam');
  });

  it('removing one avoid names just that one', async () => {
    renderSection();
    fireEvent.click(await screen.findByTestId('edit-diner-d-max'));

    fireEvent.click(screen.getByTestId('diner-d-max-remove-contains-gluten'));

    await waitFor(() =>
      expect(mockUpdateDiner).toHaveBeenCalledWith('d-max', {
        remove_avoid_tag_ids: ['tag-gluten'],
      }),
    );
  });

  it('adding an ingredient names just that one', async () => {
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
        add_avoid_ingredient_ids: ['ing-egg'],
      }),
    );
  });

  // A diet adds its rules; it must never drop one the diner already had.
  it('applying a diet adds its rules without sending a replacement list', async () => {
    renderSection();
    fireEvent.click(await screen.findByTestId('edit-diner-d-max'));

    fireEvent.change(screen.getByTestId('diner-d-max-preset'), { target: { value: 'vegan' } });

    await waitFor(() =>
      expect(mockUpdateDiner).toHaveBeenCalledWith('d-max', {
        add_avoid_ingredient_ids: ['ing-egg', 'ing-peanut'],
        add_avoid_tag_ids: ['tag-dairy'],
      }),
    );
  });

  // The whole-list fields replace what is stored. Sent from a page that
  // loaded earlier, they would erase an allergen saved from another tab.
  it('never sends a whole avoid list from the form', async () => {
    renderSection();
    fireEvent.click(await screen.findByTestId('edit-diner-d-max'));

    fireEvent.click(screen.getByTestId('diner-d-max-remove-nut-peanut'));
    fireEvent.change(screen.getByTestId('diner-d-max-preset'), { target: { value: 'vegan' } });

    await waitFor(() => expect(mockUpdateDiner).toHaveBeenCalledTimes(2));
    for (const [, patch] of mockUpdateDiner.mock.calls) {
      expect(patch).not.toHaveProperty('avoid_ingredient_ids');
      expect(patch).not.toHaveProperty('avoid_tag_ids');
    }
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
