/**
 * `GET /api/auth/onboarded` → `{ onboarded }` — whether the signed-in
 * user has finished the dietary-profile onboarding.
 *
 * The signal is any taste pick on the profile, or
 * `disclaimer_acknowledged_at` (stamped by the dietary wizard that
 * onboarding was before 2026-12-15), read from Rails `GET /api/v1/profile`. It lives in its own route — NOT folded
 * into `/api/auth/session` — so the header's signed-in/out state stays a
 * fast local cookie read that never blocks on Rails. Only this
 * nudge-only value depends on the API, and it fails safe to `true`
 * (never nag) whenever we can't tell: signed out, non-200, or a fetch
 * error.
 */
import { NextResponse } from 'next/server';
import { getServerJwt } from '../../../../lib/server-auth';
import { API_BASE } from '../../../../lib/api-base';
import { edgeHeaders } from '../../../../lib/edge-headers';

export async function GET() {
  return NextResponse.json(
    { onboarded: await hasOnboarded() },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

async function hasOnboarded(): Promise<boolean> {
  const jwt = await getServerJwt();
  if (!jwt) return true;
  try {
    const res = await fetch(`${API_BASE}/api/v1/profile`, {
      headers: {
        Authorization: `Bearer ${jwt}`,
        Accept: 'application/json',
        ...(await edgeHeaders()),
      },
      cache: 'no-store',
    });
    if (!res.ok) return true;
    const body = (await res.json()) as {
      disclaimer_acknowledged_at?: string | null;
      liked_ingredient_ids?: string[];
      liked_tag_ids?: string[];
      disliked_ingredient_ids?: string[];
      disliked_tag_ids?: string[];
    };
    // Since the taste-first onboarding (2026-12-15) there is no disclaimer
    // step, so having picked anything counts too. The stamp still counts
    // for accounts set up before then.
    return (
      Boolean(body.disclaimer_acknowledged_at) ||
      [
        body.liked_ingredient_ids,
        body.liked_tag_ids,
        body.disliked_ingredient_ids,
        body.disliked_tag_ids,
      ].some((ids) => (ids?.length ?? 0) > 0)
    );
  } catch {
    return true;
  }
}
