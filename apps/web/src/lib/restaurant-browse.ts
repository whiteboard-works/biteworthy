/**
 * Location filter + nearest-first ordering for the /restaurants browse
 * list. Runs in the browser over the list the page already shipped, so
 * the visitor's position never leaves their device.
 */
import type { RestaurantSummary } from './restaurants';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface BrowseRow {
  restaurant: RestaurantSummary;
  /** Miles from the origin; null without an origin or without coordinates. */
  miles: number | null;
}

export interface CityOption {
  slug: string;
  label: string;
  count: number;
  miles: number | null;
}

/** Beyond this the nearest city is not "nearby", so it is not preselected. */
export const NEARBY_MILES = 50;

const EARTH_RADIUS_MILES = 3958.8;

export function distanceMiles(a: LatLng, b: LatLng): number {
  const rad = (degrees: number): number => (degrees * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_MILES * Math.asin(Math.sqrt(h));
}

function milesTo(restaurant: RestaurantSummary, origin: LatLng | null): number | null {
  if (!origin || restaurant.latitude === null || restaurant.longitude === null) return null;
  return distanceMiles(origin, { lat: restaurant.latitude, lng: restaurant.longitude });
}

/** Known distances ascending, unknown last; ties keep their incoming order. */
function byDistance(a: number | null, b: number | null): number {
  if (a === null) return b === null ? 0 : 1;
  if (b === null) return -1;
  return a - b;
}

export function browse(
  restaurants: RestaurantSummary[],
  opts: { query: string; city: string | null; origin: LatLng | null },
): BrowseRow[] {
  const q = opts.query.trim().toLowerCase();
  const rows = restaurants
    .filter((r) => !opts.city || r.city.slug === opts.city)
    .filter((r) => !q || r.name.toLowerCase().includes(q) || r.city.name.toLowerCase().includes(q))
    .map((restaurant) => ({ restaurant, miles: milesTo(restaurant, opts.origin) }));
  return opts.origin ? rows.sort((a, b) => byDistance(a.miles, b.miles)) : rows;
}

/** One option per city in the list; a city's distance is its closest restaurant's. */
export function cityOptions(restaurants: RestaurantSummary[], origin: LatLng | null): CityOption[] {
  const cities = new Map<string, CityOption>();
  for (const r of restaurants) {
    const miles = milesTo(r, origin);
    const city = cities.get(r.city.slug);
    if (!city) {
      const label = r.city.region ? `${r.city.name}, ${r.city.region}` : r.city.name;
      cities.set(r.city.slug, { slug: r.city.slug, label, count: 1, miles });
    } else {
      city.count += 1;
      if (byDistance(miles, city.miles) < 0) city.miles = miles;
    }
  }
  return [...cities.values()].sort(
    (a, b) => byDistance(a.miles, b.miles) || a.label.localeCompare(b.label),
  );
}

export function nearestCity(restaurants: RestaurantSummary[], origin: LatLng): string | null {
  const nearest = cityOptions(restaurants, origin)[0];
  return nearest && nearest.miles !== null && nearest.miles <= NEARBY_MILES ? nearest.slug : null;
}

export function formatMiles(miles: number): string {
  if (miles < 0.1) return 'Nearby';
  const tenths = Math.round(miles * 10) / 10;
  return `${tenths < 10 ? tenths.toFixed(1) : Math.round(miles)} mi`;
}
