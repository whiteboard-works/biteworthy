'use client';

import { useState, useEffect, type ReactElement } from 'react';
import Link from 'next/link';
import type { RestaurantSummary } from '../../lib/restaurants';
import { browse, cityOptions, nearestCity } from '../../lib/restaurant-browse';
import { RestaurantCards } from '../_RestaurantCards';
import { fetchHealth } from '../../lib/health';
import { useNearMe } from './_useNearMe';

export const PAGE_SIZE = 12;

const CHIP = 'rounded-full border px-bw-3 py-bw-1 text-bw-sm font-bold transition';
const CHIP_ON = 'border-bite bg-bite text-white';
const CHIP_OFF = 'border-zinc-300 bg-white text-zinc-700 hover:border-bite';

/**
 * Name search, city filter, and nearest-first ordering over the
 * SSR-delivered restaurant list, all applied locally.
 *
 * Deliberately NOT wired to the API's `?q=` ILIKE search: an SSR search
 * would route every visitor's query through the Next server's egress IP
 * — the single shared rack-attack bucket `fetchRestaurantItemsClient`'s
 * comment warns about — and give Next's Data Cache an unbounded key per
 * distinct query. The page already ships the full published list (a
 * couple dozen restaurants at most during the Durango beta), so a local
 * substring match is instant, uncacheable-problem-free, and equivalent
 * to the server's name ILIKE. The API's index cap (INDEX_LIMIT, 100)
 * is what makes "full list" true — if the index ever paginates or the
 * restaurant count approaches the cap, this must switch to server
 * search or the filter will confidently deny restaurants it never saw.
 *
 * "Load more" / "Show all" only reveal more of that same list; nothing
 * is fetched.
 */
export function RestaurantSearch({
  restaurants,
}: {
  restaurants: RestaurantSummary[];
}): ReactElement {
  const [query, setQuery] = useState('');
  // undefined: no explicit choice, so the nearest city applies once the
  // location is known. null: the person picked "All".
  const [cityChoice, setCityChoice] = useState<string | null | undefined>(undefined);
  const [visible, setVisible] = useState(PAGE_SIZE);
  const [assistantConfigured, setAssistantConfigured] = useState<boolean | null>(null);
  const nearMe = useNearMe();

  useEffect(() => {
    let active = true;
    fetchHealth()
      .then((health) => {
        if (active) setAssistantConfigured(health.assistant_configured);
      })
      .catch(() => {
        if (active) setAssistantConfigured(false);
      });
    return () => {
      active = false;
    };
  }, []);

  // A shared `?city=` / `?q=` link. In an effect, not `useSearchParams`:
  // that would opt this ISR page's list out of the server-rendered HTML.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const city = params.get('city');
    const q = params.get('q');
    // Only a city on the list counts as a choice; a stale slug must not
    // switch off the nearest-city default.
    if (city && restaurants.some((r) => r.city.slug === city)) setCityChoice(city);
    if (q) setQuery(q);
  }, [restaurants]);

  const q = query.trim();
  const cities = cityOptions(restaurants, nearMe.origin);
  // The nearest city is a default the person never picked, so a search
  // looks past it rather than denying a restaurant in the next city over.
  const nearest = nearMe.origin && !q ? nearestCity(restaurants, nearMe.origin) : null;
  const preferred = cityChoice === undefined ? nearest : cityChoice;
  // An unknown slug (stale link, or a city with nothing published) is "All".
  const city = cities.some((c) => c.slug === preferred) ? (preferred ?? null) : null;

  const matches = browse(restaurants, { query, city, origin: nearMe.origin });
  const shownCount = Math.min(visible, matches.length);
  const miles: Record<string, number> = {};
  for (const row of matches) if (row.miles !== null) miles[row.restaurant.id] = row.miles;

  const changeQuery = (next: string): void => {
    setQuery(next);
    setVisible(PAGE_SIZE);
    syncUrl({ q: next.trim() });
  };
  const pickCity = (slug: string | null): void => {
    setCityChoice(slug);
    setVisible(PAGE_SIZE);
    syncUrl({ city: slug ?? '' });
  };
  const clearFilters = (): void => {
    setQuery('');
    setCityChoice(null);
    setVisible(PAGE_SIZE);
    syncUrl({ q: '', city: '' });
  };

  return (
    <>
      <div className="mt-bw-6 flex flex-wrap items-center gap-bw-3">
        <input
          type="search"
          value={query}
          onChange={(e) => changeQuery(e.target.value)}
          placeholder="Search restaurants by name"
          aria-label="Search restaurants"
          data-testid="restaurant-search"
          className="w-full max-w-md rounded-bw-md border border-zinc-300 px-bw-3 py-bw-2 text-bw-base"
        />
        <button
          type="button"
          onClick={nearMe.toggle}
          aria-pressed={nearMe.status === 'on'}
          data-testid="near-me"
          className={`${CHIP} py-bw-2 ${nearMe.status === 'on' ? CHIP_ON : CHIP_OFF}`}
        >
          {nearMe.status === 'locating' ? 'Locating…' : 'Near me'}
        </button>
      </div>

      {(nearMe.status === 'denied' || nearMe.status === 'unavailable') && (
        <p className="mt-bw-2 text-bw-sm text-zinc-600" role="status" data-testid="near-me-note">
          {nearMe.status === 'denied'
            ? 'Location is blocked for this site, so the list stays A–Z. Pick a city instead.'
            : 'Couldn’t get your location, so the list stays A–Z. Tap Near me to try again.'}
        </p>
      )}

      {cities.length > 1 && (
        <div
          className="mt-bw-4 flex flex-wrap gap-bw-2"
          role="group"
          aria-label="Filter by city"
          data-testid="city-filter"
        >
          <button
            type="button"
            onClick={() => pickCity(null)}
            aria-pressed={city === null}
            data-testid="city-filter-all"
            className={`${CHIP} ${city === null ? CHIP_ON : CHIP_OFF}`}
          >
            All ({restaurants.length})
          </button>
          {cities.map((c) => (
            <button
              key={c.slug}
              type="button"
              onClick={() => pickCity(c.slug)}
              aria-pressed={city === c.slug}
              data-testid={`city-filter-${c.slug}`}
              className={`${CHIP} ${city === c.slug ? CHIP_ON : CHIP_OFF}`}
            >
              {c.label} ({c.count})
            </button>
          ))}
        </div>
      )}

      {matches.length === 0 ? (
        <div
          className="mt-bw-8 rounded-bw-lg border border-zinc-200 bg-zinc-50 p-bw-6 text-bw-base text-zinc-600"
          data-testid="restaurants-empty"
        >
          {q || city ? (
            <>
              No restaurants match{q ? <> &ldquo;{q}&rdquo;</> : null}
              {city ? ' in this city' : ''}.{' '}
              <button
                type="button"
                onClick={clearFilters}
                data-testid="restaurants-clear-search"
                className="font-bold text-bite underline hover:text-bite-dark"
              >
                {city ? 'Clear filters' : 'Clear search'}
              </button>
            </>
          ) : assistantConfigured === false ? (
            <>No published menus yet. Check back soon — we&rsquo;re adding menus.</>
          ) : (
            <>
              No published menus yet.{' '}
              <Link
                href="/chat"
                data-testid="restaurants-empty-chat"
                className="font-bold text-bite underline hover:text-bite-dark"
              >
                Add one from a photo →
              </Link>
            </>
          )}
        </div>
      ) : (
        <>
          <div className="mt-bw-8" data-testid="restaurants-list">
            {/* Every match is in the HTML, so crawlers and find-in-page reach
                the cards past the first page; the rest are only hidden. */}
            <RestaurantCards
              restaurants={matches.map((row) => row.restaurant)}
              miles={miles}
              visibleCount={shownCount}
            />
          </div>
          <div className="mt-bw-6 flex flex-wrap items-center gap-bw-3">
            <p className="text-bw-sm text-zinc-600" data-testid="restaurants-count">
              Showing {shownCount} of {matches.length}
            </p>
            {shownCount < matches.length && (
              <>
                <button
                  type="button"
                  onClick={() => setVisible(visible + PAGE_SIZE)}
                  data-testid="restaurants-load-more"
                  className={`${CHIP} ${CHIP_ON}`}
                >
                  Load more
                </button>
                <button
                  type="button"
                  onClick={() => setVisible(matches.length)}
                  data-testid="restaurants-show-all"
                  className={`${CHIP} ${CHIP_OFF}`}
                >
                  Show all ({matches.length})
                </button>
              </>
            )}
          </div>
        </>
      )}
    </>
  );
}

/** Keeps the filters in the address bar so the view can be shared. */
function syncUrl(changes: { q?: string; city?: string }): void {
  const url = new URL(window.location.href);
  for (const [key, value] of Object.entries(changes)) {
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  try {
    window.history.replaceState(window.history.state, '', url);
  } catch {
    // Safari caps replaceState calls per 30s; a stale URL beats a broken search box.
  }
}
