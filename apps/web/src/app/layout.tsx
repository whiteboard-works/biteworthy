import type { Metadata, Viewport } from 'next';
import type { ReactElement, ReactNode } from 'react';
import { colors } from '@biteworthy/ui-tokens';
import { PostHogProvider } from './_PostHogProvider';
import { MetaPixelProvider } from './_MetaPixelProvider';
import { SiteDisclaimer } from './_SiteDisclaimer';
import { SiteHeader } from './_SiteHeader';
import './globals.css';

export const metadata: Metadata = {
  title: "BiteWorthy — Scan any menu, find the dish you'll love",
  description:
    "Scan any restaurant menu, say a few things you like and a few you don't, and see the menu ranked for you. No account needed.",
  applicationName: 'BiteWorthy',
  // Standalone add-to-home-screen on iOS; the manifest covers Android/Chrome.
  appleWebApp: { capable: true, title: 'BiteWorthy', statusBarStyle: 'default' },
  other: {
    'facebook-domain-verification': 'krpds19h77ym3m25eylsrjkk291vxk',
  },
};

export const viewport: Viewport = {
  themeColor: colors.bite,
};

// Explicit return type prevents tsc from referencing the pnpm-symlinked
// @types/react path, which triggers TS2742 in a workspace with both
// React 18 (mobile) and React 19 (web) hoisted.
export default function RootLayout({ children }: { children: ReactNode }): ReactElement {
  return (
    <html lang="en">
      <body className="bg-white text-zinc-900 antialiased">
        <PostHogProvider>
          <MetaPixelProvider />
          <SiteHeader />
          {children}
        </PostHogProvider>
        <SiteDisclaimer />
      </body>
    </html>
  );
}
