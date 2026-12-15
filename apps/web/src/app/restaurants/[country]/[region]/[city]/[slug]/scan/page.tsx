import type { Metadata } from 'next';
import type { ReactElement } from 'react';
import { permanentRedirect, redirect } from 'next/navigation';
import type { Route } from 'next';
import { fetchRestaurant } from '../../../../../../../lib/restaurants';
import { getGuestJwt, getServerJwt } from '../../../../../../../lib/server-auth';
import { edgeHeaders } from '../../../../../../../lib/edge-headers';
import { locationRedirectKind, restaurantBasePath } from '../../../../../../../lib/restaurant-path';
import { GuestGate } from '../../../../../../_GuestGate';
import { ScanClient } from './_ScanClient';

export const metadata: Metadata = {
  title: 'Add a menu — BiteWorthy',
  robots: { index: false, follow: false },
};

type Params = { country: string; region: string; city: string; slug: string };

export default async function ScanPage({
  params,
  searchParams,
}: {
  params: Promise<Params>;
  searchParams: Promise<{ scan?: string | string[] }>;
}): Promise<ReactElement> {
  const { country, region, city, slug } = await params;
  // Built from the route params, not from a fetched restaurant — a draft
  // restaurant (below) has no public fetch to fall back on, and this page
  // has to work from the URL alone either way.
  const basePath = restaurantBasePath({ country, region, city, slug });
  const { scan } = await searchParams;
  const resumeScanId = (Array.isArray(scan) ? scan[0] : scan) ?? null;
  const jwt = await getServerJwt();
  const here = `${basePath}/scan${resumeScanId ? `?scan=${encodeURIComponent(resumeScanId)}` : ''}`;

  // A draft restaurant (just created, nothing published yet) is not on the
  // public endpoint, but its creator can still scan it — the scan door
  // decides who may, so a missing header only costs the display name.
  const restaurant = await fetchRestaurant(slug, {
    ...(jwt ? { jwt } : {}),
    edgeHeaders: await edgeHeaders(),
  }).catch(() => null);
  if (!jwt && !(await getGuestJwt())) {
    // A guest account may scan only a place it added, which starts as a
    // draft nobody else can read. So with no guest account yet, a place
    // this anonymous read can see is someone else's and takes sign-in.
    // An existing guest gets the screen either way (its own place may be
    // published by now) and the API's scan door refuses anyone else's.
    // A guest's token is never sent to the read above: the API refuses it.
    if (restaurant) redirect(`/login?next=${encodeURIComponent(here)}`);
    return <GuestGate next={here} />;
  }
  // A published restaurant knows its real location; a stale one in the URL
  // would otherwise leak into every self-link the scan screen builds.
  if (restaurant) {
    const locationKind = locationRedirectKind(restaurant.web_path, { country, region, city, slug });
    if (locationKind) {
      const qs = resumeScanId ? `?scan=${encodeURIComponent(resumeScanId)}` : '';
      const target = `${restaurant.web_path}/scan${qs}` as Route;
      if (locationKind === 'temporary') redirect(target);
      permanentRedirect(target);
    }
  }
  return (
    <ScanClient
      slug={slug}
      basePath={basePath}
      restaurantName={restaurant?.name ?? nameFromSlug(slug)}
      resumeScanId={resumeScanId}
    />
  );
}

/** "red-iguana" reads as "Red Iguana" when the restaurant itself could not be read. */
function nameFromSlug(slug: string): string {
  return slug
    .split('-')
    .filter(Boolean)
    .map((word) => word[0]!.toUpperCase() + word.slice(1))
    .join(' ');
}
