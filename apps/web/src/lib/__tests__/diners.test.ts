import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createDiner,
  deleteDiner,
  DEFAULT_SELECTION,
  DINER_SELECTION_COOKIE,
  STRICTNESS_COOKIE,
  fetchDiners,
  parseSelection,
  parseStrictnessCookie,
  pruneSelection,
  sameSelection,
  saveSelection,
  saveStrictness,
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

afterEach(() => saveSelection(DEFAULT_SELECTION));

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

describe('parseSelection', () => {
  const max = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

  it('reads a table from the cookie or a link', () => {
    expect(parseSelection(`me.${max}`)).toEqual(['me', max]);
    expect(parseSelection(`${max.toUpperCase()}.me`)).toEqual([max, 'me']);
  });

  it('is null when there is nothing beyond the reader to apply', () => {
    expect(parseSelection(undefined)).toBeNull();
    expect(parseSelection('')).toBeNull();
    expect(parseSelection('me')).toBeNull();
  });

  // The value ends up in a request to the API. Anything that is not a
  // diner id drops the whole selection rather than being forwarded.
  it('refuses a value that is not made of diner ids', () => {
    expect(parseSelection(`me.${max}.<script>`)).toBeNull();
    expect(parseSelection('me&profile=vegan')).toBeNull();
    expect(parseSelection(Array(40).fill(max).join('.'))).toBeNull();
  });
});

describe('saveSelection', () => {
  const max = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

  // A cookie, not localStorage: the server renders the menu, so it has to
  // see the table or the reader's own menu is on screen first.
  it('remembers the table in a cookie the server can read back', () => {
    saveSelection(['me', max]);

    const value = document.cookie.match(new RegExp(`${DINER_SELECTION_COOKIE}=([^;]*)`))?.[1];
    expect(parseSelection(value)).toEqual(['me', max]);
  });

  it('forgets the table once it is back to the reader alone', () => {
    saveSelection([max]);
    saveSelection(DEFAULT_SELECTION);

    expect(document.cookie).not.toContain(`${DINER_SELECTION_COOKIE}=a`);
  });
});

describe('the strictness a menu was toggled to', () => {
  const read = () =>
    decodeURIComponent(
      document.cookie.match(new RegExp(`${STRICTNESS_COOKIE}=([^;]*)`))?.[1] ?? '',
    );

  afterEach(() => {
    saveStrictness('ninis', null);
    saveStrictness('other-place', null);
  });

  // The dish pages under a menu, and a reload of it, read this back — so
  // a dish hidden as unconfirmed on a strict menu is not shown as fine.
  it('is remembered for that restaurant', () => {
    saveStrictness('ninis', 'strict');

    expect(parseStrictnessCookie(read(), 'ninis')).toBe('strict');
  });

  // A "relaxed" tapped on one menu must not follow the reader to another.
  it('does not apply to any other restaurant', () => {
    saveStrictness('ninis', 'relaxed');

    expect(parseStrictnessCookie(read(), 'other-place')).toBeNull();
  });

  // Two menus open in two tabs. Toggling the second must not make the
  // first one's dish pages forget what it was raised to.
  it('keeps each restaurant\u2019s setting when another is toggled', () => {
    saveStrictness('ninis', 'strict');
    saveStrictness('other-place', 'relaxed');

    expect(parseStrictnessCookie(read(), 'ninis')).toBe('strict');
    expect(parseStrictnessCookie(read(), 'other-place')).toBe('relaxed');

    saveStrictness('other-place', null);
    expect(parseStrictnessCookie(read(), 'ninis')).toBe('strict');
    expect(parseStrictnessCookie(read(), 'other-place')).toBeNull();
  });

  it('replaces a restaurant\u2019s earlier setting rather than keeping both', () => {
    saveStrictness('ninis', 'strict');
    saveStrictness('ninis', 'balanced');

    expect(read()).toBe('ninis~balanced');
  });

  it('is forgotten when cleared, and garbage reads as nothing', () => {
    saveStrictness('ninis', 'strict');
    saveStrictness('ninis', null);

    expect(parseStrictnessCookie(read(), 'ninis')).toBeNull();
    expect(parseStrictnessCookie('ninis~lax', 'ninis')).toBeNull();
    expect(parseStrictnessCookie('strict', 'ninis')).toBeNull();
  });
});

describe('pruneSelection', () => {
  it('drops diners who no longer exist', () => {
    expect(pruneSelection(['me', 'd-gone', 'd-max'], [max])).toEqual(['me', 'd-max']);
  });

  // "Did anyone go?" cannot be a length check: [Max] prunes to [me].
  it('tells a pruned table from the original even at the same size', () => {
    expect(sameSelection(pruneSelection(['d-gone'], [max]), ['d-gone'])).toBe(false);
    expect(sameSelection(pruneSelection(['me', 'd-max'], [max]), ['me', 'd-max'])).toBe(true);
  });

  it('falls back to the reader when nobody picked is left', () => {
    expect(pruneSelection(['d-gone'], [max])).toEqual(['me']);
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
