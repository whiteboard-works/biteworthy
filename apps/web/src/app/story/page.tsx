import type { Metadata } from 'next';
import type { ReactElement, ReactNode } from 'react';
import { CURRENT_VERSION } from '@biteworthy/version-history';
import { buildLegalMetadata } from '../../lib/legal-meta';

/**
 * The BiteWorthy story — the user-facing version of `docs/vision.md`.
 *
 * Pure SSR, Tailwind only, same `bite` / `bw-*` tokens as the landing.
 * Voice is warm and plain — this is the page you send someone to explain
 * *why* the app exists, not how it works. Taste-first since 2026-12-15:
 * it ranks by what you like and says plainly that it is not an allergy filter.
 *
 * Copy uses real typographic glyphs (’ “ ” — …) rather than HTML
 * entities; the curly characters aren't ASCII, so they don't trip
 * `react/no-unescaped-entities`.
 */

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://bite-worthy.com';

export const metadata: Metadata = buildLegalMetadata({
  pageTitle: 'Our story',
  description:
    'Why BiteWorthy exists: scan any menu and see it ranked by what you like, so a new restaurant takes five minutes, not homework.',
  path: '/story',
  siteUrl: SITE_URL,
});

export default function StoryPage(): ReactElement {
  return (
    <main className="bg-white">
      <Hero />
      <Problem />
      <HowItWorks />
      <Honest />
      <Crowd />
      <Durango />
      <ClosingCTA />
      <Footer />
    </main>
  );
}

function Hero(): ReactElement {
  return (
    <section className="mx-auto max-w-3xl px-bw-6 pt-bw-16 pb-bw-10">
      <p className="text-bite text-bw-sm font-bold uppercase tracking-[0.2em]">Our story</p>
      <h1
        data-testid="story-headline"
        className="mt-bw-3 text-bw-3xl font-bold leading-[1.1] text-zinc-900 md:text-bw-4xl"
      >
        A new menu shouldn’t be homework.
      </h1>
      <p className="mt-bw-6 text-bw-lg text-zinc-700">
        You sit down somewhere you have never been. Forty dishes, five minutes, and a server on the
        way. Most of us end up ordering the thing we always order.
      </p>
    </section>
  );
}

function Problem(): ReactElement {
  return (
    <Section eyebrow="The problem" title="You already know what you like.">
      <p>
        You love garlic and anything off a grill. You would rather skip olives and you have never
        once enjoyed cilantro. None of that is written on the menu in a way you can scan, so you
        read every line, twice, and guess.
      </p>
      <p>The menu knows what is in each dish. You know your own taste. Nobody joins the two.</p>
    </Section>
  );
}

function HowItWorks(): ReactElement {
  return (
    <Section eyebrow="What we built" title="Scan it, and the menu sorts itself.">
      <p>
        Tell BiteWorthy a few things you love and a few you would rather skip. Point your phone at a
        menu, or paste a link to one. A few minutes later every dish is ranked for you, the best
        bets on top, each one saying why it is there.
      </p>
      <p>
        Nothing is hidden. A dish with something you would rather skip drops down the list and says
        so (“Has olives”), because sometimes you want it anyway.
      </p>
    </Section>
  );
}

function Honest(): ReactElement {
  return (
    <Section eyebrow="What it is not" title="It ranks by taste. It is not an allergy filter.">
      <p>
        We read menus with AI, and menus leave things out. Kitchens change recipes. So BiteWorthy
        will help you find a dish you will enjoy, and it will not tell you a dish is free of
        anything. For an allergy or a medical diet, ask the restaurant.
      </p>
    </Section>
  );
}

function Crowd(): ReactElement {
  return (
    <Section eyebrow="How it grows" title="Every scan helps the next person.">
      <p>
        A menu you scan stays in BiteWorthy for the next diner who walks in. Spot a wrong ingredient
        and you can suggest a fix; restaurant owners can claim their page and correct it themselves.
      </p>
    </Section>
  );
}

function Durango(): ReactElement {
  return (
    <Section eyebrow="Where we are" title="Starting in Durango, Colorado.">
      <p>
        We are adding independent restaurants first, in the town we live in, and other towns as
        people scan them. Any menu anywhere can be scanned today.
      </p>
    </Section>
  );
}

function ClosingCTA(): ReactElement {
  return (
    <section className="mx-auto max-w-3xl px-bw-6 py-bw-16 text-center">
      <h2 className="text-bw-2xl font-bold text-zinc-900">Try it on your next meal out.</h2>
      <p className="mx-auto mt-bw-3 max-w-xl text-bw-base text-zinc-700">
        One screen of likes and dislikes. Free during the Durango beta — no ads, no email until you
        choose to save a profile.
      </p>
      <div className="mt-bw-8 flex flex-wrap justify-center gap-bw-3">
        <a
          href="/onboarding"
          data-testid="story-cta"
          className="rounded-bw-md bg-bite px-bw-6 py-bw-3 text-bw-base font-bold text-white shadow-sm hover:bg-bite-dark"
        >
          Pick what you like →
        </a>
        <a
          href="/"
          className="rounded-bw-md border border-zinc-200 bg-white px-bw-6 py-bw-3 text-bw-base font-semibold text-zinc-700 hover:border-zinc-300"
        >
          Back to home
        </a>
      </div>
    </section>
  );
}

function Footer(): ReactElement {
  return (
    <footer className="border-t border-zinc-200 bg-zinc-50 px-bw-6 py-bw-12">
      <div className="mx-auto flex max-w-3xl flex-col gap-bw-3 text-bw-sm text-zinc-500 md:flex-row md:items-center md:justify-between">
        <p>
          © {new Date().getFullYear()} BiteWorthy · Made in Durango, CO. ·{' '}
          <a href="/updates" data-testid="footer-version" className="hover:text-zinc-700">
            v{CURRENT_VERSION}
          </a>
        </p>
        <nav className="flex flex-wrap gap-bw-4">
          <a href="/" className="hover:text-zinc-700">
            Home
          </a>
          <a href="/privacy" className="hover:text-zinc-700">
            Privacy
          </a>
          <a href="/terms" className="hover:text-zinc-700">
            Terms
          </a>
        </nav>
      </div>
    </footer>
  );
}

// ── Shared section block ────────────────────────────────────────────

function Section({
  eyebrow,
  title,
  children,
}: {
  eyebrow: string;
  title: string;
  children: ReactNode;
}): ReactElement {
  return (
    <section className="mx-auto max-w-3xl px-bw-6 py-bw-12">
      <p className="text-bite text-bw-sm font-bold uppercase tracking-[0.2em]">{eyebrow}</p>
      <h2 className="mt-bw-3 text-bw-2xl font-bold text-zinc-900">{title}</h2>
      <div className="mt-bw-4 space-y-bw-4 text-bw-base text-zinc-700">{children}</div>
    </section>
  );
}
