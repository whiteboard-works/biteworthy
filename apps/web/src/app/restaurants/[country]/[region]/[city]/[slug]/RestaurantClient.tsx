'use client';

import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import {
  applyOverrides,
  DINER_ME,
  groupItemsBySection,
  type ItemSection,
  type Strictness,
} from '@biteworthy/filter-engine';
import {
  DEFAULT_SELECTION,
  fetchDiners,
  isDefaultSelection,
  pruneSelection,
  rememberedSelection,
  rememberedStrictness,
  sameSelection,
  saveSelection,
  saveStrictness,
  selectionParam,
  toggleSelection,
  type Diner,
} from '../../../../../../lib/diners';
import {
  clearNeverHide,
  fetchRestaurantItemsClient,
  ItemsRequestError,
  setNeverHide,
  setRestaurantFavorite,
  type FilterSummary,
  type Restaurant,
  type RestaurantItem,
  type RestaurantItemsResponse,
} from '../../../../../../lib/restaurants';
import type { GuestTaste } from '../../../../../../lib/taste';
import { BrandingEditor, canEditBranding, type BrandingUrls } from '../../../../../_BrandingEditor';
import { ClaimSection } from './ClaimSection';
import { FilterControls, ShareTokenNotice } from './FilterControls';
import { PageHeader } from './PageHeader';
import { SectionList } from './SectionList';
import { TopPicksRow } from './TopPicksRow';
import { WhoIsEating } from './WhoIsEating';
import { useTracker } from '../../../../../_PostHogProvider';

/**
 * Phase 3.6 — client island for the SSR-rendered restaurant page.
 *
 * Mirrors the mobile screen's interactivity: strictness toggle that
 * triggers a refetch, "show anyway" per-item override (session-only),
 * and translated <HiddenReasonChip> per reason. SSR renders the
 * initial items with the server's default filter; the client takes
 * over for re-filtering and overrides without a full page navigation.
 *
 * Menu-page hierarchy pass — this file now composes PageHeader,
 * FilterControls, ClaimSection, TopPicksRow and SectionList rather
 * than rendering all of it inline. Each piece kept its own
 * data-testids and behavior; nothing here changed except the split
 * and the two additions called out below (the strict-mode
 * unconfirmed-count line and passing `signedIn` into TopPicksRow).
 */

export function RestaurantClient({
  slug,
  basePath,
  restaurant,
  initialItems,
  profileToken = null,
  presetSlug = null,
  presetInvalid = false,
  shareTokenInvalid = false,
  signedIn = false,
  guestTaste = null,
  viewerId = null,
  initialSelection = null,
  initialStrictness = null,
  dinersDropped = false,
}: {
  slug: string;
  /**
   * Location-based URLs — the current (canonical) restaurant path, e.g.
   * `/restaurants/usa/colorado/durango/rgp-s-wraps`. Every link within
   * the page is built from this, never from `slug` alone — `slug` is
   * still needed for the API calls, which look up by slug regardless of
   * the location segments.
   */
  basePath: string;
  restaurant: Restaurant;
  initialItems: RestaurantItemsResponse;
  /** Phase 3.9 — passed from SSR when the URL had ?p=<token>. */
  profileToken?: string | null;
  /** Passed from SSR when the URL had ?profile=<preset> (diet-page links). */
  presetSlug?: string | null;
  /** The URL carried a preset slug the API didn't recognize. */
  presetInvalid?: boolean;
  /** The URL carried a share token Rails refused (malformed/expired). */
  shareTokenInvalid?: boolean;
  /** Gates the save button — the favorite endpoint is authed. */
  signedIn?: boolean;
  /** A signed-out reader's likes and dislikes, already applied to `initialItems`. */
  guestTaste?: GuestTaste | null;
  /**
   * The signed-in user's id (unverified, from the session cookie), or
   * null. Only decides whether the owner's branding editor renders; the
   * API gates the upload itself.
   */
  viewerId?: string | null;
  /**
   * The "who's eating" table `initialItems` was filtered for (diner ids,
   * `me` for the reader), or null for the reader alone.
   */
  initialSelection?: readonly string[] | null;
  /** The strictness this menu was toggled to earlier, already applied to `initialItems`. */
  initialStrictness?: Strictness | null;
  /** The remembered or linked table named a diner who no longer exists. */
  dinersDropped?: boolean;
}) {
  const tracker = useTracker();
  // The owner can change the logo/banner in place; the header re-renders
  // from the response without a reload.
  const [branding, setBranding] = useState<BrandingUrls>({
    logo_url: restaurant.logo_url,
    banner_url: restaurant.banner_url,
  });
  const isOwner = canEditBranding(viewerId, restaurant);
  const [filter, setFilter] = useState<FilterSummary>(initialItems.filter);
  // Phase 8.3 — the raw (server-sorted) items feed the Top Picks row;
  // the section state below still drives the main menu + overrides.
  const [rawItems, setRawItems] = useState<RestaurantItem[]>(initialItems.items);
  const [sections, setSections] = useState<ItemSection<RestaurantItem>[]>(() =>
    groupItemsBySection(initialItems.items),
  );
  // Starts from the cookie when the reader had toggled this menu before
  // (coming back from a dish page, or a reload); the server already
  // filtered with it.
  const [strictnessOverride, setStrictnessOverride] = useState<Strictness | null>(
    initialStrictness,
  );
  const [strictnessTouched, setStrictnessTouched] = useState(false);
  const [shownAnyway, setShownAnyway] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  // Who's eating. The server rendered this menu for `initialSelection`
  // (the table in the link or the one picked last), so the chips start
  // there too.
  //
  // `selection` is what the chips show and what the next fetch asks for;
  // `appliedSelection` is the table the menu on screen was actually
  // filtered for. They differ only while a fetch is in flight, and the
  // item list is taken down for that stretch — so the chips never sit
  // over items filtered for someone else.
  const startingSelection = useRef<readonly string[]>(initialSelection ?? DEFAULT_SELECTION);
  const [diners, setDiners] = useState<Diner[] | null>(null);
  const [selection, setSelection] = useState<readonly string[]>(startingSelection.current);
  const appliedSelection = useRef<readonly string[]>(startingSelection.current);
  const [selectionTouched, setSelectionTouched] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [switchingTable, setSwitchingTable] = useState(false);
  // The items on screen belong to a table that no longer exists (a diner
  // in it was deleted). Hidden until a menu for the reader comes back.
  const [staleMenu, setStaleMenu] = useState(false);
  const menuHidden = switchingTable || staleMenu;
  // Its own state, not `error`: the refetch that follows a fallback
  // succeeds, and would clear an error before anyone read it.
  const [tableNotice, setTableNotice] = useState<'gone' | 'failed' | null>(
    dinersDropped ? 'gone' : null,
  );
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const dinersParam = selectionParam(selection);
  const isInitialRender = !strictnessTouched && !selectionTouched;

  useEffect(() => {
    if (!signedIn) return;
    // Keep the cookie equal to the table the server just rendered: it may
    // have lost a diner who was deleted.
    saveSelection(startingSelection.current);
    fetchDiners()
      .then((res) => mounted.current && setDiners(res.diners))
      .catch(() => {
        // No chips to switch with. The menu is still the one the server
        // filtered, and the badge names who it is for.
      });
  }, [signedIn]);

  // The table and the toggle are shared by every tab (the cookies), and a
  // dish page answers for whatever they say now. So a menu left open in
  // another tab can fall behind: its chips and dishes are for the old
  // table while a dish opened from it is checked for the new one. When
  // this tab comes back into view it catches up before anything in it
  // can be clicked — the item list comes down while it refetches.
  const latest = useRef({ selection, strictnessOverride, refreshing });
  latest.current = { selection, strictnessOverride, refreshing };
  // A strictness tap is about the table it was made at. When the table
  // changes, "relaxed" or "balanced" goes with it: carried over, it could
  // relax a menu for someone who never chose that (the reader's own
  // included). "Strict" only ever hides more, so it stays.
  const resetStrictnessForNewTable = () => {
    const current = latest.current.strictnessOverride;
    if (!current || current === 'strict') return;
    setStrictnessOverride(null);
    saveStrictness(slug, null);
  };
  useEffect(() => {
    const catchUp = () => {
      // A switch already under way in this tab is newer than the cookie.
      if (document.visibilityState !== 'visible' || latest.current.refreshing) return;
      let tableChanged = false;
      if (signedIn) {
        const remembered = rememberedSelection();
        if (!sameSelection(remembered, latest.current.selection)) {
          tableChanged = true;
          setTableNotice(null);
          setSelection(remembered);
          setSelectionTouched(true);
        }
      }
      // The other tab's strictness for this menu, if it set one. If it
      // did not, a non-strict tap made here was for the old table.
      const level = rememberedStrictness(slug);
      const current = latest.current.strictnessOverride;
      if (level && level !== current) {
        setStrictnessOverride(level);
        setStrictnessTouched(true);
      } else if (tableChanged && !level && current && current !== 'strict') {
        setStrictnessOverride(null);
      }
    };
    document.addEventListener('visibilitychange', catchUp);
    window.addEventListener('focus', catchUp);
    return () => {
      document.removeEventListener('visibilitychange', catchUp);
      window.removeEventListener('focus', catchUp);
    };
  }, [signedIn, slug]);

  const pickSelection = (next: readonly string[]) => {
    setTableNotice(null);
    resetStrictnessForNewTable();
    setSelection(next);
    setSelectionTouched(true);
  };

  // A refused token shouldn't survive in the address bar: reloads re-pay
  // the failed fetch, and anyone re-sharing from the URL propagates a
  // dead link.
  useEffect(() => {
    if (!shareTokenInvalid) return;
    const url = new URL(window.location.href);
    if (url.searchParams.has('p')) {
      url.searchParams.delete('p');
      window.history.replaceState(null, '', `${url.pathname}${url.search}`);
    }
  }, [shareTokenInvalid]);

  // Phase 5.8 — fire menu_filtered + restaurant_tap once on first
  // paint with the SSR-delivered items, then again whenever the
  // strictness override triggers a refetch (handled below).
  useEffect(() => {
    const totalVisible = initialItems.items.filter((it) => it.status === 'visible').length;
    const totalHidden = initialItems.items.length - totalVisible;
    tracker.track('menu_filtered', {
      restaurant_slug: slug,
      visible_count: totalVisible,
      hidden_count: totalHidden,
      filter_source: initialItems.filter.source,
      // Lets the dashboards separate failed share opens from direct visits.
      ...(shareTokenInvalid ? { share_token_invalid: true } : {}),
    });
    tracker.track('restaurant_tap', {
      restaurant_slug: slug,
      // The analytics taxonomy documents 'durango_diet' for the SEO-page
      // funnel — a preset in the URL is that click-through.
      from: presetSlug ? 'durango_diet' : 'direct',
    });
    // Mount-only — slug + initialItems are stable across the
    // RestaurantClient's lifetime (a new restaurant remounts the
    // component).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (isInitialRender) return;
    let cancelled = false;
    const asked = selection;
    setRefreshing(true);
    // From here until the answer, the chips name a table the items on
    // screen were not filtered for. The list is taken down for that
    // stretch (below) rather than left up under the new names.
    setSwitchingTable(asked !== appliedSelection.current);
    startTransition(() => {
      // `signedIn` picks the route: a cross-origin fetch carries no
      // `bw_session`, so a signed-in reader has to go through the proxy
      // or get the anonymous menu back. Anonymous readers go direct —
      // see fetchRestaurantItemsClient for why that matters.
      //
      // Keep the share-link token and the diet-page preset in play across
      // refetches so the strictness override doesn't silently drop them.
      fetchRestaurantItemsClient(slug, {
        signedIn,
        strictness: strictnessOverride ?? undefined,
        profileToken: profileToken ?? undefined,
        presetSlug: presetSlug ?? undefined,
        diners: dinersParam,
        taste: guestTaste,
      })
        .then((res) => {
          if (cancelled) return;
          setRefreshing(false);
          setSwitchingTable(false);
          setStaleMenu(false);
          setError(null);
          // Remembered only once a menu has actually come back for it.
          appliedSelection.current = asked;
          saveSelection(asked);
          // Same for the toggle: the dish pages and a reload read it back.
          // Unless the table refused it (it holds the strictest setting
          // of everyone at it): a tap that was not applied is not one to
          // bring back on the dish pages or a reload.
          if (strictnessOverride) {
            const applied = res.filter.strictness === strictnessOverride;
            saveStrictness(slug, applied ? strictnessOverride : null);
          }
          setFilter(res.filter);
          setRawItems(res.items);
          setSections(groupItemsBySection(res.items));
          setShownAnyway(new Set());
          const totalVisible = res.items.filter((it) => it.status === 'visible').length;
          tracker.track('menu_filtered', {
            restaurant_slug: slug,
            visible_count: totalVisible,
            hidden_count: res.items.length - totalVisible,
            filter_source: res.filter.source,
          });
        })
        .catch((e) => {
          if (cancelled) return;
          setRefreshing(false);
          setSwitchingTable(false);
          const tableChanged = asked !== appliedSelection.current;
          // A picked diner was deleted elsewhere. The API refuses rather
          // than filter without them, so go back to the reader's own menu
          // and say so. (The same endpoint 404s for an unknown restaurant
          // or preset; only its diner message means this.)
          if (
            dinersParam &&
            e instanceof ItemsRequestError &&
            e.status === 404 &&
            /Diner/.test(e.message)
          ) {
            // What is on screen was filtered for a table that no longer
            // exists. It stays down until a menu arrives for the people
            // who are still saved — not for the reader alone, which would
            // drop a surviving diner's avoids along with the deleted one's.
            appliedSelection.current = DEFAULT_SELECTION;
            setStaleMenu(true);
            setTableNotice('gone');
            const settle = (next: readonly string[]) => {
              if (!mounted.current) return;
              resetStrictnessForNewTable();
              saveSelection(next);
              setSelection(next);
              setSelectionTouched(true);
            };
            fetchDiners()
              .then((res) => {
                if (!mounted.current) return;
                setDiners(res.diners);
                const kept = pruneSelection(asked, res.diners);
                // Nobody missing from the list after all: do not ask for
                // the same refused table again.
                settle(sameSelection(kept, asked) ? DEFAULT_SELECTION : kept);
              })
              .catch(() => settle(DEFAULT_SELECTION));
            return;
          }
          // The menu below is still the previous table's. Put the chips
          // back to match it rather than show a table nothing was
          // filtered for.
          if (tableChanged) {
            setSelection(appliedSelection.current);
            setTableNotice('failed');
            return;
          }
          setError((e as Error).message);
        });
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    slug,
    strictnessOverride,
    isInitialRender,
    profileToken,
    presetSlug,
    dinersParam,
    guestTaste,
  ]);

  const overriddenSections = useMemo(
    () => applyOverrides(sections, shownAnyway),
    [sections, shownAnyway],
  );

  const toggleOverride = (itemId: string) => {
    setShownAnyway((prev) => {
      const next = new Set(prev);
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
  };

  // Phase 4.2 — flip an item's persistent override and patch local
  // state in place so the UI updates without a full refetch.
  const setPersistentOverride = async (itemId: string, next: boolean) => {
    try {
      if (next) await setNeverHide(itemId);
      else await clearNeverHide(itemId);
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    setSections((prev) =>
      prev.map((section) => ({
        ...section,
        visible: section.visible.map((it) =>
          it.id === itemId ? { ...it, overridden_by_user: next } : it,
        ),
        hidden: section.hidden.map((it) =>
          it.id === itemId ? { ...it, overridden_by_user: next } : it,
        ),
      })),
    );
  };

  const totalHidden = overriddenSections.reduce((acc, s) => acc + s.hidden.length, 0);
  const totalVisible = overriddenSections.reduce((acc, s) => acc + s.visible.length, 0);
  const unconfirmedStrictCount = countUnconfirmedStrictHidden(overriddenSections);

  return (
    <main className="mx-auto max-w-3xl px-bw-6 py-bw-12">
      <PageHeader
        restaurant={{ ...restaurant, ...branding }}
        signedIn={signedIn}
        onToggleFavorite={(next) => setRestaurantFavorite(slug, next)}
      />
      <p className="mt-bw-2 text-bw-base text-zinc-700">
        {menuHidden ? (
          <>Checking the menu for the people you picked…</>
        ) : filter.source === 'none' && filter.strictness !== 'strict' ? (
          <>
            Showing <span className="font-bold">{totalVisible}</span> item
            {totalVisible === 1 ? '' : 's'}. No filter applied.
          </>
        ) : (
          <>
            Showing <span className="font-bold">{totalVisible}</span> item
            {totalVisible === 1 ? '' : 's'} that match your filter
            {totalHidden > 0 ? `, hiding ${totalHidden}.` : '.'}
          </>
        )}
      </p>

      <FilterControls
        filter={filter}
        strictnessOverride={strictnessOverride}
        isPending={isPending || refreshing}
        slug={slug}
        basePath={basePath}
        unconfirmedStrictCount={unconfirmedStrictCount}
        onStrictnessChange={(next) => {
          tracker.track('filter_changed', {
            kind: 'strictness',
            from: strictnessOverride ?? filter.strictness,
            to: next,
          });
          setStrictnessOverride(next);
          setStrictnessTouched(true);
        }}
      />

      {signedIn && diners && (
        <WhoIsEating
          diners={diners}
          selection={selection}
          loading={refreshing}
          onToggle={(id) => pickSelection(toggleSelection(selection, id))}
        />
      )}
      {tableNotice && (
        <p
          role="note"
          data-testid={`table-notice-${tableNotice}`}
          className="mt-bw-3 rounded-bw-md bg-bite-light px-bw-3 py-bw-2 text-bw-sm text-bite-dark"
        >
          {tableNotice === 'gone' && (
            <>
              Someone you picked is no longer saved
              {isDefaultSelection(selection) ? (
                <>
                  , so this is <strong>your own menu</strong> again.
                </>
              ) : (
                <>
                  {' '}
                  and has been left out. This menu is for <strong>everyone else you picked</strong>.
                </>
              )}
            </>
          )}
          {tableNotice === 'failed' && (
            <>
              Couldn&rsquo;t load the menu for that table, so it <strong>has not changed</strong>.
              Try again.
            </>
          )}
        </p>
      )}

      <ClaimSection slug={slug} restaurant={restaurant} />

      {isOwner && (
        <details
          className="mt-bw-3 rounded-bw-lg border border-zinc-200 bg-white p-bw-4"
          data-testid="owner-branding"
        >
          <summary className="cursor-pointer text-bw-sm font-semibold text-zinc-900">
            Edit logo &amp; banner
          </summary>
          <div className="mt-bw-3">
            <BrandingEditor
              endpoint={`/api/restaurants/${encodeURIComponent(slug)}/branding`}
              current={branding}
              onSaved={setBranding}
            />
          </div>
        </details>
      )}

      {shareTokenInvalid && <ShareTokenNotice filter={filter} />}

      {presetInvalid && (
        <p
          role="note"
          data-testid="preset-invalid-notice"
          className="mt-bw-3 rounded-bw-md bg-bite-light px-bw-3 py-bw-2 text-bw-sm text-bite-dark"
        >
          That diet link isn&rsquo;t recognized, so the menu below is <strong>unfiltered</strong>.
        </p>
      )}

      {error && (
        <p className="mt-bw-3 rounded-bw-md bg-bite-light px-bw-3 py-bw-2 text-bw-sm text-bite-dark">
          Could not refresh items — {error}
        </p>
      )}

      <AllergenNotice />

      {menuHidden && (
        <p
          role="status"
          data-testid="table-switching"
          className="mt-bw-6 text-center text-bw-base text-zinc-500"
        >
          Updating the menu…
        </p>
      )}

      {/* Picks are ranked by the reader's own taste, so they only belong
          on a menu the reader is eating from. */}
      {!menuHidden && selection.includes(DINER_ME) && (
        <TopPicksRow
          items={rawItems}
          basePath={basePath}
          presetSlug={presetSlug}
          profileToken={profileToken}
          signedIn={signedIn}
        />
      )}

      {!menuHidden && (
        <SectionList
          sections={overriddenSections}
          basePath={basePath}
          presetSlug={presetSlug}
          sharedTable={Boolean(dinersParam)}
          shownAnyway={shownAnyway}
          onToggleOverride={toggleOverride}
          onSetPersistentOverride={setPersistentOverride}
        />
      )}
    </main>
  );
}

/**
 * Menu-page hierarchy pass — strict mode hides an item either because
 * an avoid list matched it or because its ingredients/tags aren't
 * confirmed yet. Only the second case is counted here: an item also
 * caught by an avoid-list reason is hidden for a real reason too, so
 * naming it under "unconfirmed" would overstate what confirming
 * ingredients would actually unlock.
 */
export function countUnconfirmedStrictHidden(sections: ItemSection<RestaurantItem>[]): number {
  return sections.reduce(
    (acc, s) =>
      acc +
      s.hidden.filter(
        (it) => it.reasons.length > 0 && it.reasons.every((r) => r.kind === 'unconfirmed_strict'),
      ).length,
    0,
  );
}

/**
 * Legal remediation E1 — the point-of-use allergen disclaimer.
 *
 * Persistent and non-dismissable: it sits at the top of every filtered
 * menu so the "safe to eat" framing is never read as a guarantee. Names
 * the false-negative case explicitly (a result can still miss an
 * allergen), matching the ToS allergen disclaimer.
 */
export function AllergenNotice() {
  return (
    <div
      role="note"
      data-testid="allergen-notice"
      className="mt-bw-4 rounded-bw-md border border-warn/40 bg-warn/10 p-bw-3 text-bw-sm text-zinc-800"
    >
      <strong>A filter, not a guarantee.</strong> BiteWorthy reads menus with AI and your dietary
      filter — but recipes change and a result can still miss an allergen. Always confirm with the
      restaurant before ordering for a serious allergy.
    </div>
  );
}

// Re-exported so existing tests (and any other importers) that reach
// these through '../RestaurantClient' keep working after the split.
export { RestaurantContactLine } from './PageHeader';
export { FilterBadge, ShareTokenNotice, StrictnessToggle, ShareLinkButton } from './FilterControls';
export { HiddenReasonChip, SectionBlock } from './SectionList';
