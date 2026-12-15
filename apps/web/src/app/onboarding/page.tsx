'use client';

import { Suspense, useEffect, useReducer, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import type { Route } from 'next';
import {
  initialDraft,
  onboardingReducer,
  tasteStateOf,
  toTastePayload,
  type DraftProfile,
  type OnboardingAction,
  type TasteState,
} from '@biteworthy/filter-engine';
import {
  fetchTags,
  saveTaste,
  searchIngredients,
  ONBOARDED_HINT_KEY,
  type IngredientSearchResult,
  type TasteTag,
} from '../../lib/onboarding';
import { fetchProfile, NotSignedInError } from '../../lib/profile';
import { safeNext } from '../../lib/safe-next';
import { rememberedGuestTaste, saveGuestTaste, GUEST_TASTE_MAX_IDS } from '../../lib/taste';
import { USUAL_ORDERS, type UsualOrder } from '../../lib/usual-orders';
import { useTracker } from '../_PostHogProvider';

/**
 * Taste-first onboarding: one screen, "what do you like, what don't you".
 *
 * It replaced the four-step dietary wizard (presets, ingredients,
 * strictness, allergen disclaimer) on 2026-12-15, when the product
 * stopped leading with allergens. What is picked here only ranks menus;
 * it never hides a dish, and the copy must not suggest it is safe to
 * rely on for an allergy.
 *
 * No account is needed. Signed out, the picks are kept in this browser
 * (lib/taste) and the menu pages rank by them; signed in, they are saved
 * to the profile. Someone who picks first and signs up afterwards lands
 * back here with their picks filled in, and saving moves them to the
 * account.
 */

// Ingredient names for the picks, which the cookie (ids only) cannot
// show. Display only; nothing reads it but this screen.
const NAMES_KEY = 'bw_taste_names';

/**
 * A "usual order" stands for several likes at once. Picking it likes
 * them all (and un-skips any of them); unpicking it takes back the ones
 * the caller names.
 */
type UsualOrderAction = {
  type: 'USUAL_ORDER';
  on: boolean;
  tagIds: string[];
  ingredientIds: string[];
};

// The list names ingredients; the taxonomy has their ids. Looked up once
// per name. One the search cannot find is skipped; a failed lookup is
// retried on the next tap.
const ingredientLookups = new Map<string, Promise<IngredientSearchResult | undefined>>();

function ingredientNamed(name: string): Promise<IngredientSearchResult | undefined> {
  const cached = ingredientLookups.get(name);
  if (cached) return cached;
  // 100 (the API's most), because a short name like "Rice" matches many.
  const lookup = searchIngredients(name, {}, 100)
    .then((results) => results.find((r) => r.name === name))
    .catch(() => {
      ingredientLookups.delete(name);
      return undefined;
    });
  ingredientLookups.set(name, lookup);
  return lookup;
}

function tasteReducer(draft: DraftProfile, action: OnboardingAction | UsualOrderAction) {
  if (action.type !== 'USUAL_ORDER') return onboardingReducer(draft, action);
  const without = (ids: string[], drop: string[]) => ids.filter((id) => !drop.includes(id));
  const likes = (ids: string[], more: string[]) =>
    action.on ? [...new Set([...ids, ...more])] : without(ids, more);
  return {
    ...draft,
    likedTagIds: likes(draft.likedTagIds, action.tagIds),
    likedIngredientIds: likes(draft.likedIngredientIds, action.ingredientIds),
    dislikedTagIds: action.on ? without(draft.dislikedTagIds, action.tagIds) : draft.dislikedTagIds,
    dislikedIngredientIds: action.on
      ? without(draft.dislikedIngredientIds, action.ingredientIds)
      : draft.dislikedIngredientIds,
  };
}

function loadNames(): Record<string, string> {
  try {
    return JSON.parse(window.localStorage.getItem(NAMES_KEY) ?? '{}') as Record<string, string>;
  } catch {
    return {};
  }
}

function storeNames(names: Record<string, string> | null): void {
  try {
    if (names) window.localStorage.setItem(NAMES_KEY, JSON.stringify(names));
    else window.localStorage.removeItem(NAMES_KEY);
  } catch {
    // Private mode or quota: the picks still save, they just show unnamed.
  }
}

export default function OnboardingPage() {
  // useSearchParams (in TasteFlow) needs a Suspense boundary or the
  // production build bails the whole page out of static rendering.
  return (
    <Suspense>
      <TasteFlow />
    </Suspense>
  );
}

function TasteFlow() {
  const router = useRouter();
  const tracker = useTracker();
  // The menu they came from ("Tell us what you like" on a menu page), so
  // the picks are seen working on the dish list they were choosing from.
  const next = safeNext(useSearchParams().get('next'), '/restaurants?from_onboarding=1');
  const [draft, dispatch] = useReducer(tasteReducer, initialDraft);
  // What each picked usual order stands for.
  const [orders, setOrders] = useState<
    Record<string, { tagIds: string[]; ingredientIds: string[] }>
  >({});
  // The likes a dish added (not ones already there), across all picked dishes.
  const [fromOrders, setFromOrders] = useState<string[]>([]);
  const [busy, setBusy] = useState<string[]>([]);
  const [tagsLoaded, setTagsLoaded] = useState(false);
  // null until we know; the save path depends on it.
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [tags, setTags] = useState<TasteTag[]>([]);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<IngredientSearchResult[]>([]);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Start from what is already picked. A save replaces the lists, so a
  // screen that opened empty would wipe the picks it did not show.
  useEffect(() => {
    let active = true;
    const fromBrowser = () => {
      const guest = rememberedGuestTaste();
      if (guest) dispatch({ type: 'HYDRATE', draft: { ...initialDraft, ...guest } });
      setNames(loadNames());
    };
    fetchProfile()
      .then((profile) => {
        if (!active) return;
        setSignedIn(true);
        const saved = {
          likedIngredientIds: profile.liked_ingredient_ids,
          dislikedIngredientIds: profile.disliked_ingredient_ids,
          likedTagIds: profile.liked_tag_ids,
          dislikedTagIds: profile.disliked_tag_ids,
        };
        // Picked before signing up: carry the browser's picks over.
        if (Object.values(saved).every((ids) => ids.length === 0)) return fromBrowser();
        dispatch({ type: 'HYDRATE', draft: { ...initialDraft, ...saved } });
        setNames(
          Object.fromEntries(
            [...profile.liked_ingredients, ...profile.disliked_ingredients].map((i) => [
              i.id,
              i.name,
            ]),
          ),
        );
      })
      .catch((e) => {
        if (!active) return;
        if (e instanceof NotSignedInError) {
          setSignedIn(false);
          fromBrowser();
        } else {
          setLoadError((e as Error).message);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    // `prep` is not shown as chips; the usual orders need it (fried, grilled).
    fetchTags(['cuisine', 'flavor', 'prep'])
      .then(setTags)
      .catch(() => {
        // The chips are a shortcut; the ingredient search still works.
      })
      .finally(() => setTagsLoaded(true));
  }, []);

  useEffect(() => {
    if (query.trim().length === 0) {
      setResults([]);
      return;
    }
    const handle = setTimeout(() => {
      searchIngredients(query)
        .then(setResults)
        .catch(() => {
          // Non-fatal.
        });
    }, 250);
    return () => clearTimeout(handle);
  }, [query]);

  const taste = toTastePayload(draft);
  const signalCount =
    taste.liked_tag_ids.length +
    taste.disliked_tag_ids.length +
    taste.liked_ingredient_ids.length +
    taste.disliked_ingredient_ids.length;
  const pickedIngredientIds = [...draft.likedIngredientIds, ...draft.dislikedIngredientIds];
  const tooMany = [
    draft.likedIngredientIds,
    draft.dislikedIngredientIds,
    draft.likedTagIds,
    draft.dislikedTagIds,
  ].some((ids) => ids.length > GUEST_TASTE_MAX_IDS);

  const toggleOrder = async (order: UsualOrder) => {
    // One lookup at a time per dish, so two quick taps cannot finish out of order.
    if (busy.includes(order.slug)) return;
    const picked = orders[order.slug];
    if (picked) {
      // Take back only what no other picked dish also stands for.
      const others = Object.entries(orders).filter(([slug]) => slug !== order.slug);
      const kept = new Set(others.flatMap(([, ids]) => [...ids.tagIds, ...ids.ingredientIds]));
      // And only what a dish added: a like that was there before stays.
      const mine = (id: string) => fromOrders.includes(id) && !kept.has(id);
      const gone = [...picked.tagIds, ...picked.ingredientIds].filter(mine);
      setOrders(Object.fromEntries(others));
      setFromOrders((prev) => prev.filter((id) => !gone.includes(id)));
      dispatch({
        type: 'USUAL_ORDER',
        on: false,
        tagIds: picked.tagIds.filter(mine),
        ingredientIds: picked.ingredientIds.filter(mine),
      });
      return;
    }
    setBusy((prev) => [...prev, order.slug]);
    const found = await Promise.all(order.ingredients.map(ingredientNamed));
    const ingredients = found.filter((r) => r !== undefined);
    const ids = {
      tagIds: tags.filter((t) => order.tags.includes(t.slug)).map((t) => t.id),
      ingredientIds: ingredients.map((r) => r.id),
    };
    setNames((prev) => ({
      ...prev,
      ...Object.fromEntries(ingredients.map((r) => [r.id, r.name])),
    }));
    const liked = [...draft.likedTagIds, ...draft.likedIngredientIds];
    setFromOrders((prev) => [
      ...prev,
      ...[...ids.tagIds, ...ids.ingredientIds].filter((id) => !liked.includes(id)),
    ]);
    setOrders((prev) => ({ ...prev, [order.slug]: ids }));
    dispatch({ type: 'USUAL_ORDER', on: true, ...ids });
    setBusy((prev) => prev.filter((slug) => slug !== order.slug));
  };

  const cycleIngredient = (id: string, name: string) => {
    setNames((prev) => ({ ...prev, [id]: name }));
    dispatch({ type: 'CYCLE_TASTE_INGREDIENT', ingredientId: id });
  };

  const done = (savedToAccount: boolean) => {
    // Only the account counts as onboarded: someone who signs up with
    // picks still in the browser should get the header's nudge back here,
    // where one tap saves them.
    if (savedToAccount) {
      try {
        sessionStorage.setItem(ONBOARDED_HINT_KEY, '1');
      } catch {
        // Best-effort: the header confirms with its own fetch.
      }
    }
    // Funnel marker only, as before: a count, never what was picked.
    tracker.track('profile_set', { taste_signal_count: signalCount });
    // `next` is a runtime query value — typedRoutes can't prove it.
    router.replace(next as Route);
  };

  const save = async () => {
    setSaving(true);
    setSaveError(null);
    const keepInBrowser = () => {
      saveGuestTaste(draft);
      storeNames(
        Object.fromEntries(
          pickedIngredientIds.flatMap((id) => (names[id] ? [[id, names[id]]] : [])),
        ),
      );
      done(false);
    };
    try {
      if (signedIn === false) return keepInBrowser();
      await saveTaste(taste);
      // The account has them now; a copy left in the browser would come
      // back as someone else's picks after they sign out.
      saveGuestTaste(null);
      storeNames(null);
      done(true);
    } catch (err) {
      const message = (err as Error).message;
      // The session ended while the screen was open: keep the picks here
      // rather than lose them to a login page.
      if (message.includes('401')) return keepInBrowser();
      setSaveError(message);
    } finally {
      setSaving(false);
    }
  };

  if (loadError) {
    return (
      <main className="mx-auto max-w-2xl px-bw-6 py-bw-12">
        <p className="rounded-bw-md bg-bite-light px-bw-3 py-bw-2 text-bw-sm text-bite-dark">
          Could not load your picks ({loadError}). Reload to try again.
        </p>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-2xl px-bw-6 py-bw-12">
      <h1 className="text-bw-2xl font-bold">What do you usually order?</h1>
      <p className="mt-bw-2 text-bw-base text-zinc-700">
        Tap a few. BiteWorthy uses them to pick for you at places you have never been.
      </p>

      {/* Locked until the saved picks are in: loading them replaces the
          draft, so a tap made before then would be lost. Locked again
          while a picked dish is looked up, so what it added is clear. */}
      <fieldset
        disabled={signedIn === null || busy.length > 0}
        className="m-0 min-w-0 border-0 p-0"
      >
        {/* A dish stands for tags too, so it waits for them to load. */}
        <fieldset
          disabled={!tagsLoaded}
          className="m-0 mt-bw-4 flex min-w-0 flex-wrap gap-bw-2 border-0 p-0"
          data-testid="usual-orders"
        >
          {USUAL_ORDERS.map((order) => (
            <TasteChip
              key={order.slug}
              label={order.label}
              state={orders[order.slug] ? 'liked' : 'neutral'}
              onClick={() => void toggleOrder(order)}
              testId={`usual-order-${order.slug}`}
            />
          ))}
        </fieldset>

        <h2 className="mt-bw-8 text-bw-lg font-bold">Fine-tune it</h2>
        <p className="mt-bw-2 text-bw-base text-zinc-700">
          Tap once for something you love, twice for something you&rsquo;d rather skip.
        </p>
        <p className="mt-bw-2 text-bw-sm text-zinc-500" data-testid="taste-not-safety">
          This is about taste. Nothing is hidden, and it is not an allergy filter: for an allergy,
          ask the restaurant.
        </p>
        {tags.length > 0 && (
          <div className="mt-bw-4 flex flex-wrap gap-bw-2" data-testid="taste-tags">
            {tags
              .filter((t) => t.family !== 'prep')
              .map((t) => (
                <TasteChip
                  key={t.id}
                  label={t.name}
                  state={tasteStateOf(t.id, draft.likedTagIds, draft.dislikedTagIds)}
                  onClick={() => dispatch({ type: 'CYCLE_TASTE_TAG', tagId: t.id })}
                  testId={`taste-tag-${t.slug}`}
                />
              ))}
          </div>
        )}

        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search an ingredient (onions, olives, basil…)"
          aria-label="taste-ingredient-search"
          className="mt-bw-4 w-full rounded-bw-md border border-zinc-300 px-bw-3 py-bw-2 text-bw-base"
        />
        <ul className="mt-bw-2 divide-y divide-zinc-100">
          {results.map((r) => {
            const state = tasteStateOf(r.id, draft.likedIngredientIds, draft.dislikedIngredientIds);
            return (
              <li key={r.id}>
                <button
                  type="button"
                  onClick={() => cycleIngredient(r.id, r.name)}
                  data-testid={`taste-ing-${r.slug}`}
                  data-state={state}
                  className="flex w-full items-center justify-between py-bw-3 text-left"
                >
                  <span className="text-bw-base text-zinc-900">{r.name}</span>
                  <span
                    className={[
                      'font-semibold',
                      state === 'liked'
                        ? 'text-ok'
                        : state === 'disliked'
                          ? 'text-bite'
                          : 'text-zinc-400',
                    ].join(' ')}
                  >
                    {state === 'liked' ? '♥ love' : state === 'disliked' ? '✕ skip' : '+ love'}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>

        {pickedIngredientIds.length > 0 && (
          <div className="mt-bw-4 flex flex-wrap gap-bw-2" data-testid="taste-picked">
            {pickedIngredientIds.map((id) => (
              <TasteChip
                key={id}
                label={names[id] ?? 'An ingredient'}
                state={tasteStateOf(id, draft.likedIngredientIds, draft.dislikedIngredientIds)}
                onClick={() => cycleIngredient(id, names[id] ?? 'An ingredient')}
                testId={`taste-picked-${id}`}
              />
            ))}
          </div>
        )}
      </fieldset>

      {tooMany && signedIn === false && (
        <p className="mt-bw-3 text-bw-sm text-bite-dark" data-testid="taste-too-many">
          That&rsquo;s a lot of one kind. Only the first {GUEST_TASTE_MAX_IDS} of each are used
          without an account.
        </p>
      )}

      {saveError && (
        <p className="mt-bw-3 rounded-bw-md bg-bite-light px-bw-3 py-bw-2 text-bw-sm text-bite-dark">
          {saveError}
        </p>
      )}

      <button
        type="button"
        onClick={save}
        disabled={saving || signedIn === null || busy.length > 0}
        data-testid="save-taste"
        className={[
          'mt-bw-6 w-full rounded-bw-md bg-bite px-bw-4 py-bw-3 font-bold text-white',
          saving || signedIn === null || busy.length > 0 ? 'opacity-60' : 'hover:bg-bite-dark',
        ].join(' ')}
      >
        {saving ? 'Saving…' : 'See menus →'}
      </button>
      <button
        type="button"
        onClick={() =>
          router.replace(safeNext(next, '/restaurants').replace('?from_onboarding=1', '') as Route)
        }
        data-testid="skip-taste"
        className="mt-bw-3 w-full text-bw-sm font-semibold text-zinc-500 hover:text-zinc-700"
      >
        Skip for now
      </button>
      <p className="mt-bw-6 text-center text-bw-sm text-zinc-600">
        Harder to put in a tap, like &ldquo;nothing too sweet&rdquo;?{' '}
        <Link
          href="/chat"
          data-testid="taste-to-chat"
          className="font-bold text-bite hover:text-bite-dark"
        >
          Tell the chat (free account) →
        </Link>
      </p>
    </main>
  );
}

function TasteChip({
  label,
  state,
  onClick,
  testId,
}: {
  label: string;
  state: TasteState;
  onClick: () => void;
  testId: string;
}) {
  const tone =
    state === 'liked'
      ? 'border-ok bg-bite-light text-ok'
      : state === 'disliked'
        ? 'border-bite bg-bite-light text-bite-dark line-through'
        : 'border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300';
  const prefix = state === 'liked' ? '♥ ' : state === 'disliked' ? '✕ ' : '';
  return (
    <button
      type="button"
      data-testid={testId}
      data-state={state}
      aria-pressed={state !== 'neutral'}
      onClick={onClick}
      className={[
        'rounded-full border px-bw-3 py-bw-2 text-bw-sm font-semibold transition',
        tone,
      ].join(' ')}
    >
      {prefix}
      {label}
    </button>
  );
}
