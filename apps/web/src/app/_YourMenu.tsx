'use client';

import { useEffect, useState, type ReactElement } from 'react';
import type { Route } from 'next';
import Link from 'next/link';
import { fetchMyReviews, type MyReview } from '../lib/profile';

/**
 * The signed-in home page: the personal menu. A rating is how someone
 * says "I ordered this", so the list is their own ratings, newest first.
 * The same ratings feed the ranking of every menu they open next.
 *
 * Renders nothing for a signed-out visitor or while loading: the landing
 * page is static, and most visitors are signed out.
 */
const SHOWN = 6;

export function YourMenu(): ReactElement | null {
  const [reviews, setReviews] = useState<MyReview[] | null>(null);
  const [total, setTotal] = useState(0);

  useEffect(() => {
    let active = true;
    // The session check first: most visitors are signed out, and asking
    // for their reviews would be a 401 on every landing-page view.
    fetch('/api/auth/session', { credentials: 'same-origin' })
      .then((res) => (res.ok ? res.json() : { signedIn: false }))
      .then((d: { signedIn?: boolean }) => (d.signedIn ? fetchMyReviews({ limit: SHOWN }) : null))
      .then((r) => {
        if (!active || !r) return;
        setReviews(r.reviews);
        setTotal(r.total);
      })
      .catch(() => {
        // Signed out, or the API is down: the landing page stands alone.
      });
    // The header says so when someone signs out without leaving the page.
    const clear = () => {
      active = false;
      setReviews(null);
    };
    window.addEventListener('bw:signed-out', clear);
    return () => {
      active = false;
      window.removeEventListener('bw:signed-out', clear);
    };
  }, []);

  if (!reviews) return null;

  return (
    <section data-testid="your-menu" className="mx-auto max-w-5xl px-bw-6 pb-bw-8">
      <div className="flex flex-wrap items-end justify-between gap-bw-3">
        <h2 className="text-bw-2xl font-bold text-zinc-900">Your menu</h2>
        {total > reviews.length && (
          <Link
            href="/profile/settings"
            className="text-bw-sm font-bold text-bite hover:text-bite-dark"
          >
            All {total} →
          </Link>
        )}
      </div>
      {reviews.length === 0 ? (
        <p
          data-testid="your-menu-empty"
          className="mt-bw-4 rounded-bw-lg border border-zinc-200 bg-zinc-50 p-bw-6 text-bw-base text-zinc-600"
        >
          Nothing here yet. Rate a dish after you eat it and it lands here, and every new menu gets
          better at picking for you.
        </p>
      ) : (
        <ul className="mt-bw-4 grid gap-bw-3 sm:grid-cols-2">
          {reviews.map((r) => {
            const stars = Math.max(0, Math.min(5, Math.round(r.rating)));
            const body = (
              <>
                <p className="font-bold text-zinc-900">{r.item.name}</p>
                <p className="text-bw-sm text-zinc-600">{r.item.restaurant.name}</p>
                <p
                  className="mt-bw-1 text-bw-sm text-bite"
                  aria-label={`You rated it ${stars} of 5`}
                >
                  {'★'.repeat(stars)}
                  <span className="text-zinc-300">{'★'.repeat(5 - stars)}</span>
                </p>
              </>
            );
            return (
              <li key={r.id} className="rounded-bw-lg border border-zinc-200 bg-white p-bw-4">
                {r.item.status === 'published' ? (
                  <Link
                    href={
                      `${r.item.restaurant.web_path}/items/${encodeURIComponent(r.item.id)}` as Route
                    }
                    className="block hover:opacity-80"
                  >
                    {body}
                  </Link>
                ) : (
                  body
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
