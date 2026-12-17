'use client';

import { useState, type ReactElement } from 'react';
import type { Route } from 'next';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

/**
 * Shown in place of the add-a-restaurant and scan screens to a visitor
 * with no account: one tap makes a guest account (`/api/auth/guest`) and
 * the screen they came for loads. The sentence above the button is the
 * same pair of affirmations signup asks for, and tapping it is the
 * agreement, so it must stay next to the button.
 */
export function GuestGate({ next }: { next: string }): ReactElement {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const login = `/login?next=${encodeURIComponent(next)}` as Route;

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/guest', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ age_confirmation: true, terms_acceptance: true }),
      });
      if (res.ok) {
        // The page is server-rendered on the cookie that was just set.
        router.refresh();
        return;
      }
      const detail = (await res.json().catch(() => ({}))) as { error?: string };
      setError(
        res.status === 429
          ? 'Scanning without an account is full for today. A free account lets you scan now.'
          : (detail.error ?? 'That did not work. Try again, or make a free account.'),
      );
    } catch {
      setError('That did not work. Check your connection and try again.');
    }
    setBusy(false);
  };

  return (
    <main className="mx-auto max-w-xl px-bw-6 py-bw-12" data-testid="guest-gate">
      <p className="text-bite text-bw-sm font-bold uppercase tracking-[0.2em]">Scan a menu</p>
      <h1 className="mt-bw-2 text-bw-3xl font-bold text-zinc-900">No account needed to try it.</h1>
      <p className="mt-bw-3 text-bw-base text-zinc-700">
        Add the place you are at and scan its menu. You get three scans a day without an account.
      </p>
      <p className="mt-bw-6 text-bw-sm text-zinc-600">
        By continuing you confirm you are 13 or older and agree to the{' '}
        <Link href="/terms" className="font-semibold underline">
          Terms
        </Link>{' '}
        and{' '}
        <Link href="/privacy" className="font-semibold underline">
          Privacy Policy
        </Link>
        .
      </p>
      {error && (
        <p
          role="alert"
          className="mt-bw-3 rounded-bw-md bg-bite-light px-bw-3 py-bw-2 text-bw-sm text-bite-dark"
        >
          {error}
        </p>
      )}
      <button
        type="button"
        onClick={() => void start()}
        disabled={busy}
        data-testid="guest-continue"
        className={[
          'mt-bw-4 w-full rounded-bw-md bg-bite px-bw-4 py-bw-3 font-bold text-white',
          busy ? 'opacity-60' : 'hover:bg-bite-dark',
        ].join(' ')}
      >
        {busy ? 'One moment…' : 'Continue without an account →'}
      </button>
      <p className="mt-bw-4 text-center text-bw-sm text-zinc-600">
        <Link href={login} data-testid="guest-login" className="font-bold text-bite">
          Sign in or make a free account
        </Link>{' '}
        to rate dishes and keep your menu.
      </p>
    </main>
  );
}
