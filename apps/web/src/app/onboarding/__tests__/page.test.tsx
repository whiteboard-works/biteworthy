import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

/**
 * Taste-first onboarding: one screen of likes and dislikes that works
 * with no account. What matters here is where the picks go (the profile
 * when signed in, this browser when not), that opening the screen never
 * wipes picks it did not show, and that the copy says it is about taste.
 */

const mockReplace = vi.fn();
const mockGet = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: mockReplace }),
  useSearchParams: () => ({ get: mockGet }),
}));

const mockFetchTags = vi.fn();
const mockSearchIngredients = vi.fn();
const mockSaveTaste = vi.fn();
vi.mock('../../../lib/onboarding', () => ({
  fetchTags: (...a: unknown[]) => mockFetchTags(...a),
  searchIngredients: (...a: unknown[]) => mockSearchIngredients(...a),
  saveTaste: (...a: unknown[]) => mockSaveTaste(...a),
  ONBOARDED_HINT_KEY: 'bw_onboarded_hint',
}));

class NotSignedInError extends Error {}
const mockFetchProfile = vi.fn();
vi.mock('../../../lib/profile', () => ({
  fetchProfile: () => mockFetchProfile(),
  get NotSignedInError() {
    return NotSignedInError;
  },
}));

const mockTrack = vi.fn();
vi.mock('../../_PostHogProvider', () => ({
  useTracker: () => ({ track: mockTrack }),
}));

import OnboardingPage from '../page';
import { rememberedGuestTaste, saveGuestTaste } from '../../../lib/taste';

const THAI = {
  id: '33333333-3333-4333-8333-333333333333',
  slug: 'cuisine-thai',
  name: 'Thai',
  family: 'cuisine',
};
const OLIVE_ID = '22222222-2222-4222-8222-222222222222';
const OLIVES = {
  id: OLIVE_ID,
  slug: 'olive',
  name: 'Olives',
  path: 'olive',
  aliases: [],
  allergen: false,
};
const ITALIAN_ID = '44444444-4444-4444-8444-444444444444';
const MOZZ_ID = '55555555-5555-4555-8555-555555555555';
const emptyProfile = {
  liked_ingredient_ids: [],
  disliked_ingredient_ids: [],
  liked_tag_ids: [],
  disliked_tag_ids: [],
  liked_ingredients: [],
  disliked_ingredients: [],
};

beforeEach(() => {
  mockReplace.mockReset();
  mockGet.mockReset().mockReturnValue(null);
  mockTrack.mockReset();
  mockFetchTags.mockReset().mockResolvedValue([THAI]);
  mockSearchIngredients.mockReset().mockResolvedValue([OLIVES]);
  mockSaveTaste.mockReset().mockResolvedValue(undefined);
  mockFetchProfile.mockReset().mockRejectedValue(new NotSignedInError());
});

afterEach(() => {
  saveGuestTaste(null);
  window.localStorage.clear();
});

async function ready() {
  render(<OnboardingPage />);
  await waitFor(() => expect(screen.getByTestId('save-taste')).toBeEnabled());
}

describe('OnboardingPage (taste-first)', () => {
  it('says it is about taste and is not an allergy filter', async () => {
    await ready();
    expect(screen.getByText('What do you usually order?')).toBeInTheDocument();
    expect(screen.getByTestId('taste-not-safety')).toHaveTextContent('it is not an allergy filter');
  });

  describe('signed out', () => {
    it('keeps a like and a dislike in this browser and goes to the menus, with no account', async () => {
      await ready();
      fireEvent.click(await screen.findByTestId('taste-tag-cuisine-thai'));
      fireEvent.change(screen.getByLabelText('taste-ingredient-search'), {
        target: { value: 'oliv' },
      });
      const olives = await screen.findByTestId('taste-ing-olive');
      fireEvent.click(olives); // love
      fireEvent.click(olives); // skip
      expect(screen.getByTestId(`taste-picked-${OLIVE_ID}`)).toHaveTextContent('✕ Olives');

      fireEvent.click(screen.getByTestId('save-taste'));

      await waitFor(() =>
        expect(mockReplace).toHaveBeenCalledWith('/restaurants?from_onboarding=1'),
      );
      expect(mockSaveTaste).not.toHaveBeenCalled();
      expect(rememberedGuestTaste()).toEqual({
        likedIngredientIds: [],
        dislikedIngredientIds: [OLIVE_ID],
        likedTagIds: [THAI.id],
        dislikedTagIds: [],
      });
      // A count only: what was picked never goes to analytics.
      expect(mockTrack).toHaveBeenCalledWith('profile_set', { taste_signal_count: 2 });
    });

    it('opens with the picks already in this browser, named, so a save cannot drop them', async () => {
      saveGuestTaste({
        likedIngredientIds: [],
        dislikedIngredientIds: [OLIVE_ID],
        likedTagIds: [],
        dislikedTagIds: [],
      });
      window.localStorage.setItem('bw_taste_names', JSON.stringify({ [OLIVE_ID]: 'Olives' }));

      await ready();

      expect(screen.getByTestId(`taste-picked-${OLIVE_ID}`)).toHaveTextContent('✕ Olives');
    });

    it('returns to the menu the visitor came from', async () => {
      mockGet.mockImplementation((key: string) =>
        key === 'next' ? '/restaurants/usa/colorado/durango/ninis?profile=vegan' : null,
      );
      await ready();
      fireEvent.click(screen.getByTestId('save-taste'));
      await waitFor(() =>
        expect(mockReplace).toHaveBeenCalledWith(
          '/restaurants/usa/colorado/durango/ninis?profile=vegan',
        ),
      );
    });

    it('refuses a next that leaves the site', async () => {
      mockGet.mockImplementation((key: string) =>
        key === 'next' ? 'https://evil.example/' : null,
      );
      await ready();
      fireEvent.click(screen.getByTestId('save-taste'));
      await waitFor(() =>
        expect(mockReplace).toHaveBeenCalledWith('/restaurants?from_onboarding=1'),
      );
    });
  });

  describe('signed in', () => {
    it('saves only the taste lists to the profile, so avoid lists are never touched', async () => {
      mockFetchProfile.mockResolvedValue(emptyProfile);
      await ready();
      fireEvent.click(await screen.findByTestId('taste-tag-cuisine-thai'));
      fireEvent.click(screen.getByTestId('save-taste'));

      await waitFor(() => expect(mockReplace).toHaveBeenCalled());
      expect(mockSaveTaste).toHaveBeenCalledWith({
        liked_tag_ids: [THAI.id],
        disliked_tag_ids: [],
        liked_ingredient_ids: [],
        disliked_ingredient_ids: [],
      });
    });

    it('opens with the saved picks, so adding one does not wipe the rest', async () => {
      mockFetchProfile.mockResolvedValue({
        ...emptyProfile,
        disliked_ingredient_ids: [OLIVE_ID],
        disliked_ingredients: [{ id: OLIVE_ID, slug: 'olive', name: 'Olives' }],
      });
      await ready();
      fireEvent.click(await screen.findByTestId('taste-tag-cuisine-thai'));
      fireEvent.click(screen.getByTestId('save-taste'));

      await waitFor(() => expect(mockSaveTaste).toHaveBeenCalled());
      expect(mockSaveTaste.mock.calls[0]![0]).toMatchObject({
        liked_tag_ids: [THAI.id],
        disliked_ingredient_ids: [OLIVE_ID],
      });
    });

    it('carries picks made before signing up into the account, then clears the browser copy', async () => {
      saveGuestTaste({
        likedIngredientIds: [],
        dislikedIngredientIds: [OLIVE_ID],
        likedTagIds: [],
        dislikedTagIds: [],
      });
      mockFetchProfile.mockResolvedValue(emptyProfile);
      await ready();
      await screen.findByTestId(`taste-picked-${OLIVE_ID}`);
      fireEvent.click(screen.getByTestId('save-taste'));

      await waitFor(() => expect(mockReplace).toHaveBeenCalled());
      expect(mockSaveTaste.mock.calls[0]![0]).toMatchObject({
        disliked_ingredient_ids: [OLIVE_ID],
      });
      expect(rememberedGuestTaste()).toBeNull();
    });

    it('keeps the picks in the browser if the session ended while the screen was open', async () => {
      mockFetchProfile.mockResolvedValue(emptyProfile);
      mockSaveTaste.mockRejectedValue(new Error('saveTaste failed: 401 null'));
      await ready();
      fireEvent.click(await screen.findByTestId('taste-tag-cuisine-thai'));
      fireEvent.click(screen.getByTestId('save-taste'));

      await waitFor(() => expect(mockReplace).toHaveBeenCalled());
      expect(rememberedGuestTaste()?.likedTagIds).toEqual([THAI.id]);
    });
  });

  // A usual order stands for several likes: its tags come from the loaded
  // tags, its ingredients are looked up by name, and one the taxonomy
  // lacks is skipped. Unpicking takes them back.
  it('turns a usual order into likes, and takes them back when unpicked', async () => {
    mockFetchTags.mockResolvedValue([
      THAI,
      { id: ITALIAN_ID, slug: 'italian', name: 'Italian', family: 'cuisine' },
    ]);
    mockSearchIngredients.mockImplementation(async (q: string) =>
      q === 'Mozzarella'
        ? [{ ...OLIVES, id: MOZZ_ID, slug: 'mozzarella', name: 'Mozzarella' }]
        : [],
    );
    await ready();
    const pizza = screen.getByTestId('usual-order-pizza');

    await waitFor(() => expect(pizza).toBeEnabled());
    // Margherita also stands for Italian and mozzarella: unpicking pizza keeps them.
    const margherita = screen.getByTestId('usual-order-margherita');
    fireEvent.click(margherita);
    await waitFor(() => expect(margherita).toHaveAttribute('data-state', 'liked'));
    fireEvent.click(pizza);
    await waitFor(() => expect(pizza).toHaveAttribute('data-state', 'liked'));
    fireEvent.click(pizza);
    expect(screen.getByTestId(`taste-picked-${MOZZ_ID}`)).toBeInTheDocument();
    fireEvent.click(margherita);
    await waitFor(() =>
      expect(screen.queryByTestId(`taste-picked-${MOZZ_ID}`)).not.toBeInTheDocument(),
    );

    fireEvent.click(pizza);
    await waitFor(() => expect(screen.getByTestId(`taste-picked-${MOZZ_ID}`)).toBeInTheDocument());
    expect(pizza).toHaveAttribute('data-state', 'liked');
    fireEvent.click(screen.getByTestId('save-taste'));
    await waitFor(() => expect(mockReplace).toHaveBeenCalled());
    expect(rememberedGuestTaste()).toEqual({
      likedIngredientIds: [MOZZ_ID],
      dislikedIngredientIds: [],
      likedTagIds: [ITALIAN_ID],
      dislikedTagIds: [],
    });

    fireEvent.click(pizza);
    await waitFor(() =>
      expect(screen.queryByTestId(`taste-picked-${MOZZ_ID}`)).not.toBeInTheDocument(),
    );
  });

  it('keeps a like that was there before the dish was picked and unpicked', async () => {
    mockFetchTags.mockResolvedValue([
      { id: ITALIAN_ID, slug: 'italian', name: 'Italian', family: 'cuisine' },
    ]);
    mockSearchIngredients.mockResolvedValue([]);
    await ready();
    fireEvent.click(await screen.findByTestId('taste-tag-italian'));
    const pasta = screen.getByTestId('usual-order-pasta');
    await waitFor(() => expect(pasta).toBeEnabled());

    fireEvent.click(pasta);
    await waitFor(() => expect(pasta).toHaveAttribute('data-state', 'liked'));
    fireEvent.click(pasta);

    expect(screen.getByTestId('taste-tag-italian')).toHaveAttribute('data-state', 'liked');
  });

  it('does not save while a picked dish is still being looked up', async () => {
    mockSearchIngredients.mockReturnValue(new Promise(() => {}));
    await ready();
    const tacos = screen.getByTestId('usual-order-tacos');
    await waitFor(() => expect(tacos).toBeEnabled());

    fireEvent.click(tacos);

    await waitFor(() => expect(screen.getByTestId('save-taste')).toBeDisabled());
  });

  it('does not offer a save over picks it could not load', async () => {
    mockFetchProfile.mockRejectedValue(new Error('fetchProfile failed: 500'));
    render(<OnboardingPage />);
    expect(await screen.findByText(/Could not load your picks/)).toBeInTheDocument();
    expect(screen.queryByTestId('save-taste')).not.toBeInTheDocument();
  });

  it('skip leaves without saving anything', async () => {
    await ready();
    fireEvent.click(await screen.findByTestId('taste-tag-cuisine-thai'));
    fireEvent.click(screen.getByTestId('skip-taste'));
    expect(mockReplace).toHaveBeenCalledWith('/restaurants');
    expect(rememberedGuestTaste()).toBeNull();
  });
});
