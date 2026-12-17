import { describe, expect, it } from 'vitest';
import { browse, cityOptions, distanceMiles, formatMiles, nearestCity } from '../restaurant-browse';
import type { RestaurantSummary } from '../restaurants';

const summary = (
  slug: string,
  name: string,
  city: string,
  coords: [number, number] | null,
): RestaurantSummary => ({
  id: slug,
  slug,
  name,
  status: 'published',
  web_path: `/restaurants/usa/colorado/${city.toLowerCase()}/${slug}`,
  city: { slug: city.toLowerCase(), name: city, region: 'Colorado' },
  logo_url: null,
  street: null,
  latitude: coords ? coords[0] : null,
  longitude: coords ? coords[1] : null,
  time_zone: null,
  hours: [],
});

// Durango ≈ 37.27,-107.88; Denver ≈ 39.74,-104.99 (about 235 mi apart).
const DURANGO = { lat: 37.2753, lng: -107.8801 };
const LIST = [
  summary('ajax', 'Ajax Diner', 'Denver', [39.7392, -104.9903]),
  summary('chamayo', 'Chamayo', 'Durango', [37.2713, -107.8812]),
  summary('no-pin', 'No Pin Cafe', 'Durango', null),
  summary('zia', 'Zia Taqueria', 'Durango', [37.2925, -107.8738]),
];

describe('distanceMiles', () => {
  it('measures Durango to Denver at roughly 235 miles', () => {
    const miles = distanceMiles(DURANGO, { lat: 39.7392, lng: -104.9903 });
    expect(miles).toBeGreaterThan(225);
    expect(miles).toBeLessThan(245);
  });
});

describe('browse', () => {
  it('keeps the list order when there is no origin', () => {
    const rows = browse(LIST, { query: '', city: null, origin: null });
    expect(rows.map((r) => r.restaurant.slug)).toEqual(['ajax', 'chamayo', 'no-pin', 'zia']);
    expect(rows.every((r) => r.miles === null)).toBe(true);
  });

  it('sorts nearest first and puts restaurants without coordinates last', () => {
    const rows = browse(LIST, { query: '', city: null, origin: DURANGO });
    expect(rows.map((r) => r.restaurant.slug)).toEqual(['chamayo', 'zia', 'ajax', 'no-pin']);
    expect(rows[3]!.miles).toBeNull();
  });

  it('narrows to a city, and the name search applies within it', () => {
    const rows = browse(LIST, { query: 'zia', city: 'durango', origin: null });
    expect(rows.map((r) => r.restaurant.slug)).toEqual(['zia']);
    expect(browse(LIST, { query: 'ajax', city: 'durango', origin: null })).toEqual([]);
  });
});

describe('cityOptions', () => {
  it('lists each city once with its count, A–Z without an origin', () => {
    expect(cityOptions(LIST, null).map((c) => [c.slug, c.count])).toEqual([
      ['denver', 1],
      ['durango', 3],
    ]);
  });

  it('lists the nearest city first when the origin is known', () => {
    expect(cityOptions(LIST, DURANGO).map((c) => c.slug)).toEqual(['durango', 'denver']);
  });
});

describe('nearestCity', () => {
  it('is the closest city when it is within reach', () => {
    expect(nearestCity(LIST, DURANGO)).toBe('durango');
  });

  it('is null when even the closest city is far away, so a distant visitor still sees everything', () => {
    expect(nearestCity(LIST, { lat: 40.7128, lng: -74.006 })).toBeNull();
  });
});

describe('formatMiles', () => {
  it('drops the decimal from ten miles up, including values that round to ten', () => {
    expect(formatMiles(1.24)).toBe('1.2 mi');
    expect(formatMiles(9.97)).toBe('10 mi');
    expect(formatMiles(23.6)).toBe('24 mi');
  });
});
