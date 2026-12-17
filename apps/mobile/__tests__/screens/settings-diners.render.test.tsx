const mockReplace = jest.fn();
const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  router: {
    push: (...args: unknown[]) => mockPush(...args),
    replace: (...args: unknown[]) => mockReplace(...args),
    back: jest.fn(),
  },
  useLocalSearchParams: () => ({}),
  Link: 'Link',
}));

const mockGetJwt = jest.fn();
jest.mock('../../lib/auth', () => ({
  getJwt: (...args: unknown[]) => mockGetJwt(...args),
}));

const mockFetchDiners = jest.fn();
const mockCreateDiner = jest.fn();
const mockUpdateDiner = jest.fn();
const mockDeleteDiner = jest.fn();
jest.mock('../../lib/api/diners', () => {
  class DinerError extends Error {
    readonly status: number;
    constructor(mockStatus: number, message: string) {
      super(message);
      this.name = 'DinerError';
      this.status = mockStatus;
    }
  }
  return {
    fetchDiners: (...args: unknown[]) => mockFetchDiners(...args),
    createDiner: (...args: unknown[]) => mockCreateDiner(...args),
    updateDiner: (...args: unknown[]) => mockUpdateDiner(...args),
    deleteDiner: (...args: unknown[]) => mockDeleteDiner(...args),
    DINER_NAME_MAX_LENGTH: 40,
    DinerError,
  };
});

const mockFetchDisclaimerAccepted = jest.fn();
jest.mock('../../lib/api/profile', () => ({
  ...jest.requireActual('../../lib/api/profile'),
  fetchDisclaimerAccepted: (...args: unknown[]) => mockFetchDisclaimerAccepted(...args),
}));

const mockSearchIngredients = jest.fn();
const mockFetchDietaryProfiles = jest.fn();
jest.mock('../../lib/api/onboarding', () => ({
  searchIngredients: (...args: unknown[]) => mockSearchIngredients(...args),
  fetchDietaryProfiles: (...args: unknown[]) => mockFetchDietaryProfiles(...args),
}));

import { Alert } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import DinersSettingsScreen from '../../app/settings/diners';
import { DinerError } from '../../lib/api/diners';

/**
 * Settings → People you order for. A diner's avoid list is a safety
 * filter, and the same diner can be open on another device — so the
 * property these tests hold is that an edit sends only the CHANGE
 * (`add_avoid_*` / `remove_avoid_*`), never the list this screen loaded.
 */

const max = {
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
const vegan = {
  id: 'p-vegan',
  slug: 'vegan',
  name: 'Vegan',
  description: 'No animal products',
  avoid_ingredient_ids: ['ing-egg'],
  avoid_tag_ids: ['tag-dairy'],
};

beforeEach(() => {
  mockReplace.mockClear();
  mockGetJwt.mockReset().mockResolvedValue('jwt-1');
  mockFetchDiners.mockReset().mockResolvedValue({ diners: [max], max: 10 });
  mockFetchDisclaimerAccepted.mockReset().mockResolvedValue(true);
  mockFetchDietaryProfiles.mockReset().mockResolvedValue([vegan]);
  mockSearchIngredients.mockReset().mockResolvedValue([]);
  mockCreateDiner.mockReset();
  mockDeleteDiner.mockReset().mockResolvedValue(undefined);
  mockUpdateDiner
    .mockReset()
    .mockImplementation(async (_id: string, patch: object) => ({ ...max, ...patch }));
});

const open = async () => {
  render(<DinersSettingsScreen />);
  await waitFor(() => expect(screen.getByTestId('diner-d-max')).toBeOnTheScreen());
  fireEvent.press(screen.getByTestId('edit-diner-d-max'));
};

describe('DinersSettingsScreen', () => {
  it('lists saved diners with what they avoid', async () => {
    render(<DinersSettingsScreen />);

    await waitFor(() => expect(screen.getByTestId('diner-d-max')).toBeOnTheScreen());
    expect(screen.getByText('Avoids 2 · balanced')).toBeOnTheScreen();
  });

  it('bounces to sign-in without a session', async () => {
    mockGetJwt.mockResolvedValue(null);
    render(<DinersSettingsScreen />);

    await waitFor(() =>
      expect(mockReplace).toHaveBeenCalledWith('/login?next=%2Fsettings%2Fdiners'),
    );
  });

  it('adds a diner by name', async () => {
    mockCreateDiner.mockResolvedValue({ ...max, id: 'd-ana', name: 'Ana' });
    render(<DinersSettingsScreen />);
    await waitFor(() => expect(screen.getByTestId('new-diner-name')).toBeOnTheScreen());

    fireEvent.changeText(screen.getByTestId('new-diner-name'), ' Ana ');
    fireEvent.press(screen.getByTestId('add-diner'));

    await waitFor(() => expect(mockCreateDiner).toHaveBeenCalledWith('Ana', 'jwt-1'));
    await waitFor(() => expect(screen.getByTestId('diner-d-ana')).toBeOnTheScreen());
  });

  // The link goes to the API as pasted; reading the avoid list out of it
  // is the server's job.
  it('sends a pasted share link with the name', async () => {
    mockCreateDiner.mockResolvedValue({ ...max, id: 'd-sam', name: 'Sam' });
    render(<DinersSettingsScreen />);
    await waitFor(() => expect(screen.getByTestId('new-diner-name')).toBeOnTheScreen());

    fireEvent.changeText(screen.getByTestId('new-diner-name'), 'Sam');
    fireEvent.changeText(
      screen.getByTestId('new-diner-link'),
      ' https://biteworthy.app/r/x?p=abc ',
    );
    fireEvent.press(screen.getByTestId('add-diner'));

    await waitFor(() =>
      expect(mockCreateDiner).toHaveBeenCalledWith('Sam', 'jwt-1', {
        shareLink: 'https://biteworthy.app/r/x?p=abc',
      }),
    );
    await waitFor(() => expect(screen.getByTestId('new-diner-link').props.value).toBe(''));
  });

  it('keeps the name and link in the form when the link is refused', async () => {
    mockCreateDiner.mockRejectedValue(
      new DinerError(422, 'That share link can\u2019t be used: expired'),
    );
    render(<DinersSettingsScreen />);
    await waitFor(() => expect(screen.getByTestId('new-diner-name')).toBeOnTheScreen());

    fireEvent.changeText(screen.getByTestId('new-diner-name'), 'Sam');
    fireEvent.changeText(screen.getByTestId('new-diner-link'), 'old-link');
    fireEvent.press(screen.getByTestId('add-diner'));

    await waitFor(() => expect(screen.getByTestId('diners-error')).toHaveTextContent(/expired/));
    expect(screen.getByTestId('new-diner-link').props.value).toBe('old-link');
    expect(screen.getByTestId('new-diner-name').props.value).toBe('Sam');
  });

  it('removing one avoid names just that one', async () => {
    await open();

    fireEvent.press(screen.getByTestId('diner-d-max-remove-contains-gluten'));

    await waitFor(() =>
      expect(mockUpdateDiner).toHaveBeenCalledWith(
        'd-max',
        { remove_avoid_tag_ids: ['tag-gluten'] },
        'jwt-1',
      ),
    );
  });

  it('adding an ingredient names just that one', async () => {
    mockSearchIngredients.mockResolvedValue([
      { id: 'ing-egg', slug: 'egg', name: 'Egg', path: 'egg', aliases: [], allergen: true },
    ]);
    await open();

    fireEvent.changeText(screen.getByTestId('diner-ingredient-search'), 'egg');
    await waitFor(() => expect(screen.getByTestId('diner-add-ingredient-egg')).toBeOnTheScreen());
    fireEvent.press(screen.getByTestId('diner-add-ingredient-egg'));

    await waitFor(() =>
      expect(mockUpdateDiner).toHaveBeenCalledWith(
        'd-max',
        { add_avoid_ingredient_ids: ['ing-egg'] },
        'jwt-1',
      ),
    );
  });

  // A diet adds its rules; it must never drop one the diner already had.
  it('applying a diet adds its rules without sending a replacement list', async () => {
    await open();
    await waitFor(() => expect(screen.getByTestId('diner-d-max-preset-vegan')).toBeOnTheScreen());

    fireEvent.press(screen.getByTestId('diner-d-max-preset-vegan'));

    await waitFor(() =>
      expect(mockUpdateDiner).toHaveBeenCalledWith(
        'd-max',
        { add_avoid_ingredient_ids: ['ing-egg'], add_avoid_tag_ids: ['tag-dairy'] },
        'jwt-1',
      ),
    );
    for (const [, patch] of mockUpdateDiner.mock.calls) {
      expect(patch).not.toHaveProperty('avoid_ingredient_ids');
      expect(patch).not.toHaveProperty('avoid_tag_ids');
    }
  });

  it('sets strictness on its own', async () => {
    await open();

    fireEvent.press(screen.getByTestId('diner-d-max-strictness-strict'));

    await waitFor(() =>
      expect(mockUpdateDiner).toHaveBeenCalledWith('d-max', { strictness: 'strict' }, 'jwt-1'),
    );
  });

  it('removes a diner only after confirming', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    await open();

    fireEvent.press(screen.getByTestId('remove-diner-d-max'));
    expect(mockDeleteDiner).not.toHaveBeenCalled();

    const buttons = alert.mock.calls[0]![2]!;
    buttons.find((b) => b.style === 'destructive')!.onPress!();

    await waitFor(() => expect(mockDeleteDiner).toHaveBeenCalledWith('d-max', 'jwt-1'));
    await waitFor(() => expect(screen.queryByTestId('diner-d-max')).toBeNull());
    alert.mockRestore();
  });

  it("shows the API's reason when a save is refused", async () => {
    mockUpdateDiner.mockRejectedValue(new DinerError(422, 'Name has already been taken'));
    await open();

    fireEvent.press(screen.getByTestId('diner-d-max-strictness-strict'));

    await waitFor(() =>
      expect(screen.getByTestId('diners-error')).toHaveTextContent('Name has already been taken'),
    );
    // Also in the open card, where the tap was made.
    expect(screen.getByTestId('diner-d-max-error')).toHaveTextContent(
      'Name has already been taken',
    );
  });

  it('stops offering "add" at the cap', async () => {
    mockFetchDiners.mockResolvedValue({ diners: [max], max: 1 });
    render(<DinersSettingsScreen />);

    await waitFor(() => expect(screen.getByTestId('diners-at-cap')).toBeOnTheScreen());
    expect(screen.queryByTestId('add-diner')).toBeNull();
  });

  // Legal E1: an avoid list is a safety filter, and the disclaimer about
  // what a filter can miss comes before anyone is offered one.
  it('asks for the allergen disclaimer before offering diners', async () => {
    mockFetchDisclaimerAccepted.mockResolvedValue(false);
    render(<DinersSettingsScreen />);

    await waitFor(() => expect(screen.getByTestId('diners-needs-disclaimer')).toBeOnTheScreen());
    expect(screen.queryByTestId('add-diner')).toBeNull();
    expect(screen.queryByTestId('diner-d-max')).toBeNull();
  });
});
