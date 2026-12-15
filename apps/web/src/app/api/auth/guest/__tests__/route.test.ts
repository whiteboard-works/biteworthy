import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('../../../../../lib/edge-headers', () => ({
  edgeHeaders: async () => ({ 'X-BW-Client-IP': '203.0.113.7', 'X-BW-Proxy-Secret': 's' }),
}));

import { POST } from '../route';

function request(body: unknown) {
  return new NextRequest('http://localhost/api/auth/guest', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

function stubUpstream(status: number, body: unknown, authorization: string | null = null) {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({
      ok: status < 300,
      status,
      json: async () => body,
      headers: { get: (name: string) => (name === 'Authorization' ? authorization : null) },
    }),
  );
}

afterEach(() => vi.unstubAllGlobals());

describe('POST /api/auth/guest', () => {
  // `bw_guest`, never `bw_session`: the site must keep treating the
  // visitor as signed out, and script must not be able to read the token.
  it('keeps the guest token in its own HttpOnly cookie and forwards the visitor address', async () => {
    stubUpstream(201, { guest: true }, 'Bearer guest-jwt');

    const res = await POST(request({ age_confirmation: true, terms_acceptance: true }));

    expect(res.status).toBe(201);
    const cookie = res.cookies.get('bw_guest');
    expect(cookie).toMatchObject({ value: 'guest-jwt', httpOnly: true, maxAge: 86_400 });
    expect(res.cookies.get('bw_session')).toBeUndefined();
    const init = vi.mocked(fetch).mock.calls[0]![1] as { headers: Record<string, string> };
    expect(init.headers['X-BW-Client-IP']).toBe('203.0.113.7');
  });

  it('sends only literal true as an affirmation', async () => {
    stubUpstream(422, { error: 'Confirm…', code: 'consent_required' });

    const res = await POST(request({ age_confirmation: 'yes' }));

    const init = vi.mocked(fetch).mock.calls[0]![1] as { body: string };
    expect(JSON.parse(init.body)).toEqual({ age_confirmation: false, terms_acceptance: false });
    expect(res.status).toBe(422);
    expect(res.cookies.get('bw_guest')).toBeUndefined();
  });

  it('relays the cap as 429 with a code, and sets no cookie', async () => {
    stubUpstream(429, {});

    const res = await POST(request({ age_confirmation: true, terms_acceptance: true }));

    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ code: 'guest_limit_reached' });
    expect(res.cookies.get('bw_guest')).toBeUndefined();
  });

  it('answers 502 as JSON when the API cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNREFUSED')));

    const res = await POST(request({ age_confirmation: true, terms_acceptance: true }));

    expect(res.status).toBe(502);
    expect(res.cookies.get('bw_guest')).toBeUndefined();
  });
});
