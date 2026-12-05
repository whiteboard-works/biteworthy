import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Image } from 'expo-image';
import { colors, fontSize, radius, space } from '@biteworthy/ui-tokens';
import {
  applyOverrides,
  filterSourceLabel,
  groupItemsBySection,
  hiddenReasonLabel,
  reasonDinersLabel,
  DINER_ME,
  type HideReason,
  type ItemSection,
} from '@biteworthy/filter-engine';
import { buildShareUrl } from '../../lib/share-url';
import { getJwt } from '../../lib/auth';
import {
  clearNeverHide,
  fetchRestaurant,
  fetchRestaurantItems,
  RestaurantFetchError,
  setNeverHide,
  type FilterSummary,
  type Restaurant,
  type RestaurantItem,
} from '../../lib/api/restaurants';
import { dinersChangedCount, fetchDiners, type Diner } from '../../lib/api/diners';
import {
  DEFAULT_SELECTION,
  loadSelection,
  pruneSelection,
  sameSelection,
  saveSelection,
  selectionParam,
  toggleSelection,
} from '../../lib/diner-selection';
import { ItemRow } from './_ItemRow';
import { WhoIsEating } from './_WhoIsEating';
import { TopPicksRow } from './_TopPicksRow';
import { useTracker } from '../../lib/tracker-context';

/**
 * Phase 3.3 + 3.4 + 3.5 — filtered restaurant page with transparency
 * chips, a session-only override, and a strictness toggle.
 *
 * Each hidden item renders one <HiddenReasonChip> per reason
 * (e.g. "Contains dairy (Cheese)") and a "Show anyway" pressable that
 * flips it to visible client-side only.
 *
 * The strictness toggle in the header sends `?strictness=…` on the
 * next items refetch — the underlying user profile is unchanged. The
 * override applies for this session only, the same way "show anyway"
 * does. Phase 4 introduces a persistent profile-level toggle.
 */

type Strictness = 'relaxed' | 'balanced' | 'strict';
const STRICTNESSES: Strictness[] = ['relaxed', 'balanced', 'strict'];

export default function RestaurantScreen() {
  const tracker = useTracker();
  const params = useLocalSearchParams<{ id: string; from?: string }>();
  const id = String(params.id ?? '');
  // Phase 5.8 — fire restaurant_tap once per id mount. Phase 7.3 —
  // navigation links now pass `?from=` (search | scan); default
  // stays 'direct' for deep links and older entry points.
  const tapFrom = params.from || 'direct';
  const tapFiredRef = useRef(false);
  // Phase 4.1: pull the JWT from the keychain on mount; if absent
  // the page still loads (anonymous browse), but personalized filter
  // results require a sign-in. `undefined` = not read yet, `null` =
  // signed out — the items fetch waits for the read, or a signed-in
  // user briefly sees the unfiltered menu and pays for two requests.
  const [jwt, setJwt] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let cancelled = false;
    getJwt().then((t) => {
      if (!cancelled) setJwt(t ?? null);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const [restaurant, setRestaurant] = useState<Restaurant | null>(null);
  const [filter, setFilter] = useState<FilterSummary | null>(null);
  // Phase 8.4 — raw server-sorted items feed the Top Picks row; the
  // sections below still drive the main menu + overrides.
  const [rawItems, setRawItems] = useState<RestaurantItem[]>([]);
  const [sections, setSections] = useState<ItemSection<RestaurantItem>[]>([]);
  const [loadingRestaurant, setLoadingRestaurant] = useState(true);
  const [loadingItems, setLoadingItems] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [shownAnyway, setShownAnyway] = useState<Set<string>>(() => new Set());
  // null = let the server pick (user profile or 'balanced'). Set by
  // the toggle when the user wants to override for this session.
  const [strictnessOverride, setStrictnessOverride] = useState<Strictness | null>(null);

  // Who's eating. `selection` is what the chips show and what the next
  // fetch asks for; it is `undefined` until the remembered table has been
  // read, so the first menu fetched is already the right one.
  // `appliedSelection` is the table the menu on screen was actually
  // filtered for. The two differ only while a fetch is in flight, and
  // the item list is taken down for that stretch — so the chips never
  // sit over dishes filtered for someone else.
  const [diners, setDiners] = useState<Diner[] | null>(null);
  const [selection, setSelection] = useState<readonly string[] | undefined>(undefined);
  const appliedSelection = useRef<readonly string[] | null>(null);
  /** The request (restaurant, strictness, version) the menu on screen answered. */
  const shownRequest = useRef<string | null>(null);
  const [switchingTable, setSwitchingTable] = useState(false);
  const [tableNotice, setTableNotice] = useState<'gone' | 'failed' | 'unloaded' | null>(null);
  const dinersParam = selection ? selectionParam(selection) : undefined;

  const latestSelection = useRef(selection);
  latestSelection.current = selection;
  // False when the remembered table could not be honoured (the diners
  // list would not load): the reader's own menu is shown for now, and
  // that must not overwrite the table they left set.
  const rememberTable = useRef(true);
  // Bumped to refetch the menu for the same table (its diners were edited).
  const [menuVersion, setMenuVersion] = useState(0);
  const hideForRefresh = useRef(false);
  const [dinersRefresh, setDinersRefresh] = useState(0);
  const seenDinersVersion = useRef(dinersChangedCount());
  // Diners were edited since this menu was filtered: it stays down until
  // it has been asked for again ('failed' = the refresh did not get through).
  const [dinersStale, setDinersStale] = useState<'checking' | 'failed' | null>(null);

  // Coming back from Settings → People you order for: the diners on
  // screen, and the menu filtered with their old lists, are out of date.
  useFocusEffect(
    useCallback(() => {
      if (dinersChangedCount() === seenDinersVersion.current) return;
      // Down at once: a dish with an allergen just added to someone's
      // list must not sit there as fine while the new lists load.
      setDinersStale('checking');
      setDinersRefresh((n) => n + 1);
    }, []),
  );

  useEffect(() => {
    if (jwt === undefined) return;
    if (!jwt) {
      setDinersStale(null);
      setSelection(DEFAULT_SELECTION);
      return;
    }
    let cancelled = false;
    void (async () => {
      // On a refresh, the table on screen; on first load, the remembered one.
      const onScreen = latestSelection.current;
      const wanted = onScreen ?? (await loadSelection());
      try {
        const res = await fetchDiners(jwt);
        if (cancelled) return;
        seenDinersVersion.current = dinersChangedCount();
        setDiners(res.diners);
        // A diner deleted since simply drops out here.
        const kept = pruneSelection(wanted, res.diners);
        if (!sameSelection(kept, wanted)) {
          void saveSelection(kept);
          // A strictness tap made at the table that just lost someone was
          // about that table; it must not carry to a smaller one (least of
          // all as "relaxed" on the reader's own menu).
          if (onScreen) setStrictnessOverride(null);
        }
        if (onScreen) {
          // Same table or not, its lists may have changed: take the old
          // dishes down and ask again.
          hideForRefresh.current = true;
          setSwitchingTable(true);
          setDinersStale(null);
          setMenuVersion((v) => v + 1);
        }
        setSelection(kept);
      } catch {
        if (cancelled) return;
        if (onScreen) {
          // The menu on screen is out of date and stays down; offer a retry.
          setDinersStale('failed');
          return;
        }
        // No switcher without the list. The reader's own menu is the safe
        // one to show; asking for a table that may not exist is not. But
        // say so if they had left it on someone else, and do not forget
        // that table on their behalf.
        if (!sameSelection(wanted, DEFAULT_SELECTION)) {
          rememberTable.current = false;
          setTableNotice('unloaded');
        }
        setSelection(DEFAULT_SELECTION);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [jwt, dinersRefresh]);

  // Load the restaurant header once per id. Toggling strictness later
  // shouldn't re-fetch this — the header doesn't depend on it.
  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    setLoadingRestaurant(true);
    fetchRestaurant(id)
      .then((r) => {
        if (!cancelled) setRestaurant(r);
      })
      .catch((e) => {
        if (!cancelled) setError((e as Error).message);
      })
      .finally(() => {
        if (!cancelled) setLoadingRestaurant(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  // Refetch items whenever id, jwt, or the strictness override change.
  // Reset the per-item "show anyway" set so refetching clears stale
  // overrides too (otherwise a swapped-out item id could still appear
  // visible when the new payload says it isn't there).
  useEffect(() => {
    if (!id || jwt === undefined || selection === undefined) return;
    let cancelled = false;
    const asked = selection;
    const previous = appliedSelection.current;
    const request = `${id}|${strictnessOverride ?? ''}|${menuVersion}`;
    // The chips were just put back to the table already on screen (a
    // switch failed). That menu is still right; asking again could fail
    // too and take the whole screen down with it.
    if (previous !== null && sameSelection(asked, previous) && shownRequest.current === request) {
      setLoadingItems(false);
      setSwitchingTable(false);
      return;
    }
    let retrying = false;
    setLoadingItems(true);
    setShownAnyway(new Set());
    // From here until the answer, the chips name a table the dishes on
    // screen were not filtered for (or its lists were just edited).
    setSwitchingTable(
      (previous !== null && !sameSelection(asked, previous)) || hideForRefresh.current,
    );
    hideForRefresh.current = false;

    fetchRestaurantItems(id, {
      jwt: jwt ?? undefined,
      strictness: strictnessOverride ?? undefined,
      diners: dinersParam,
    })
      .then((res) => {
        if (cancelled) return;
        // Remembered only once a menu has actually come back for it.
        appliedSelection.current = asked;
        shownRequest.current = request;
        if (jwt && rememberTable.current) void saveSelection(asked);
        setSwitchingTable(false);
        setFilter(res.filter);
        setRawItems(res.items);
        setSections(groupItemsBySection(res.items));
        const totalVisible = res.items.filter((it) => it.status === 'visible').length;
        tracker.track('menu_filtered', {
          restaurant_slug: id,
          visible_count: totalVisible,
          hidden_count: res.items.length - totalVisible,
          filter_source: res.filter.source,
        });
        if (!tapFiredRef.current) {
          tapFiredRef.current = true;
          tracker.track('restaurant_tap', { restaurant_slug: id, from: tapFrom });
        }
      })
      .catch(async (e) => {
        if (cancelled) return;
        // The API refuses a table naming a diner who no longer exists
        // (404) rather than filter without them. Check that is what
        // happened, then ask again for whoever is left and say so. The
        // old table's dishes stay down until that menu arrives.
        if (jwt && dinersParam && e instanceof RestaurantFetchError && e.status === 404) {
          const current = await fetchDiners(jwt).catch(() => null);
          if (cancelled) return;
          const kept = current ? pruneSelection(asked, current.diners) : null;
          if (current && kept && !sameSelection(kept, asked)) {
            // Still loading: the retry for whoever is left starts next.
            retrying = true;
            // Any strictness tap was about the table that no longer exists.
            setStrictnessOverride(null);
            setDiners(current.diners);
            setSwitchingTable(true);
            setTableNotice('gone');
            setSelection(kept);
            return;
          }
        }
        // A menu is already on screen for the previous table. Put the
        // chips back to match it rather than show a table nothing was
        // filtered for.
        if (previous !== null && !sameSelection(asked, previous)) {
          setSwitchingTable(false);
          setTableNotice('failed');
          setSelection(previous);
          return;
        }
        setError((e as Error).message);
      })
      .finally(() => {
        if (!cancelled && !retrying) setLoadingItems(false);
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, jwt, strictnessOverride, dinersParam, selection === undefined, menuVersion]);

  const toggleOverride = (itemId: string) => {
    setShownAnyway((prev) => {
      const next = new Set(prev);
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
  };

  // Phase 4.2 — flip an item's persistent override server-side and
  // patch local state so the chip updates without a full refetch.
  // No-op without a JWT — the screen falls back to session overrides.
  const setPersistentOverride = async (itemId: string, next: boolean) => {
    if (!jwt) return;
    try {
      if (next) await setNeverHide(itemId, jwt);
      else await clearNeverHide(itemId, jwt);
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

  const overriddenSections = useMemo(
    () => applyOverrides(sections, shownAnyway),
    [sections, shownAnyway],
  );

  if (!id) {
    return <CenteredMessage text="Missing restaurant id." />;
  }
  // First-time load: wait for both before showing the page.
  if ((loadingRestaurant || loadingItems) && (!restaurant || !filter)) {
    return (
      <View style={styles.center} testID="restaurant-loading">
        <ActivityIndicator size="large" color={colors.bite} />
      </View>
    );
  }
  if (error) {
    return <CenteredMessage text={`Could not load restaurant — ${error}`} />;
  }
  if (!restaurant || !filter) {
    return <CenteredMessage text="Restaurant not found." />;
  }

  const forDiners = (filter.diners ?? []).length > 0;
  const heldStrict =
    forDiners &&
    !loadingItems &&
    strictnessOverride !== null &&
    strictnessOverride !== filter.strictness;
  const totalHidden = overriddenSections.reduce((acc, s) => acc + s.hidden.length, 0);
  const totalVisible = overriddenSections.reduce((acc, s) => acc + s.visible.length, 0);

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {restaurant.banner_url ? (
        // Decorative, like web's alt="": the headline names the place.
        <Image
          source={{ uri: restaurant.banner_url }}
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          testID="restaurant-banner"
          contentFit="cover"
          style={styles.banner}
        />
      ) : null}
      <Text style={styles.eyebrow}>{restaurant.city.name}, {restaurant.city.region}</Text>
      <View style={styles.titleRow}>
        {restaurant.logo_url ? (
          <Image
            source={{ uri: restaurant.logo_url }}
            accessible={false}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            testID="restaurant-logo"
            contentFit="cover"
            style={styles.logo}
          />
        ) : null}
        <Text style={styles.headline}>{restaurant.name}</Text>
      </View>
      <Text style={styles.summary}>
        {switchingTable || dinersStale ? (
          <>Checking the menu for the people you picked…</>
        ) : filter.source === 'none' && filter.strictness !== 'strict' ? (
          <>
            Showing <Text style={styles.bold}>{totalVisible}</Text> item
            {totalVisible === 1 ? '' : 's'}. No filter applied.
          </>
        ) : (
          <>
            Showing <Text style={styles.bold}>{totalVisible}</Text> item
            {totalVisible === 1 ? '' : 's'} that match your filter
            {totalHidden > 0 ? `, hiding ${totalHidden}.` : '.'}
          </>
        )}
      </Text>
      <FilterBadge filter={filter} />
      <StrictnessToggle
        // With diners picked the API keeps the strictest setting at the
        // table, so show what was applied rather than what was tapped.
        active={
          forDiners && !loadingItems
            ? filter.strictness
            : (strictnessOverride ?? filter.strictness)
        }
        loading={loadingItems || dinersStale !== null}
        onChange={(next) => {
          tracker.track('filter_changed', {
            kind: 'strictness',
            from: strictnessOverride ?? filter.strictness,
            to: next,
          });
          setStrictnessOverride(next);
        }}
      />
      {heldStrict ? (
        <Text style={styles.muted} testID="strictness-held">
          Kept at {filter.strictness}, the strictest setting at this table. It can be raised here
          but not lowered.
        </Text>
      ) : null}
      {/* Not on a "who's eating" menu: the link would carry the avoid
          lists of the people picked, and those are private to this account. */}
      {forDiners ? null : <ShareLinkButton slug={restaurant.slug} filter={filter} />}

      {jwt && diners && selection ? (
        <WhoIsEating
          diners={diners}
          selection={selection}
          loading={loadingItems || dinersStale !== null}
          onToggle={(dinerId) => {
            setTableNotice(null);
            // A strictness tap this table refused was about this table.
            // It must not come back to life on the next one — least of
            // all as a "relaxed" on the reader's own menu.
            if (heldStrict) setStrictnessOverride(null);
            setSelection(toggleSelection(selection, dinerId));
          }}
        />
      ) : null}
      {tableNotice ? (
        <View style={styles.tableNotice} testID={`table-notice-${tableNotice}`}>
          <Text style={styles.tableNoticeText}>
            {tableNotice === 'failed'
              ? 'Couldn\u2019t load the menu for that table, so it has not changed. Try again.'
              : tableNotice === 'unloaded'
                ? 'Couldn\u2019t load the people you order for, so this is your own menu. Reopen this menu to try again.'
                : dinersParam
                ? 'Someone you picked is no longer saved and has been left out. This menu is for everyone else you picked.'
                : 'Someone you picked is no longer saved, so this is your own menu again.'}
          </Text>
        </View>
      ) : null}

      <AllergenNotice />

      {dinersStale === 'failed' ? (
        <View style={styles.tableNotice} testID="table-stale">
          <Text style={styles.tableNoticeText}>
            The people you order for were changed, and the menu couldn’t be updated to match. It is
            hidden until it can be.
          </Text>
          <Pressable
            accessibilityRole="button"
            testID="table-stale-retry"
            onPress={() => {
              setDinersStale('checking');
              setDinersRefresh((n) => n + 1);
            }}
          >
            <Text style={styles.tableNoticeText}>Try again</Text>
          </Pressable>
        </View>
      ) : switchingTable || dinersStale ? (
        <Text style={styles.empty} testID="table-switching">
          Updating the menu…
        </Text>
      ) : (
        <>
          {/* Picks are ranked by the reader's own taste, so they only
              belong on a menu the reader is eating from. */}
          {!selection || selection.includes(DINER_ME) ? (
            <TopPicksRow items={rawItems} restaurantId={id} signedIn={!!jwt} />
          ) : null}

          {overriddenSections.map((section) => (
            <SectionBlock
              key={section.id ?? '__none__'}
              section={section}
              restaurantSlug={restaurant.slug}
              shownAnyway={shownAnyway}
              onToggleOverride={toggleOverride}
              onSetPersistentOverride={setPersistentOverride}
              // "Never hide" is the reader's standing call about their
              // own restrictions; the API ignores it on a shared table.
              allowPersistent={!!jwt && !dinersParam}
            />
          ))}

          {overriddenSections.length === 0 && (
            <Text style={styles.empty}>No published items at this restaurant yet.</Text>
          )}
        </>
      )}
    </ScrollView>
  );
}

/**
 * Legal remediation E1 — point-of-use allergen disclaimer.
 *
 * Persistent and non-dismissable: it sits at the top of every filtered
 * menu so "safe to eat" is never read as a guarantee. Mirrors the web
 * <AllergenNotice> and the ToS allergen disclaimer.
 */
function AllergenNotice() {
  return (
    <View style={styles.allergenNotice} testID="allergen-notice">
      <Text style={styles.allergenText}>
        <Text style={styles.allergenStrong}>A filter, not a guarantee. </Text>
        BiteWorthy reads menus with AI and your dietary filter — but recipes change and a result
        can still miss an allergen. Always confirm with the restaurant before ordering for a
        serious allergy.
      </Text>
    </View>
  );
}

function FilterBadge({ filter }: { filter: FilterSummary }) {
  // On a "who's eating" menu, the names say more than the source does.
  const names = (filter.diners ?? []).map((d) => d.name);
  const label = names.length > 0 ? `For ${names.join(', ')}` : filterSourceLabel(filter);
  return (
    <View style={styles.filterBadge} testID="filter-badge">
      <Text style={styles.filterText}>
        {label} · {filter.strictness}
      </Text>
    </View>
  );
}

export function StrictnessToggle({
  active,
  loading,
  onChange,
}: {
  active: Strictness;
  loading: boolean;
  onChange: (next: Strictness) => void;
}) {
  return (
    <View style={styles.strictnessRow} testID="strictness-toggle">
      {STRICTNESSES.map((s) => {
        const selected = s === active;
        return (
          <Pressable
            key={s}
            testID={`strictness-${s}`}
            accessibilityRole="button"
            accessibilityState={{ selected, disabled: loading }}
            onPress={() => {
              if (!loading && !selected) onChange(s);
            }}
            style={[styles.strictnessChip, selected && styles.strictnessChipSelected]}
          >
            <Text
              style={[
                styles.strictnessText,
                selected && styles.strictnessTextSelected,
              ]}
            >
              {capitalize(s)}
            </Text>
          </Pressable>
        );
      })}
      {loading && (
        <ActivityIndicator
          size="small"
          color={colors.bite}
          style={styles.strictnessSpinner}
          testID="strictness-spinner"
        />
      )}
    </View>
  );
}

function ShareLinkButton({ slug, filter }: { slug: string; filter: FilterSummary }) {
  const tracker = useTracker();
  const handlePress = async () => {
    const url = buildShareUrl(slug, filter);
    await Share.share({ message: url, url });
    tracker.track('share_link_copied', { restaurant_slug: slug, via: 'native_share' });
  };
  return (
    <Pressable
      testID="share-link"
      accessibilityRole="button"
      onPress={handlePress}
      style={styles.shareButton}
    >
      <Text style={styles.shareText}>🔗 Share filter</Text>
    </Pressable>
  );
}

function capitalize(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function SectionBlock({
  section,
  restaurantSlug,
  shownAnyway,
  onToggleOverride,
  onSetPersistentOverride,
  allowPersistent,
}: {
  section: ItemSection<RestaurantItem>;
  restaurantSlug?: string;
  shownAnyway: Set<string>;
  onToggleOverride: (itemId: string) => void;
  onSetPersistentOverride: (itemId: string, next: boolean) => void;
  allowPersistent: boolean;
}) {
  const [hiddenOpen, setHiddenOpen] = useState(false);
  return (
    <View style={styles.section}>
      <Text style={styles.sectionName}>{section.name}</Text>

      {section.visible.map((item) => (
        <ItemRow
          key={item.id}
          item={item}
          restaurantSlug={restaurantSlug}
          overridden={shownAnyway.has(item.id) || item.overridden_by_user === true}
          onToggleOverride={onToggleOverride}
          onSetPersistentOverride={onSetPersistentOverride}
          allowPersistent={allowPersistent}
        />
      ))}

      {section.visible.length === 0 && section.hidden.length > 0 && (
        <Text style={styles.muted}>
          Every item in this section is hidden by your filter.
        </Text>
      )}

      {section.hidden.length > 0 && (
        <Pressable
          onPress={() => setHiddenOpen((v) => !v)}
          testID={`toggle-hidden-${section.id ?? 'none'}`}
          accessibilityRole="button"
          style={styles.hiddenToggle}
        >
          <Text style={styles.hiddenToggleText}>
            {hiddenOpen ? '▾ Hide' : '▸ Show'} items hidden by your filter (
            {section.hidden.length})
          </Text>
        </Pressable>
      )}

      {hiddenOpen &&
        section.hidden.map((item) => (
          <ItemRow
            key={item.id}
            item={item}
            restaurantSlug={restaurantSlug}
            hidden
            overridden={false}
            onToggleOverride={onToggleOverride}
            onSetPersistentOverride={onSetPersistentOverride}
            allowPersistent={allowPersistent}
          />
        ))}
    </View>
  );
}

export function HiddenReasonChip({ reason }: { reason: HideReason }) {
  // On a "who's eating" menu: whose restriction this is.
  const who = reasonDinersLabel(reason);
  return (
    <View style={styles.chip} testID={`chip-${reason.kind}`}>
      <Text style={styles.chipText}>
        {hiddenReasonLabel(reason)}
        {who ? ` · ${who}` : ''}
      </Text>
    </View>
  );
}

function CenteredMessage({ text }: { text: string }) {
  return (
    <View style={styles.center}>
      <Text style={styles.body}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  content: {
    paddingTop: 60,
    paddingHorizontal: space['6'],
    paddingBottom: space['12'],
    gap: space['3'],
  },
  center: {
    flex: 1,
    backgroundColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
    padding: space['6'],
  },
  eyebrow: {
    color: colors.bite,
    fontSize: fontSize.sm,
    fontWeight: '600',
    letterSpacing: 1.5,
    textTransform: 'uppercase',
  },
  headline: {
    flex: 1,
    fontSize: fontSize['2xl'],
    fontWeight: '700',
    color: colors.text,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space['3'],
  },
  logo: {
    width: 56,
    height: 56,
    borderRadius: radius.md,
    backgroundColor: colors.bgAlt,
  },
  banner: {
    width: '100%',
    aspectRatio: 8 / 3,
    borderRadius: radius.lg,
    backgroundColor: colors.bgAlt,
  },
  summary: {
    fontSize: fontSize.base,
    color: colors.text,
  },
  bold: {
    fontWeight: '700',
  },
  body: {
    fontSize: fontSize.base,
    color: colors.text,
  },
  empty: {
    color: colors.textMuted,
    fontSize: fontSize.base,
    paddingVertical: space['6'],
    textAlign: 'center',
  },
  muted: {
    color: colors.textMuted,
    fontSize: fontSize.sm,
    paddingVertical: space['2'],
  },
  filterBadge: {
    alignSelf: 'flex-start',
    paddingHorizontal: space['3'],
    paddingVertical: space['1'],
    borderRadius: 999,
    backgroundColor: colors.biteLight,
  },
  filterText: {
    color: colors.biteDark,
    fontSize: fontSize.sm,
    fontWeight: '600',
  },
  strictnessRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space['2'],
    marginTop: space['1'],
  },
  strictnessChip: {
    paddingHorizontal: space['3'],
    paddingVertical: space['1'],
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bgAlt,
  },
  strictnessChipSelected: {
    borderColor: colors.bite,
    backgroundColor: colors.biteLight,
  },
  strictnessText: {
    color: colors.textMuted,
    fontSize: fontSize.sm,
    fontWeight: '600',
  },
  strictnessTextSelected: {
    color: colors.biteDark,
  },
  strictnessSpinner: {
    marginLeft: space['1'],
  },
  shareButton: {
    alignSelf: 'flex-start',
    paddingHorizontal: space['3'],
    paddingVertical: space['1'],
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bgAlt,
  },
  shareText: {
    color: colors.text,
    fontSize: fontSize.sm,
    fontWeight: '600',
  },
  section: {
    marginTop: space['4'],
    gap: space['2'],
  },
  sectionName: {
    fontSize: fontSize.lg,
    fontWeight: '700',
    color: colors.text,
  },
  tableNotice: {
    borderRadius: radius.md,
    backgroundColor: colors.biteLight,
    paddingHorizontal: space['3'],
    paddingVertical: space['2'],
  },
  tableNoticeText: {
    color: colors.biteDark,
    fontSize: fontSize.sm,
  },
  chip: {
    paddingHorizontal: space['2'],
    paddingVertical: space['0_5'],
    borderRadius: 999,
    backgroundColor: colors.bgAlt,
    borderWidth: 1,
    borderColor: colors.border,
  },
  chipText: {
    fontSize: fontSize.xs,
    color: colors.hide,
    fontWeight: '600',
  },
  allergenNotice: {
    marginTop: space['2'],
    padding: space['3'],
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.warn,
    backgroundColor: 'rgba(245, 159, 0, 0.1)',
  },
  allergenText: {
    fontSize: fontSize.sm,
    color: colors.text,
    lineHeight: 20,
  },
  allergenStrong: {
    fontWeight: '700',
  },
  hiddenToggle: {
    paddingVertical: space['2'],
  },
  hiddenToggleText: {
    color: colors.bite,
    fontSize: fontSize.sm,
    fontWeight: '600',
  },
});
