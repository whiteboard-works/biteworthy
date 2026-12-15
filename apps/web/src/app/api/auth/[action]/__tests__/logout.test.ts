import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';

/**
 * The "who's eating" table and the toggled strictness carry no account.
 * They are dropped whenever the session changes hands, so the next person
 * on the same browser never starts on someone else's table — or on a menu
 * the last account had relaxed.
 */

vi.mock('../../../../../lib/server-auth', () => ({
  SESSION_COOKIE: 'bw_session',
  GUEST_COOKIE: 'bw_guest',
  getServerJwt: async () => null,
}));
vi.mock('../../../../../lib/edge-headers', () => ({ edgeHeaders: async () => ({}) }));

import { POST } from '../route';

const expired = (res: Response, name: string) =>
  res.headers.getSetCookie().some((c) => c.startsWith(`${name}=;`) && /Max-Age=0/i.test(c));

afterEach(() => vi.unstubAllGlobals());

describe('POST /api/auth/logout', () => {
  it('expires the session, table and strictness cookies', async () => {
    const res = await POST({} as NextRequest, { params: Promise.resolve({ action: 'logout' }) });

    expect(res.status).toBe(200);
    for (const name of ['bw_session', 'bw_diners', 'bw_strictness', 'bw_guest']) {
      expect(expired(res, name)).toBe(true);
    }
  });
});

describe('POST /api/auth/login', () => {
  // A session that expired never went through sign-out. Whoever signs in
  // next must not inherit the last account's table or relaxed strictness.
  it('expires the table and strictness cookies when it installs a new session', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ id: 'u-1' }), {
            status: 200,
            headers: { Authorization: 'Bearer jwt-new', 'Content-Type': 'application/json' },
          }),
      ),
    );
    const request = {
      json: async () => ({ email: 'a@example.com', password: 'password123' }),
    } as unknown as NextRequest;

    const res = await POST(request, { params: Promise.resolve({ action: 'login' }) });

    expect(res.status).toBe(200);
    expect(res.headers.getSetCookie().some((c) => c.startsWith('bw_session=jwt-new'))).toBe(true);
    expect(expired(res, 'bw_diners')).toBe(true);
    expect(expired(res, 'bw_strictness')).toBe(true);
    // A real session replaces the guest account's token.
    expect(expired(res, 'bw_guest')).toBe(true);
  });

  // A domain-scoped cookie is only removed by an expiry naming the same domain.
  it('expires the guest cookie on the cookie domain it was set on', async () => {
    vi.stubEnv('NEXT_PUBLIC_COOKIE_DOMAIN', '.bite-worthy.com');
    try {
      const res = await POST({} as NextRequest, { params: Promise.resolve({ action: 'logout' }) });
      const guest = res.headers.getSetCookie().find((c) => c.startsWith('bw_guest=;'));
      expect(guest).toMatch(/Domain=\.?bite-worthy\.com/i);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
