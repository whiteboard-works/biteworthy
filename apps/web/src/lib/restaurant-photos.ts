/**
 * Starting a new restaurant from photos: upload them, ask the API who
 * the place is, and add its city when we do not cover it yet.
 *
 * Everything a read returns is what a stranger printed on a sign or a
 * menu. The form shows it in editable fields for the person to confirm;
 * nothing here creates a restaurant.
 */
import type { components } from '@biteworthy/api-types';
import { forgetPreview, NotSignedInError, uploadAttachment } from './chat';
import type { City } from './cities';

export type RestaurantPhotoRead = components['schemas']['RestaurantPhotoRead'];
export type PrintedCity = NonNullable<RestaurantPhotoRead['city']['printed']>;

/** The API reads at most this many photos at once (Restaurants::ReadPhotos::MAX_PHOTOS). */
export const MAX_READ_PHOTOS = 6;

/** Carries the API's sentence and its machine code (e.g. `contributions_locked`). */
export class PhotoReadError extends Error {
  constructor(
    message: string,
    readonly code: string | null,
  ) {
    super(message);
    this.name = 'PhotoReadError';
  }
}

async function post<T>(path: string, body: unknown, fallback: string): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (res.status === 401) throw new NotSignedInError();
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (res.ok) return json as T;
  // A city we already cover is an answer, not a failure.
  if (res.status === 409 && json.city) return json.city as T;
  const message =
    typeof json.error === 'string' && json.error.includes(' ') ? json.error : fallback;
  throw new PhotoReadError(message, typeof json.code === 'string' ? json.code : null);
}

/** Uploads the photos, then reads them. The ids come back labelled by what each photo shows. */
export async function readRestaurantPhotos(files: File[]): Promise<RestaurantPhotoRead> {
  const ids: string[] = [];
  try {
    // One at a time: each upload shrinks a photo first, and phones run
    // out of memory decoding several 12 MP images at once.
    for (const file of files) ids.push((await uploadAttachment(file)).id);
    return await post<RestaurantPhotoRead>(
      '/api/restaurants/photo-reads',
      { attachment_ids: ids },
      'Those photos could not be read. Type the name instead.',
    );
  } finally {
    // `uploadAttachment` keeps a preview of each file for the chat
    // composer; this form shows none, so let the bytes go.
    ids.forEach(forgetPreview);
  }
}

/** A sign in capitals is still "Moab": a city's name is permanent once added. */
export function tidyCityName(printed: string): string {
  const name = printed.trim().replace(/\s+/g, ' ');
  if (name !== name.toUpperCase() && name !== name.toLowerCase()) return name;
  return name
    .toLowerCase()
    .replace(/(^|[\s-])(\p{L})/gu, (_, gap: string, letter: string) => gap + letter.toUpperCase());
}

/** Adds a city we do not cover; resolves to the existing one when we already do. */
export function addCity(printed: {
  name: string;
  region: string;
  country?: string | null;
}): Promise<City> {
  return post<City>(
    '/api/cities',
    { name: printed.name, region: printed.region, country: printed.country ?? undefined },
    'That city could not be added. Pick one from the list, or try again.',
  );
}
