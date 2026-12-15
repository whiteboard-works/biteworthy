'use client';

import { useEffect, useState } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { rememberedGuestTaste } from '../../lib/taste';

/**
 * A brief confirmation when landing here from the taste screen. A guest's
 * picks are in their browser, so they are also offered an account to keep
 * them. Dismissible, auto-hides after 8s, and removed from the URL on
 * dismiss so a refresh doesn't re-show it.
 */
export function OnboardingSuccess() {
  const params = useSearchParams();
  const router = useRouter();
  const [visible, setVisible] = useState(false);
  const [guest, setGuest] = useState(false);

  useEffect(() => {
    if (params.get('from_onboarding') !== '1') return;
    setGuest(rememberedGuestTaste() !== null);
    setVisible(true);
    const timer = setTimeout(() => setVisible(false), 8000);
    return () => clearTimeout(timer);
  }, [params]);

  const dismiss = () => {
    setVisible(false);
    // Clean URL so a refresh doesn't re-show the banner
    router.replace('/restaurants');
  };

  if (!visible) return null;

  return (
    <div
      className="mb-bw-6 flex items-start justify-between gap-bw-3 rounded-bw-md border border-ok/40 bg-ok/10 px-bw-4 py-bw-3"
      data-testid="onboarding-success"
    >
      <p className="text-bw-sm font-semibold text-ok-dark">
        ✓ Got it. Pick a restaurant and its menu is ranked for you, or{' '}
        <Link href="/restaurants/new" data-testid="scan-first-menu" className="underline">
          scan the menu in front of you
        </Link>
        . No account needed.
        {guest && (
          <>
            {' '}
            Your picks are saved on this device;{' '}
            <Link href="/signup" data-testid="keep-picks" className="underline">
              make an account
            </Link>{' '}
            to keep them.
          </>
        )}
      </p>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss"
        className="shrink-0 text-bw-lg font-bold text-ok-dark hover:text-ok"
      >
        ×
      </button>
    </div>
  );
}
