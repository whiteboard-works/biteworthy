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
  hasStoredSelection,
  isDefaultSelection,
  loadSelection,
  saveSelection,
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
  viewerId = null,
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
  /**
   * The signed-in user's id (unverified, from the session cookie), or
   * null. Only decides whether the owner's branding editor renders; the
   * API gates the upload itself.
   */
  viewerId?: string | null;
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
  const [strictnessOverride, setStrictnessOverride] = useState<Strictness | null>(null);
  const [shownAnyway, setShownAnyway] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  // Who's eating. `diners` is null until the reader's saved diners (and
  // the table they last picked) have loaded; the SSR menu is their own
  // filter, which is also what the default selection means.
  //
  // `selection` is what the chips show and what the next fetch asks for;
  // `appliedSelection` is the table the menu on screen was actually
  // filtered for. They differ only while a fetch is in flight — a failed
  // one puts the chips back, so they never claim a table the menu below
  // was not filtered for.
  const [diners, setDiners] = useState<Diner[] | null>(null);
  const [selection, setSelection] = useState<readonly string[]>(DEFAULT_SELECTION);
  const appliedSelection = useRef<readonly string[]>(DEFAULT_SELECTION);
  const [selectionTouched, setSelectionTouched] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [switchingTable, setSwitchingTable] = useState(false);
  // Its own state, not `error`: the refetch that follows a fallback
  // succeeds, and would clear an error before anyone read it.
  const [tableNotice, setTableNotice] = useState<'gone' | 'failed' | 'unloaded' | null>(null);
  const mounted = useRef(true);
  useEffect(() => () => void (mounted.current = false), []);
  const dinersParam = selectionParam(selection);
  const isInitialRender = strictnessOverride === null && !selectionTouched;

  useEffect(() => {
    if (!signedIn) return;
    fetchDiners()
      .then((res) => {
        if (!mounted.current) return;
        setDiners(res.diners);
        const stored = loadSelection(res.diners);
        if (!isDefaultSelection(stored)) {
          setSelection(stored);
          setSelectionTouched(true);
        }
      })
      .catch(() => {
        // The menu on screen is the reader's own. That is only worth a
        // word if they had left it set to someone else.
        if (mounted.current && hasStoredSelection()) setTableNotice('unloaded');
      });
  }, [signedIn]);

  const pickSelection = (next: readonly string[]) => {
    setTableNotice(null);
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
      })
        .then((res) => {
          if (cancelled) return;
          setRefreshing(false);
          setSwitchingTable(false);
          setError(null);
          // Remembered only once a menu has actually come back for it.
          appliedSelection.current = asked;
          saveSelection(asked);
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
            appliedSelection.current = DEFAULT_SELECTION;
            saveSelection(DEFAULT_SELECTION);
            setSelection(DEFAULT_SELECTION);
            setTableNotice('gone');
            fetchDiners()
              .then((res) => mounted.current && setDiners(res.diners))
              .catch(() => {});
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
  }, [slug, strictnessOverride, isInitialRender, profileToken, presetSlug, dinersParam]);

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
        {switchingTable ? (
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
              Someone you picked is no longer saved, so this is <strong>your own menu</strong>{' '}
              again.
            </>
          )}
          {tableNotice === 'failed' && (
            <>
              Couldn&rsquo;t load the menu for that table, so it <strong>has not changed</strong>.
              Try again.
            </>
          )}
          {tableNotice === 'unloaded' && (
            <>
              Couldn&rsquo;t load the people you order for, so this is{' '}
              <strong>your own menu</strong>. Reload to try again.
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

      {switchingTable && (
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
      {!switchingTable && selection.includes(DINER_ME) && (
        <TopPicksRow
          items={rawItems}
          basePath={basePath}
          presetSlug={presetSlug}
          profileToken={profileToken}
          dinersParam={dinersParam ?? null}
          signedIn={signedIn}
        />
      )}

      {!switchingTable && (
        <SectionList
          sections={overriddenSections}
          basePath={basePath}
          presetSlug={presetSlug}
          dinersParam={dinersParam ?? null}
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
