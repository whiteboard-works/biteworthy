import { afterEach, describe, expect, it } from 'vitest';
import {
  GUEST_TASTE_COOKIE,
  GUEST_TASTE_MAX_IDS,
  encodeGuestTaste,
  guestTasteParams,
  parseGuestTaste,
  rememberedGuestTaste,
  saveGuestTaste,
  type GuestTaste,
} from '../taste';

const ONION = '11111111-1111-4111-8111-111111111111';
const OLIVE = '22222222-2222-4222-8222-222222222222';
const SPICY = '33333333-3333-4333-8333-333333333333';

const taste: GuestTaste = {
  likedIngredientIds: [ONION],
  dislikedIngredientIds: [OLIVE],
  likedTagIds: [SPICY],
  dislikedTagIds: [],
};

afterEach(() => saveGuestTaste(null));

describe('guest taste cookie', () => {
  it('survives a round trip through the browser cookie', () => {
    saveGuestTaste(taste);
    expect(rememberedGuestTaste()).toEqual(taste);
  });

  it('keeps each id in the list it was saved to when earlier lists are empty', () => {
    const onlyDislikedTag = {
      ...taste,
      likedIngredientIds: [],
      dislikedIngredientIds: [],
      likedTagIds: [],
      dislikedTagIds: [SPICY],
    };
    expect(parseGuestTaste(encodeGuestTaste(onlyDislikedTag))).toEqual(onlyDislikedTag);
  });

  it('drops anything that is not an id, so a tampered cookie cannot reach the API', () => {
    expect(parseGuestTaste(`${ONION}~'; DROP TABLE items.olives`)?.likedIngredientIds).toEqual([
      ONION,
    ]);
    expect(parseGuestTaste('olives.onions')).toBeNull();
  });

  it('forgets the taste when it is cleared or empty', () => {
    saveGuestTaste(taste);
    saveGuestTaste({
      ...taste,
      likedIngredientIds: [],
      dislikedIngredientIds: [],
      likedTagIds: [],
    });
    expect(document.cookie).not.toContain(GUEST_TASTE_COOKIE);
    expect(rememberedGuestTaste()).toBeNull();
  });

  it('caps each list so the cookie stays under the 4 KB a browser will store', () => {
    const many = Array.from(
      { length: 60 },
      (_, i) => `${String(i).padStart(8, '0')}-1111-4111-8111-111111111111`,
    );
    const encoded = encodeGuestTaste({
      likedIngredientIds: many,
      dislikedIngredientIds: many,
      likedTagIds: many,
      dislikedTagIds: many,
    });
    expect(encoded.length).toBeLessThan(4000);
    expect(parseGuestTaste(encoded)?.likedIngredientIds).toHaveLength(GUEST_TASTE_MAX_IDS);
  });

  it('becomes the items endpoint params, leaving out empty lists', () => {
    expect(guestTasteParams(taste)).toEqual({
      liked_ingredient_ids: ONION,
      disliked_ingredient_ids: OLIVE,
      liked_tag_ids: SPICY,
    });
    expect(guestTasteParams(null)).toEqual({});
  });

  it('reads a hand-broken cookie as no taste instead of throwing', () => {
    document.cookie = 'bw_taste=%zz; Path=/';
    expect(rememberedGuestTaste()).toBeNull();
    saveGuestTaste(null);
  });
});
