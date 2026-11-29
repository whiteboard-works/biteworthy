import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createDiner,
  deleteDiner,
  DEFAULT_SELECTION,
  DINER_SELECTION_KEY,
  fetchDiners,
  hasStoredSelection,
  loadSelection,
  saveSelection,
  selectionParam,
  toggleSelection,
  type Diner,
} from '../diners';
import { NotSignedInError } from '../profile';

const max: Diner = {
  id: 'd-max',
  name: 'Max',
  strictness: 'strict',
  avoid_ingredient_ids: [],
  avoid_tag_ids: [],
  avoid_ingredients: [],
  avoid_tags: [],
};

function respond(status: number, body?: unknown) {
  return vi.fn(async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  })) as unknown as typeof fetch;
}

afterEach(() => window.localStorage.clear());

describe('selectionParam', () => {
  // The plain request already filters for the reader, and it is the one
  // that records history — so "just me" must not become ?diners=me.
  it('sends nothing for the default table', () => {
    expect(selectionParam(DEFAULT_SELECTION)).toBeUndefined();
  });

  it('names everyone picked, the reader included', () => {
    expect(selectionParam(['me', 'd-max'])).toBe('me,d-max');
    expect(selectionParam(['d-max'])).toBe('d-max');
  });
});

describe('toggleSelection', () => {
  it('adds and removes a person', () => {
    expect(toggleSelection(['me'], 'd-max')).toEqual(['me', 'd-max']);
    expect(toggleSelection(['me', 'd-max'], 'me')).toEqual(['d-max']);
  });

  // An empty table would come back as an unfiltered-looking menu.
  it('never removes the last person', () => {
    expect(toggleSelection(['d-max'], 'd-max')).toEqual(['d-max']);
  });
});

describe('loadSelection', () => {
  it('restores the table picked last time', () => {
    saveSelection(['me', 'd-max']);
    expect(loadSelection([max])).toEqual(['me', 'd-max']);
  });

  // The API 404s on an unknown diner rather than filter without them, so a
  // stale id must not be sent in the first place.
  it('drops a diner who no longer exists, falling back to the reader', () => {
    saveSelection(['d-gone']);
    expect(loadSelection([max])).toEqual(['me']);
  });

  it('reads garbage as the default', () => {
    window.localStorage.setItem(DINER_SELECTION_KEY, '{not json');
    expect(loadSelection([max])).toEqual(['me']);
  });

  it('knows whether a table other than the reader alone was left set', () => {
    expect(hasStoredSelection()).toBe(false);
    saveSelection(['d-max']);
    expect(hasStoredSelection()).toBe(true);
  });

  it('forgets the selection once it is back to the default', () => {
    saveSelection(['d-max']);
    saveSelection(DEFAULT_SELECTION);
    expect(window.localStorage.getItem(DINER_SELECTION_KEY)).toBeNull();
  });
});

describe('diners API calls', () => {
  it('lists through the same-origin proxy', async () => {
    const fetchImpl = respond(200, { diners: [max], max: 10 });
    await expect(fetchDiners({ fetchImpl })).resolves.toEqual({ diners: [max], max: 10 });
    expect(fetchImpl).toHaveBeenCalledWith(
      '/api/profile/diners',
      expect.objectContaining({ method: 'GET', credentials: 'same-origin' }),
    );
  });

  // "Name has already been taken" is something the person can act on;
  // "POST failed (422)" is not.
  it("surfaces the API's own sentence on a refused save", async () => {
    const fetchImpl = respond(422, { error: 'Validation failed: Name has already been taken' });
    await expect(createDiner({ name: 'Max' }, { fetchImpl })).rejects.toThrow(
      'Name has already been taken',
    );
  });

  it('raises NotSignedInError on a 401 so the page can bounce to login', async () => {
    await expect(fetchDiners({ fetchImpl: respond(401, {}) })).rejects.toBeInstanceOf(
      NotSignedInError,
    );
  });

  it('treats a 204 delete as done without parsing a body', async () => {
    await expect(deleteDiner('d-max', { fetchImpl: respond(204) })).resolves.toBeUndefined();
  });
});
