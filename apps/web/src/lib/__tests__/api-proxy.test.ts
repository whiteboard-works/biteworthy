import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { adminProxy, proxyAuthed, relayUpstream } from '../api-proxy';

/**
 * The proxy plumbing shared by every authenticated `/api/*` route
 * handler. These handlers had no tests before the extraction — this
 * file is the coverage for the logic they now delegate to.
 */

const mockGetServerJwt = vi.fn();
const mockGetGuestJwt = vi.fn();
vi.mock('../server-auth', () => ({
  getServerJwt: () => mockGetServerJwt(),
  getGuestJwt: () => mockGetGuestJwt(),
}));

vi.mock('../edge-headers', () => ({
  edgeHeaders: async () => ({ 'X-BW-Client-IP': '203.0.113.7', 'X-BW-Proxy-Secret': 's' }),
}));

const API_BASE = 'http://localhost:3000';

beforeEach(() => {
  mockGetServerJwt.mockReset().mockResolvedValue('jwt-123');
  mockGetGuestJwt.mockReset().mockResolvedValue(null);
  vi.stubGlobal('fetch', vi.fn());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

// Plain mock rather than `new Response(...)`, which auto-adds a
// text/plain Content-Type and so can't represent the "upstream omits
// Content-Type" case relayUpstream defaults for.
function upstream(body: string, status = 200, contentType: string | null = 'application/json') {
  return {
    status,
    text: async () => body,
    headers: { get: (name: string) => (name === 'Content-Type' ? contentType : null) },
  } as unknown as Response;
}

describe('relayUpstream', () => {
  it('mirrors status, body, and Content-Type', async () => {
    const res = await relayUpstream(upstream('{"ok":true}', 201, 'application/json'));
    expect(res.status).toBe(201);
    expect(await res.text()).toBe('{"ok":true}');
    expect(res.headers.get('Content-Type')).toBe('application/json');
  });

  it('defaults Content-Type to JSON when upstream omits it', async () => {
    const res = await relayUpstream(upstream('x', 200, null));
    expect(res.headers.get('Content-Type')).toBe('application/json');
  });

  // Rails answers a delete with 204 and no body. The Response constructor
  // rejects a body — even an empty string — on a no-body status, so the
  // relay used to throw and the browser saw a 500 for a delete that had
  // already happened: the chat stayed in the sidebar until a reload.
  it('relays a 204 without a body instead of throwing', async () => {
    const res = await relayUpstream(upstream('', 204, null));
    expect(res.status).toBe(204);
    expect(res.body).toBeNull();
  });
});

describe('proxyAuthed', () => {
  it('401s without calling Rails when the caller is not signed in', async () => {
    mockGetServerJwt.mockResolvedValue(null);
    const res = await proxyAuthed('/api/v1/profile', { method: 'PATCH', body: '{}' });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'Not signed in' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('forwards a GET with Bearer + Accept and no body / Content-Type', async () => {
    vi.mocked(fetch).mockResolvedValue(upstream('{"visits":[]}'));
    await proxyAuthed('/api/v1/profile/history?limit=5');

    const [url, init] = vi.mocked(fetch).mock.calls[0]!;
    expect(url).toBe(`${API_BASE}/api/v1/profile/history?limit=5`);
    expect(init?.method).toBe('GET');
    const headers = init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer jwt-123');
    expect(headers.Accept).toBe('application/json');
    expect(headers['Content-Type']).toBeUndefined();
    expect(init?.body).toBeUndefined();
  });

  it('forwards a mutation with the body and the JSON Content-Type', async () => {
    vi.mocked(fetch).mockResolvedValue(upstream('{"id":"r1"}', 200));
    await proxyAuthed('/api/v1/profile', { method: 'PATCH', body: '{"strictness":"strict"}' });

    const [url, init] = vi.mocked(fetch).mock.calls[0]!;
    expect(url).toBe(`${API_BASE}/api/v1/profile`);
    expect(init?.method).toBe('PATCH');
    expect(init?.body).toBe('{"strictness":"strict"}');
    expect((init?.headers as Record<string, string>)['Content-Type']).toBe('application/json');
  });

  it('passes cache through (e.g. no-store for status polling)', async () => {
    vi.mocked(fetch).mockResolvedValue(upstream('{}'));
    await proxyAuthed('/api/v1/ingestion_runs/abc', { cache: 'no-store' });
    expect(vi.mocked(fetch).mock.calls[0]![1]?.cache).toBe('no-store');
  });

  it('relays the upstream status + body back to the caller', async () => {
    vi.mocked(fetch).mockResolvedValue(upstream('{"error":"nope"}', 422));
    const res = await proxyAuthed('/api/v1/restaurants', { method: 'POST', body: '{}' });
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: 'nope' });
  });
});

describe('adminProxy', () => {
  // Admin JSON must never be cacheable: a shared/CDN cache replaying an
  // admin payload to the next visitor would leak moderation data. The
  // wrapper exists solely to make forgetting the header impossible.
  it('stamps Cache-Control: no-store on relayed upstream responses', async () => {
    vi.mocked(fetch).mockResolvedValue(upstream('{"ok":true}'));
    const res = await adminProxy('/api/v1/admin/dashboard');
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(vi.mocked(fetch).mock.calls[0]![0]).toBe(`${API_BASE}/api/v1/admin/dashboard`);
  });

  it('keeps no-store on the local 401 (signed out) short-circuit too', async () => {
    mockGetServerJwt.mockResolvedValue(null);
    const res = await adminProxy('/api/v1/admin/dashboard');
    expect(res.status).toBe(401);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('relays a Rails 404 (non-admin) verbatim', async () => {
    vi.mocked(fetch).mockResolvedValue(upstream('{"error":"not_found"}', 404));
    const res = await adminProxy('/api/v1/admin/dashboard');
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'not_found' });
  });
});

// A forged or stale session cookie still gets proxied; Rails then rejects
// the JWT and throttles by IP — which has to be the visitor's, or one
// attacker could exhaust the bucket every other web visitor shares.
describe('proxyAuthed edge headers', () => {
  it("forwards the visitor's IP even on a signed-in call", async () => {
    vi.mocked(fetch).mockResolvedValue(upstream('{}'));
    await proxyAuthed('/api/v1/me');
    const init = vi.mocked(fetch).mock.calls[0]![1] as RequestInit;
    expect(init.headers).toMatchObject({
      'X-BW-Client-IP': '203.0.113.7',
      Authorization: 'Bearer jwt-123',
    });
  });
});

// The guest account's token opens the scan flow and nothing else: a
// route has to ask for it, and a real session always wins.
describe('proxyAuthed with a guest token', () => {
  const sentAuthorization = () =>
    (vi.mocked(fetch).mock.calls[0]![1] as { headers: Record<string, string> }).headers
      .Authorization;

  beforeEach(() => {
    mockGetGuestJwt.mockResolvedValue('guest-jwt');
    vi.mocked(fetch).mockResolvedValue(upstream('{}'));
  });

  it('is not used by a route that did not opt in', async () => {
    mockGetServerJwt.mockResolvedValue(null);
    const res = await proxyAuthed('/api/v1/profile');
    expect(res.status).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('is used by a scan-flow route when nobody is signed in', async () => {
    mockGetServerJwt.mockResolvedValue(null);
    await proxyAuthed('/api/v1/scans', { method: 'POST', body: '{}', guest: true });
    expect(sentAuthorization()).toBe('Bearer guest-jwt');
  });

  it('loses to a real session', async () => {
    await proxyAuthed('/api/v1/scans', { method: 'POST', body: '{}', guest: true });
    expect(sentAuthorization()).toBe('Bearer jwt-123');
  });
});
