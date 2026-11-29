import { describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';

/**
 * Signing out clears the "who's eating" cookies along with the session.
 * They name one account's diners; left behind, the next person to sign in
 * on the same browser would start on a table that is not theirs.
 */

vi.mock('../../../../../lib/server-auth', () => ({
  SESSION_COOKIE: 'bw_session',
  getServerJwt: async () => null,
}));
vi.mock('../../../../../lib/edge-headers', () => ({ edgeHeaders: async () => ({}) }));

import { POST } from '../route';

describe('POST /api/auth/logout', () => {
  it('expires the table and strictness cookies', async () => {
    const res = await POST({} as NextRequest, { params: Promise.resolve({ action: 'logout' }) });

    expect(res.status).toBe(200);
    const cleared = res.headers.getSetCookie();
    for (const name of ['bw_session', 'bw_diners', 'bw_strictness']) {
      expect(cleared.some((c) => c.startsWith(`${name}=;`) && /Max-Age=0/i.test(c))).toBe(true);
    }
  });
});
