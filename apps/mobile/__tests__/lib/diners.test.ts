import {
  createDiner,
  deleteDiner,
  DinerError,
  dinersChangedCount,
  fetchDiners,
  updateDiner,
} from '../../lib/api/diners';
import { fetchRestaurantItems } from '../../lib/api/restaurants';

type FetchCall = Parameters<typeof fetch>;
type FetchMock = jest.Mock<Promise<Response>, FetchCall>;

function fakeFetch(status: number, body?: unknown): FetchMock {
  return jest.fn(
    async (..._args: FetchCall) =>
      ({
        ok: status >= 200 && status < 300,
        status,
        json: async () => body,
      }) as unknown as Response,
  ) as FetchMock;
}

describe('diners API (mobile)', () => {
  it('lists with the bearer token', async () => {
    const fetchImpl = fakeFetch(200, { diners: [], max: 10 });
    expect(await fetchDiners('jwt-1', { fetchImpl })).toEqual({ diners: [], max: 10 });
    expect(String(fetchImpl.mock.calls[0]![0])).toContain('/api/v1/profile/diners');
    const init = fetchImpl.mock.calls[0]![1] as { headers: Record<string, string> };
    expect(init.headers.Authorization).toBe('Bearer jwt-1');
  });

  it('creates by name', async () => {
    const fetchImpl = fakeFetch(201, { id: 'd-1', name: 'Max' });
    await createDiner('Max', 'jwt-1', { fetchImpl });
    const init = fetchImpl.mock.calls[0]![1] as { method: string; body: string };
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ name: 'Max' });
  });

  it('passes a share link through for the API to read', async () => {
    const fetchImpl = fakeFetch(201, { id: 'd-1' });
    await createDiner('Sam', 'jwt-1', { fetchImpl, shareLink: 'https://x/r/y?p=abc' });
    const init = fetchImpl.mock.calls[0]![1] as { body: string };
    expect(JSON.parse(init.body)).toEqual({ name: 'Sam', share_link: 'https://x/r/y?p=abc' });
  });

  // The avoid lists change by add_/remove_ only: a whole list sent from
  // a screen loaded earlier would erase an allergen added elsewhere.
  it('sends an avoid change as a diff', async () => {
    const fetchImpl = fakeFetch(200, { id: 'd-1' });
    await updateDiner('d-1', { add_avoid_ingredient_ids: ['ing-1'] }, 'jwt-1', { fetchImpl });
    const init = fetchImpl.mock.calls[0]![1] as { method: string; body: string };
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(init.body)).toEqual({ add_avoid_ingredient_ids: ['ing-1'] });
  });

  // "Name has already been taken" is something the person can act on.
  it("surfaces the API's own sentence, with the status", async () => {
    const fetchImpl = fakeFetch(422, { error: 'Validation failed: Name has already been taken' });
    await expect(createDiner('Max', 'jwt-1', { fetchImpl })).rejects.toMatchObject({
      status: 422,
      message: 'Name has already been taken',
    });
    await expect(fetchDiners('jwt-1', { fetchImpl: fakeFetch(401, {}) })).rejects.toBeInstanceOf(
      DinerError,
    );
  });

  // The menu screen compares this on focus to know its dishes were
  // filtered with a list that has since been edited.
  it('counts writes that went through, and nothing else', async () => {
    const before = dinersChangedCount();
    await fetchDiners('jwt-1', { fetchImpl: fakeFetch(200, { diners: [], max: 10 }) });
    await expect(
      updateDiner('d-1', { name: 'Max' }, 'jwt-1', { fetchImpl: fakeFetch(422, { error: 'no' }) }),
    ).rejects.toBeInstanceOf(DinerError);
    expect(dinersChangedCount()).toBe(before);

    await deleteDiner('d-1', 'jwt-1', { fetchImpl: fakeFetch(204) });
    expect(dinersChangedCount()).toBe(before + 1);
  });

  it('treats a 204 delete as done without parsing a body', async () => {
    await expect(
      deleteDiner('d-1', 'jwt-1', { fetchImpl: fakeFetch(204) }),
    ).resolves.toBeUndefined();
  });
});

describe('fetchRestaurantItems with diners (mobile)', () => {
  const body = { restaurant_id: 'r-1', filter: {}, items: [] };

  it('sends who is eating for a signed-in caller', async () => {
    const fetchImpl = fakeFetch(200, body);
    await fetchRestaurantItems('r-1', { fetchImpl, jwt: 'jwt-1', diners: 'me,d-1' });
    expect(String(fetchImpl.mock.calls[0]![0])).toContain('diners=me%2Cd-1');
  });

  // Diners belong to an account; the API answers an anonymous `?diners=`
  // with a 401, not a menu.
  it('never sends diners anonymously', async () => {
    const fetchImpl = fakeFetch(200, body);
    await fetchRestaurantItems('r-1', { fetchImpl, diners: 'me,d-1' });
    expect(String(fetchImpl.mock.calls[0]![0])).not.toContain('diners');
  });
});
