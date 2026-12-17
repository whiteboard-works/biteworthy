import type { Metadata } from 'next';
import type { ReactElement } from 'react';
import { Suspense } from 'react';
import Link from 'next/link';
import { JsonLd, restaurantItemListJsonLd } from '../../lib/json-ld';
import { fetchRestaurants, type RestaurantSummary } from '../../lib/restaurants';
import { RestaurantSearch } from './_RestaurantSearch';
import { OnboardingSuccess } from './_OnboardingSuccess';

// ISR: the browse list refreshes every 5 minutes as menus are published.
export const revalidate = 300;

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://bite-worthy.com';

export const metadata: Metadata = {
  title: 'Restaurants — BiteWorthy',
  description: 'Browse restaurants and see each menu ranked by what you like.',
};

export default async function RestaurantsPage(): Promise<ReactElement> {
  let restaurants: RestaurantSummary[] = [];
  try {
    restaurants = await fetchRestaurants({ revalidate: 300 });
  } catch {
    // API hiccup — render the empty state rather than 500 the page.
  }

  return (
    <main className="mx-auto max-w-5xl px-bw-6 py-bw-12">
      {restaurants.length > 0 && (
        <JsonLd data={restaurantItemListJsonLd({ restaurants, siteUrl: SITE_URL })} />
      )}
      <p className="text-bite text-bw-sm font-bold uppercase tracking-[0.2em]">Browse</p>
      <h1 className="mt-bw-2 text-bw-3xl font-bold text-zinc-900">Restaurants</h1>
      <p className="mt-bw-3 max-w-2xl text-bw-base text-zinc-600">
        Pick a place and its menu is ranked by what you like.
      </p>

      <div className="mt-bw-6">
        <Suspense>
          <OnboardingSuccess />
        </Suspense>
      </div>

      <RestaurantSearch restaurants={restaurants} />

      <p className="mt-bw-8 text-bw-sm text-zinc-600">
        Don&apos;t see your spot?{' '}
        <Link
          href="/restaurants/new"
          data-testid="add-restaurant"
          className="font-bold text-bite hover:text-bite-dark"
        >
          Add a restaurant and scan its menu →
        </Link>
      </p>
    </main>
  );
}
