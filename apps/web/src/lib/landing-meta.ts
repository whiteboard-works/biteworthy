/**
 * Phase 5.5 — marketing landing metadata composition.
 *
 * Pure-TS helper so the title / description / Open Graph / Twitter
 * card strings can be unit-tested without touching Next. The
 * landing's `metadata` export wraps this.
 */

import type { Metadata } from 'next';

export interface LandingMetaInput {
  /**
   * Public canonical origin. In prod: `https://bite-worthy.com`. In
   * preview / dev: whatever Vercel emits (`NEXT_PUBLIC_SITE_URL`).
   */
  siteUrl: string;
}

const TITLE = "BiteWorthy — Scan any menu, find the dish you'll love";
const DESCRIPTION =
  "Scan any restaurant menu, say a few things you like and a few you don't, and see the menu ranked for you. No account needed. Independent restaurants, not just chains.";

/** Built once per page render. Pure: same input → same output. */
export function buildLandingMetadata({ siteUrl }: LandingMetaInput): Metadata {
  const base = siteUrl.replace(/\/+$/, '');
  const ogImage = `${base}/og.png`;

  return {
    title: TITLE,
    description: DESCRIPTION,
    metadataBase: new URL(base),
    alternates: { canonical: '/' },
    openGraph: {
      title: TITLE,
      description: DESCRIPTION,
      url: base,
      siteName: 'BiteWorthy',
      type: 'website',
      images: [
        {
          url: ogImage,
          width: 1200,
          height: 630,
          alt: TITLE,
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      title: TITLE,
      description: DESCRIPTION,
      images: [ogImage],
    },
  };
}
