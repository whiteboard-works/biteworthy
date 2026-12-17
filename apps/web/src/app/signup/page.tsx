'use client';

import { Suspense, useState, useEffect, type FormEvent } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import type { Route } from 'next';
import { signup, AuthError, authFailureReason } from '../../lib/auth';
import { safeNext } from '../../lib/safe-next';
import { useTracker } from '../_PostHogProvider';
import { markMetaRegistration } from '../_MetaPixelProvider';

/**
 * Phase 4.1 — web signup page. Posts to `/api/auth/signup` (Next
 * proxy → Rails) and gets the user signed in via the same HttpOnly
 * cookie path as login.
 *
 * Instrumented with the auth funnel events (auth_started → auth_completed
 * / auth_failed) — the client-side gates (weak password, age, terms) each
 * report their own coarse reason so we can see which one blocks people.
 * That measurement needs the gates to be REACHABLE, so the submit button
 * only disables while submitting (not on the age/terms boxes) — an
 * unchecked box surfaces its error + event on submit instead of a dead,
 * un-clickable button. Never sends the email or password.
 */
export default function SignupPage() {
  // The page structure renders immediately; only the redirect logic
  // (which needs useSearchParams) is wrapped in Suspense to avoid
  // blocking the form for ~3s while search params resolve.
  return (
    <main className="mx-auto max-w-sm px-bw-6 py-bw-12">
      <h1 className="text-bw-2xl font-bold">Create account</h1>
      <p className="mt-bw-2 text-bw-sm text-zinc-500">
        Free. Keeps what you like and don&rsquo;t, so every menu is ranked for you.
      </p>
      <Suspense
        fallback={
          <div className="mt-bw-6">
            <p className="text-bw-sm text-zinc-500">Loading...</p>
          </div>
        }
      >
        <SignupForm />
      </Suspense>
    </main>
  );
}

function SignupForm() {
  const router = useRouter();
  const params = useSearchParams();
  const tracker = useTracker();
  // Same reasoning as /login: sanitised at the source so the value the
  // cross-link to /login carries is already safe.
  const next = safeNext(params.get('next'), '/onboarding');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Redirect signed-in users to /restaurants. Check once on mount, but don't
  // block the form — render immediately and only redirect if the check comes
  // back signed in. A signed-in user on /signup is either a mistake (they
  // meant /login) or they're already done — either way, the signup form is
  // wrong, but showing "Loading..." to every signed-out visitor is a
  // regression (PR 764 and 767 existed to make this render immediately).
  useEffect(() => {
    fetch('/api/auth/session', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : { signedIn: false }))
      .then((d: { signedIn?: boolean }) => {
        if (d.signedIn) {
          router.replace('/restaurants');
        }
      })
      .catch(() => {
        // On fetch failure, stay on the form — better to let them sign up
        // than block on a flaky check.
      });
  }, [router]);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    tracker.track('auth_started', { method: 'signup' });
    if (!email || !password) {
      setError('Email and password required.');
      tracker.track('auth_failed', { method: 'signup', reason: 'missing_fields' });
      return;
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      tracker.track('auth_failed', { method: 'signup', reason: 'weak_password' });
      return;
    }
    if (!ageConfirmed) {
      setError('You must confirm you are at least 13 years old.');
      tracker.track('auth_failed', { method: 'signup', reason: 'age_unconfirmed' });
      return;
    }
    if (!termsAccepted) {
      setError('You must agree to the Terms of Service and Privacy Policy.');
      tracker.track('auth_failed', { method: 'signup', reason: 'terms_unaccepted' });
      return;
    }
    try {
      setSubmitting(true);
      await signup(email, password, ageConfirmed, termsAccepted);
      tracker.track('auth_completed', { method: 'signup' });
      markMetaRegistration();
      // `next` is a runtime query value — typedRoutes can't prove it.
      router.replace(next as Route);
    } catch (err) {
      const status = err instanceof AuthError ? err.status : 0;
      setError(status === 422 ? 'That email is already in use.' : (err as Error).message);
      tracker.track('auth_failed', {
        method: 'signup',
        reason: authFailureReason(status, { 422: 'rejected' }),
        // Only attach a real HTTP status; 0 means it never reached the API.
        ...(status > 0 ? { status } : {}),
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={onSubmit} className="mt-bw-6 flex flex-col gap-bw-3">
      <label className="flex flex-col gap-1">
        <span className="text-bw-sm font-semibold text-zinc-700">Email</span>
        <input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="email"
          required
          aria-label="email"
          className="rounded-bw-md border border-zinc-300 px-bw-3 py-bw-2 text-bw-base"
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-bw-sm font-semibold text-zinc-700">Password</span>
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="new-password"
          required
          minLength={8}
          aria-label="password"
          className="rounded-bw-md border border-zinc-300 px-bw-3 py-bw-2 text-bw-base"
        />
        <span className="text-bw-xs text-zinc-500">8+ characters.</span>
      </label>

      <label className="flex items-start gap-bw-2 text-bw-sm text-zinc-700">
        <input
          type="checkbox"
          checked={ageConfirmed}
          onChange={(e) => setAgeConfirmed(e.target.checked)}
          data-testid="age-confirm"
          className="mt-bw-1 h-4 w-4 shrink-0"
        />
        <span>I am at least 13 years old.</span>
      </label>

      <label className="flex items-start gap-bw-2 text-bw-sm text-zinc-700">
        <input
          type="checkbox"
          checked={termsAccepted}
          onChange={(e) => setTermsAccepted(e.target.checked)}
          data-testid="terms-accept"
          className="mt-bw-1 h-4 w-4 shrink-0"
        />
        <span>
          I agree to the{' '}
          <Link href="/terms" className="font-semibold text-bite hover:text-bite-dark">
            Terms of Service
          </Link>{' '}
          and{' '}
          <Link href="/privacy" className="font-semibold text-bite hover:text-bite-dark">
            Privacy Policy
          </Link>
          .
        </span>
      </label>

      {error && (
        <p className="rounded-bw-md bg-bite-light px-bw-3 py-bw-2 text-bw-sm text-bite-dark">
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={submitting}
        data-testid="signup-submit"
        className={[
          'mt-bw-2 rounded-bw-md bg-bite px-bw-4 py-bw-3 font-bold text-white',
          submitting ? 'opacity-60' : 'hover:bg-bite-dark',
        ].join(' ')}
      >
        {submitting ? 'Creating…' : 'Create account'}
      </button>

      <p className="mt-bw-6 text-bw-sm text-zinc-500">
        Already have an account?{' '}
        <Link
          href={
            `/login${next !== '/onboarding' ? `?next=${encodeURIComponent(next)}` : ''}` as Route
          }
          className="font-semibold text-bite hover:text-bite-dark"
        >
          Sign in
        </Link>
      </p>
    </form>
  );
}
