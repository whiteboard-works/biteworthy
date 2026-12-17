// In-memory expo-secure-store, same pattern as the auth test.
jest.mock('expo-secure-store', () => {
  const store = new Map<string, string>();
  return {
    __memstore: store,
    getItemAsync: jest.fn(async (key: string) => store.get(key) ?? null),
    setItemAsync: jest.fn(async (key: string, value: string) => {
      store.set(key, value);
    }),
    deleteItemAsync: jest.fn(async (key: string) => {
      store.delete(key);
    }),
  };
});

import {
  DEFAULT_SELECTION,
  loadSelection,
  pruneSelection,
  sameSelection,
  saveSelection,
  selectionParam,
  toggleSelection,
  SELECTION_KEY,
} from '../../lib/diner-selection';
import { clearJwt, setJwt } from '../../lib/auth';

const SecureStore = jest.requireMock('expo-secure-store') as { __memstore: Map<string, string> };
const MAX = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ANA = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

beforeEach(() => SecureStore.__memstore.clear());

describe('selectionParam', () => {
  // The plain request already filters for the caller, and it is the one
  // that records history — so "just me" must not become ?diners=me.
  it('sends nothing for the default table', () => {
    expect(selectionParam(DEFAULT_SELECTION)).toBeUndefined();
  });

  it('names everyone picked, the reader included', () => {
    expect(selectionParam(['me', MAX])).toBe(`me,${MAX}`);
    expect(selectionParam([MAX])).toBe(MAX);
  });
});

describe('toggleSelection', () => {
  it('adds and removes a person', () => {
    expect(toggleSelection(['me'], MAX)).toEqual(['me', MAX]);
    expect(toggleSelection(['me', MAX], 'me')).toEqual([MAX]);
  });

  // An empty table would come back as an unfiltered-looking menu.
  it('never removes the last person', () => {
    expect(toggleSelection([MAX], MAX)).toEqual([MAX]);
  });
});

describe('pruneSelection', () => {
  it('drops diners who no longer exist', () => {
    expect(pruneSelection(['me', ANA, MAX], [{ id: MAX }])).toEqual(['me', MAX]);
  });

  // "Did anyone go?" cannot be a length check: [Max] prunes to [me].
  it('falls back to the reader, which is a different table of the same size', () => {
    const kept = pruneSelection([ANA], [{ id: MAX }]);
    expect(kept).toEqual(['me']);
    expect(sameSelection(kept, [ANA])).toBe(false);
  });
});

describe('the remembered table', () => {
  it('is the reader alone until one is saved', async () => {
    expect(await loadSelection()).toEqual(['me']);
  });

  it('comes back as it was saved', async () => {
    await saveSelection(['me', MAX]);
    expect(await loadSelection()).toEqual(['me', MAX]);
  });

  it('is forgotten once it is back to the reader alone', async () => {
    await saveSelection([MAX]);
    await saveSelection(DEFAULT_SELECTION);
    expect(SecureStore.__memstore.has(SELECTION_KEY)).toBe(false);
  });

  // What is stored ends up in a request to the API. Anything that is not
  // a diner id drops the whole value rather than being forwarded.
  it('reads anything that is not diner ids as the reader alone', async () => {
    SecureStore.__memstore.set(SELECTION_KEY, `me.${MAX}.not-an-id`);
    expect(await loadSelection()).toEqual(['me']);
  });

  // It names one account's diners. Whoever signs in next must not start
  // on a table that is not theirs — including after a session that
  // expired without ever reaching sign-out.
  it('is cleared when the session changes hands', async () => {
    await saveSelection([MAX]);
    await setJwt('jwt-new');
    expect(await loadSelection()).toEqual(['me']);

    await saveSelection([MAX]);
    await clearJwt();
    expect(await loadSelection()).toEqual(['me']);
  });
});
