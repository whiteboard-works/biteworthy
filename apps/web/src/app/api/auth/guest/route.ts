/**
 * `POST /api/auth/guest` makes a guest account so a visitor can scan a
 * menu before signing up, and keeps its token in the HttpOnly `bw_guest`
 * cookie (never `bw_session`: the rest of the site must go on treating
 * the visitor as signed out, because the API refuses a guest everywhere
 * but the scan flow).
 *
 * The visitor's address is forwarded (`edgeHeaders`), which is what the
 * API's per-IP limit on guest accounts keys on.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { API_BASE } from '../../../../lib/api-base';
import { buildAuthCookieOptions } from '../../../../lib/cookie-options';
import { edgeHeaders } from '../../../../lib/edge-headers';
import { GUEST_COOKIE } from '../../../../lib/server-auth';

// A guest is for trying it out today; tomorrow asks again.
const GUEST_MAX_AGE = 60 * 60 * 24;

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => ({}))) as {
    age_confirmation?: boolean;
    terms_acceptance?: boolean;
  };
  const upstream = await fetch(`${API_BASE}/api/v1/auth/guest`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(await edgeHeaders()),
    },
    body: JSON.stringify({
      age_confirmation: body.age_confirmation === true,
      terms_acceptance: body.terms_acceptance === true,
    }),
  }).catch(() => null);
  if (!upstream) {
    return NextResponse.json(
      { error: 'Scanning without an account is not available right now.' },
      { status: 502 },
    );
  }

  if (!upstream.ok) {
    const detail = (await upstream.json().catch(() => ({}))) as { error?: string; code?: string };
    return NextResponse.json(
      {
        error: detail.error ?? 'Scanning without an account is not available right now.',
        // The API's throttle answers 429 with no code of its own.
        code: detail.code ?? (upstream.status === 429 ? 'guest_limit_reached' : undefined),
      },
      { status: upstream.status },
    );
  }

  const token = /^Bearer\s+(.+)$/i.exec(upstream.headers.get('Authorization') ?? '')?.[1];
  if (!token) {
    return NextResponse.json({ error: 'Guest response missing its token' }, { status: 502 });
  }
  const response = NextResponse.json({ guest: true }, { status: 201 });
  response.cookies.set(buildAuthCookieOptions(GUEST_COOKIE, token, GUEST_MAX_AGE));
  return response;
}
