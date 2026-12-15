'use client';

import { useEffect, useMemo, useState } from 'react';
import { applyOverrides, groupItemsBySection, type ItemSection } from '@biteworthy/filter-engine';
import {
  clearNeverHide,
  setNeverHide,
  setRestaurantFavorite,
  type Restaurant,
  type RestaurantItem,
  type RestaurantItemsResponse,
} from '../../../../../../lib/restaurants';
import { BrandingEditor, canEditBranding, type BrandingUrls } from '../../../../../_BrandingEditor';
import { ClaimSection } from './ClaimSection';
import { PageHeader } from './PageHeader';
import { SectionList } from './SectionList';
import { TopPicksRow } from './TopPicksRow';
import { useTracker } from '../../../../../_PostHogProvider';

/**
 * Client island for the SSR-rendered restaurant page.
 *
 * Taste-first (2026-12-15): the menu is ranked by what the reader likes
 * and there is nothing to configure here. The strictness toggle, the
 * filter badge, "share filter" and "who's eating" are gone. The server
 * still decides `status` / `reasons`, so an account or link that carries
 * an avoid list still gets its hidden dishes, each with its reason and a
 * "show anyway"; this component only renders that.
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
   * The current (canonical) restaurant path, e.g.
   * `/restaurants/usa/colorado/durango/rgp-s-wraps`. Every link within
   * the page is built from this, never from `slug` alone; `slug` is
   * still needed for the API calls.
   */
  basePath: string;
  restaurant: Restaurant;
  initialItems: RestaurantItemsResponse;
  /** Passed from SSR when the URL had ?p=<token> (an old share link). */
  profileToken?: string | null;
  /** Passed from SSR when the URL had ?profile=<preset> (an old diet link). */
  presetSlug?: string | null;
  /** The URL carried a preset slug the API didn't recognize. */
  presetInvalid?: boolean;
  /** The URL carried a share token Rails refused (malformed/expired). */
  shareTokenInvalid?: boolean;
  /** Gates the save button: the favorite endpoint is authed. */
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
  const [sections, setSections] = useState<ItemSection<RestaurantItem>[]>(() =>
    groupItemsBySection(initialItems.items),
  );
  const [shownAnyway, setShownAnyway] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);

  // A refused share token stays in the address bar otherwise, and would
  // be copied along with the page.
  useEffect(() => {
    if (!shareTokenInvalid) return;
    const url = new URL(window.location.href);
    if (url.searchParams.has('p')) {
      url.searchParams.delete('p');
      window.history.replaceState(null, '', `${url.pathname}${url.search}`);
    }
  }, [shareTokenInvalid]);

  useEffect(() => {
    const totalVisible = initialItems.items.filter((it) => it.status === 'visible').length;
    tracker.track('menu_filtered', {
      restaurant_slug: slug,
      visible_count: totalVisible,
      hidden_count: initialItems.items.length - totalVisible,
      filter_source: initialItems.filter.source,
      ...(shareTokenInvalid ? { share_token_invalid: true } : {}),
    });
    tracker.track('restaurant_tap', {
      restaurant_slug: slug,
      // 'durango_diet' now means an old `?profile=` link: the diet pages
      // that minted them are gone, the dashboard value is kept.
      from: presetSlug ? 'durango_diet' : 'direct',
    });
    // Once per page view.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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

  return (
    <main className="mx-auto max-w-3xl px-bw-6 py-bw-12">
      <PageHeader
        restaurant={{ ...restaurant, ...branding }}
        signedIn={signedIn}
        onToggleFavorite={(next) => setRestaurantFavorite(slug, next)}
      />
      <p className="mt-bw-2 text-bw-base text-zinc-700" data-testid="menu-summary">
        <span className="font-bold">{totalVisible}</span> dish{totalVisible === 1 ? '' : 'es'}
        {totalHidden > 0 ? `, plus ${totalHidden} hidden.` : '.'}
      </p>

      <div className="mt-bw-3 flex flex-wrap items-center gap-bw-2">
        <a
          href={`${basePath}/scan`}
          data-testid="scan-menu-link"
          className="rounded-bw-pill border border-bite px-bw-3 py-bw-1 text-bw-sm font-semibold text-bite hover:bg-bite-light"
        >
          Scan this menu
        </a>
      </div>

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

      {(shareTokenInvalid || presetInvalid) && (
        <p
          role="note"
          data-testid={shareTokenInvalid ? 'share-token-notice' : 'preset-invalid-notice'}
          className="mt-bw-3 rounded-bw-md bg-bite-light px-bw-3 py-bw-2 text-bw-sm text-bite-dark"
        >
          That link is out of date, so what it asked for was not applied.
        </p>
      )}

      {error && (
        <p className="mt-bw-3 rounded-bw-md bg-bite-light px-bw-3 py-bw-2 text-bw-sm text-bite-dark">
          Could not save that: {error}
        </p>
      )}

      <TopPicksRow
        items={initialItems.items}
        basePath={basePath}
        presetSlug={presetSlug}
        profileToken={profileToken}
        signedIn={signedIn}
      />

      <SectionList
        sections={overriddenSections}
        basePath={basePath}
        presetSlug={presetSlug}
        shownAnyway={shownAnyway}
        onToggleOverride={toggleOverride}
        onSetPersistentOverride={setPersistentOverride}
      />

      <TasteNotice filtered={initialItems.filter.source !== 'none' || totalHidden > 0} />
    </main>
  );
}

/**
 * The one standing caveat, on every menu: the ingredients were read by AI,
 * so nobody should lean on this page for an allergy. Not dismissable.
 *
 * `filtered` is a menu the server hid dishes on (a saved "never show me"
 * list, or an old diet or share link). Saying "not checked for allergens"
 * there would contradict the hiding the reader can see, so it says what
 * the hiding is worth instead.
 */
export function TasteNotice({ filtered = false }: { filtered?: boolean }) {
  return (
    <p role="note" data-testid="taste-notice" className="mt-bw-8 text-bw-sm text-zinc-500">
      {filtered ? (
        <>
          Dishes are hidden on a best guess. We read menus with AI and recipes change, so a hidden
          dish can be fine and a shown one can still have what you avoid: for an allergy, ask the
          restaurant.
        </>
      ) : (
        <>
          Ranked by taste, not checked for allergens. We read menus with AI and recipes change: for
          an allergy, ask the restaurant.
        </>
      )}
    </p>
  );
}

export { RestaurantContactLine } from './PageHeader';
export { HiddenReasonChip, SectionBlock } from './SectionList';
