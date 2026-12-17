import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockUpload = vi.fn();
const mockForget = vi.fn();
vi.mock('../chat', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../chat')>()),
  uploadAttachment: (file: File) => mockUpload(file),
  forgetPreview: (id: string) => mockForget(id),
}));

import { NotSignedInError } from '../chat';
import { addCity, PhotoReadError, readRestaurantPhotos, tidyCityName } from '../restaurant-photos';

const fetchMock = vi.fn();

function respond(status: number, body: unknown) {
  fetchMock.mockResolvedValue(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    }),
  );
}

beforeEach(() => {
  mockUpload.mockReset();
  mockForget.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

describe('readRestaurantPhotos', () => {
  it('uploads each photo, then reads them by id in the order picked', async () => {
    mockUpload.mockResolvedValueOnce({ id: 'a1' }).mockResolvedValueOnce({ id: 'a2' });
    respond(201, { restaurant: { name: 'Red Iguana' }, city: {}, photos: [] });
    const files = [new File(['x'], 'sign.jpg'), new File(['y'], 'menu.jpg')];

    const read = await readRestaurantPhotos(files);

    expect(read.restaurant.name).toBe('Red Iguana');
    const [path, init] = fetchMock.mock.calls[0]!;
    expect(path).toBe('/api/restaurants/photo-reads');
    expect(JSON.parse(init.body)).toEqual({ attachment_ids: ['a1', 'a2'] });
    // The chat composer's previews are not shown here; they must not pile up.
    expect(mockForget.mock.calls.flat()).toEqual(['a1', 'a2']);
  });

  it("carries the API's sentence and code when the read is refused", async () => {
    mockUpload.mockResolvedValue({ id: 'a1' });
    respond(403, { error: 'Your account can no longer add places.', code: 'contributions_locked' });

    const error = await readRestaurantPhotos([new File(['x'], 'sign.jpg')]).catch((e) => e);

    expect(error).toBeInstanceOf(PhotoReadError);
    expect(error.message).toBe('Your account can no longer add places.');
    expect(error.code).toBe('contributions_locked');
  });

  it('sends a lapsed session to sign in rather than showing an error', async () => {
    mockUpload.mockResolvedValue({ id: 'a1' });
    respond(401, { error: 'Not signed in' });

    await expect(readRestaurantPhotos([new File(['x'], 'sign.jpg')])).rejects.toBeInstanceOf(
      NotSignedInError,
    );
  });
});

describe('addCity', () => {
  it('returns the new city', async () => {
    respond(201, { id: 'c3', slug: 'moab', name: 'Moab', region: 'Utah', country: 'US' });

    const city = await addCity({ name: 'Moab', region: 'UT', country: 'US' });

    expect(city.slug).toBe('moab');
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({
      name: 'Moab',
      region: 'UT',
      country: 'US',
    });
  });

  it('treats a city we already cover as the answer', async () => {
    respond(409, { error: 'city_exists', city: { id: 'c3', slug: 'moab', name: 'Moab' } });

    expect((await addCity({ name: 'Moab', region: 'UT' })).slug).toBe('moab');
  });

  it('does not show a bare machine code as the message', async () => {
    respond(422, { error: 'invalid', code: 'invalid_argument' });

    const error = await addCity({ name: '???', region: 'UT' }).catch((e) => e);

    expect(error.message).toMatch(/could not be added/);
    expect(error.code).toBe('invalid_argument');
  });
});

describe('tidyCityName', () => {
  it('lowers a name printed in capitals, and leaves mixed case alone', () => {
    expect(tidyCityName('SALT LAKE CITY')).toBe('Salt Lake City');
    expect(tidyCityName('winston-salem')).toBe('Winston-Salem');
    expect(tidyCityName("Coeur d'Alene")).toBe("Coeur d'Alene");
  });
});
