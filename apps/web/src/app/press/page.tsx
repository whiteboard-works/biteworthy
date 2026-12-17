import type { Metadata } from 'next';
import type { ReactElement } from 'react';
import { buildLegalMetadata } from '../../lib/legal-meta';

/**
 * Phase 5.10 — press kit page.
 *
 * One-page resource for journalists + bloggers covering the launch.
 * Pure SSR. Logo files (PNG + SVG) live at `/logo-*.png|svg` in
 * `apps/web/public/` once Phase 5.9-wiring renders them; the page
 * references them by URL today + degrades gracefully (broken-image
 * placeholders) until they exist.
 */

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://bite-worthy.com';

export const metadata: Metadata = buildLegalMetadata({
  pageTitle: 'Press kit',
  description:
    'Logo, screenshots, founder bio, blurbs, and contact for press covering the BiteWorthy Durango launch.',
  path: '/press',
  siteUrl: SITE_URL,
});

export default function PressPage(): ReactElement {
  return (
    <main className="mx-auto max-w-3xl px-bw-6 pt-bw-12 pb-bw-16">
      <p className="text-bite text-bw-sm font-bold uppercase tracking-[0.2em]">Press</p>
      <h1 className="mt-bw-3 text-bw-3xl font-bold text-zinc-900 md:text-bw-4xl">Press kit</h1>
      <p className="mt-bw-2 text-bw-sm text-zinc-500">
        For journalists, bloggers, and outlets covering the BiteWorthy Durango launch.
      </p>

      <Section title="One-line">
        <p className="text-bw-lg text-zinc-800">
          BiteWorthy ranks any restaurant menu by what you like &mdash; scan it, and the dishes most
          likely to suit you come first.
        </p>
      </Section>

      <Section title="50 words">
        <p className="text-bw-base text-zinc-800">
          BiteWorthy is a free app that ranks restaurant menus by taste. Say a few things you love
          and a few you would rather skip, then scan a menu with the camera or paste a link. Your
          best bets come first, each saying <em>why</em>. Built for independent restaurants,
          launched in Durango, Colorado.
        </p>
      </Section>

      <Section title="200 words">
        <p className="text-bw-base text-zinc-800">
          BiteWorthy turns &ldquo;what should I order here?&rdquo; into a glanceable answer. The app
          reads any restaurant menu &mdash; from a phone-camera scan, a PDF, or an online link
          &mdash; and ranks it by the likes and dislikes you set on one screen, with no account
          needed. The dishes most likely to suit you come first, each with its reason
          (&ldquo;because you like basil&rdquo;). A dish with something you would rather skip drops
          down the list and says so (&ldquo;Has olives&rdquo;); nothing is hidden.
        </p>
        <p className="mt-bw-3 text-bw-base text-zinc-800">
          BiteWorthy ranks by taste and is not an allergy filter: menus are read by AI, so anyone
          with an allergy should ask the restaurant. The launch beta is adding independent Durango
          restaurants &mdash; not chains, not delivery aggregators. Owners can claim their listings
          to fix mistakes, and everyone can suggest fixes through a community moderation queue.
          Free, no ads, and analytics you can switch off. Built in Durango, Colorado.
        </p>
      </Section>

      <Section title="Logo + screenshots">
        <p className="text-bw-sm text-zinc-700">
          High-res logo files + marketing screenshots (per device class) ship via Phase 5.9-wiring.
          Until then, contact <a href="mailto:press@bite-worthy.com">press@bite-worthy.com</a> for
          assets.
        </p>
        <ul className="mt-bw-3 list-disc pl-bw-6 text-bw-sm text-zinc-700">
          <li>
            <a href="/logo.svg" data-testid="press-logo-svg">
              Logo &mdash; SVG
            </a>{' '}
            (coming with Phase 5.9-wiring)
          </li>
          <li>
            <a href="/logo.png" data-testid="press-logo-png">
              Logo &mdash; PNG (1024&times;1024)
            </a>{' '}
            (coming with Phase 5.9-wiring)
          </li>
          <li>
            App Store + Play Store listing copy lives in <code>apps/mobile/store-listing/</code>{' '}
            (public, see GitHub).
          </li>
        </ul>
      </Section>

      <Section title="Founder">
        <p className="text-bw-base text-zinc-800">
          Skylar Bolton &mdash; software engineer based in Salt Lake City, Utah.{' '}
          <a href="https://github.com/whiteboard-works" className="underline">
            Whiteboard Works
          </a>
          .
        </p>
      </Section>

      <Section title="Contact">
        <p className="text-bw-base text-zinc-800">
          Press inquiries: <a href="mailto:press@bite-worthy.com">press@bite-worthy.com</a>.{' '}
          General: <a href="mailto:hello@bite-worthy.com">hello@bite-worthy.com</a>.
        </p>
      </Section>
    </main>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: ReactElement | ReactElement[];
}): ReactElement {
  return (
    <section className="mt-bw-8">
      <h2 className="text-bw-xl font-bold text-zinc-900">{title}</h2>
      <div className="mt-bw-3">{children}</div>
    </section>
  );
}
