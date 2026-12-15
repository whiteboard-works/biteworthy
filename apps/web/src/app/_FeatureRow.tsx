import type { Route } from 'next';
import type { ReactElement } from 'react';
import Link from 'next/link';

/**
 * The landing page's four promises: remembers, recommends, ingests
 * fast, works with an AI assistant. The 📸 scan tile links into
 * /chat — before this the headline feature was unreachable for an
 * anonymous visitor (finding 4, `docs/plans/ux-exploration-2026-08-15.md`):
 * both store CTAs say "coming soon" and the Chat nav link was hidden
 * until signed in. /chat itself bounces signed-out visitors through
 * /login?next=%2Fchat, so the tile can link unconditionally.
 */
export function FeatureRow(): ReactElement {
  const features: { title: string; body: string; emoji: string; href?: Route }[] = [
    {
      emoji: '⭐',
      title: 'It remembers what you ordered',
      body: 'Rate a dish after you eat it. Your ratings become your own menu, kept across every restaurant.',
    },
    {
      emoji: '🎯',
      title: 'It picks for you somewhere new',
      body: 'Open any menu and the dishes most likely to suit you come first, each saying why. One with something you would rather skip says so: "Has olives".',
    },
    {
      emoji: '📸',
      title: 'Any menu, in under a minute',
      body: 'Camera, photo library, or a link to a PDF or online menu. Multi-page menus are fine.',
      href: '/chat',
    },
    {
      emoji: '🤖',
      title: 'Works with your AI assistant',
      body: 'Connect BiteWorthy to an assistant like Claude from your settings and ask it what to order.',
    },
  ];
  return (
    <section className="bg-bite-light/30 px-bw-6 py-bw-16">
      <div className="mx-auto grid max-w-5xl gap-bw-8 md:grid-cols-2">
        {features.map((f) => {
          const inner = (
            <>
              <p aria-hidden className="text-bw-2xl">
                {f.emoji}
              </p>
              <h2 className="mt-bw-3 text-bw-xl font-bold text-zinc-900">{f.title}</h2>
              <p className="mt-bw-2 text-bw-base text-zinc-700">{f.body}</p>
            </>
          );
          return f.href ? (
            <Link
              key={f.title}
              href={f.href}
              data-testid="feature-scan-link"
              className="rounded-bw-lg bg-white p-bw-6 shadow-sm transition-shadow hover:shadow-md"
            >
              {inner}
              {/* Reads correctly in both auth states — signed-out
                  visitors get the login bounce, signed-in ones land
                  straight in chat. */}
              <p className="mt-bw-3 text-bw-xs text-zinc-500">
                Free during the beta — start a scan →
              </p>
            </Link>
          ) : (
            <article key={f.title} className="rounded-bw-lg bg-white p-bw-6 shadow-sm">
              {inner}
            </article>
          );
        })}
      </div>
    </section>
  );
}
