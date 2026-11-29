import { notFound, permanentRedirect, redirect } from 'next/navigation';
import Link from 'next/link';
import type { Route } from 'next';
import {
  fetchItem,
  fetchRestaurant,
  itemLinkQuery,
  type Restaurant,
  type RestaurantItem,
  type Strictness,
} from '../../../../../../../../lib/restaurants';
import { ApiError } from '../../../../../../../../lib/api';
import {
  parseSelection,
  pruneSelection,
  sameSelection,
  selectionParam,
} from '../../../../../../../../lib/diners';
import { fetchDinersServer } from '../../../../../../../../lib/diners-server';
import { fetchReviewsServer, type ReviewsResponse } from '../../../../../../../../lib/reviews';
import { getServerJwt, getServerUserId } from '../../../../../../../../lib/server-auth';
import { edgeHeaders } from '../../../../../../../../lib/edge-headers';
import { toQueryString } from '../../../../../../../../lib/query-string';
import { locationRedirectKind } from '../../../../../../../../lib/restaurant-path';
import FavoriteDishButton from './_FavoriteDishButton';
import DetectedIngredients from './_DetectedIngredients';
import { DishPhotoOffer } from './_DishPhotoOffer';
import { ReviewsClient } from './ReviewsClient';
import { HiddenReasonChip } from '../../SectionList';
import { SuggestFixClient } from './SuggestFixClient';

/**
 * Phase 4.5 — server-rendered item detail page with reviews.
 *
 * URL is `<web_path>/items/<id>` so search engines see the
 * full review text + photos for SEO. Initial reviews are fetched on
 * the server (anonymous public endpoint); the client island handles
 * the compose form + paginated load-more without re-rendering the
 * static parts.
 */
type Params = { country: string; region: string; city: string; slug: string; id: string };
type Search = {
  profile?: string | string[];
  strictness?: string | string[];
  addPhoto?: string | string[];
  diners?: string | string[];
};

const STRICTNESS: readonly Strictness[] = ['relaxed', 'balanced', 'strict'];
function parseStrictness(raw: string | string[] | undefined): Strictness | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return STRICTNESS.find((s) => s === value) ?? null;
}

export default async function ItemDetailPage({
  params,
  searchParams,
}: {
  params: Promise<Params>;
  searchParams: Promise<Search>;
}) {
  const { country, region, city, slug, id } = await params;
  // Carried from the menu page's item links so the back-link can return
  // to the same filtered view instead of silently unfiltering.
  const search = await searchParams;
  const { profile, strictness: rawStrictness, addPhoto: rawAddPhoto, diners: rawDiners } = search;
  const presetSlug = (Array.isArray(profile) ? profile[0] : profile) ?? null;
  const addPhoto = (Array.isArray(rawAddPhoto) ? rawAddPhoto[0] : rawAddPhoto) === '1';
  // The chat's results pane links here under the strictness the assistant
  // read the menu with; the server decides status under the same one.
  const strictness = parseStrictness(rawStrictness);

  // The JWT lets fetchItem populate `favorited` for the save button;
  // anonymous callers still render (favorited defaults false, button hidden).
  const jwt = await getServerJwt();
  const edge = await edgeHeaders();
  // "Who's eating" from the menu this dish was opened from, so the verdict
  // here matches the one there.
  const diners = (Array.isArray(rawDiners) ? rawDiners[0] : rawDiners) || null;
  // Diners belong to an account. With the session gone, dropping them
  // would turn a dish opened from a child's menu into an unfiltered page,
  // so sign in again and come back to the same link instead.
  if (diners && !jwt) {
    const here = `/restaurants/${country}/${region}/${city}/${slug}/items/${id}${toQueryString(search)}`;
    redirect(`/login?next=${encodeURIComponent(here)}` as Route);
  }
  const itemOpts = { jwt: jwt ?? undefined, presetSlug, strictness, edgeHeaders: edge };
  // Who the verdict on this page ends up being for. Starts as the linked
  // table; shrinks only if someone in it has since been deleted.
  let activeDiners = diners;
  let dinersDropped = false;
  const [restaurant, item, initialReviews, currentUserId] = await Promise.all([
    fetchRestaurant(slug, { edgeHeaders: edge }).catch(() => null),
    fetchItem(slug, id, { ...itemOpts, diners })
      // A 404 with diners in the link can mean one of them was deleted
      // since. Check that it is so, then answer for whoever is left —
      // not for the reader alone, which would wave through a dish a
      // surviving diner must avoid — and say so. Any other failure stays
      // a failure rather than quietly answering for a different table.
      .catch(async (e) => {
        const linked = parseSelection(diners);
        if (!linked || !jwt || !(e instanceof ApiError) || e.status !== 404) return null;
        const saved = await fetchDinersServer(jwt, edge).catch(() => null);
        const kept = saved ? pruneSelection(linked, saved) : null;
        // Not a length check: a lone deleted diner prunes to the reader.
        if (!kept || sameSelection(kept, linked)) return null;

        const survivors = selectionParam(kept) ?? null;
        const answer = await fetchItem(slug, id, { ...itemOpts, diners: survivors });
        dinersDropped = true;
        activeDiners = survivors;
        return answer;
      })
      .catch(() => null),
    fetchReviewsServer(id, edge).catch(() => null),
    getServerUserId(),
  ]);

  if (!restaurant || !item) notFound();

  // Same rule as the menu page: a stale location in the URL redirects
  // to the canonical one, so a dish has one indexable address.
  const locationKind = locationRedirectKind(restaurant.web_path, { country, region, city, slug });
  if (locationKind) {
    const target = `${restaurant.web_path}/items/${id}${toQueryString(search)}` as Route;
    if (locationKind === 'temporary') redirect(target);
    permanentRedirect(target);
  }

  if (addPhoto && currentUserId == null) {
    const next = `${restaurant.web_path}/items/${id}?addPhoto=1`;
    redirect(`/login?next=${encodeURIComponent(next)}` as Route);
  }

  return (
    <Page
      restaurant={restaurant}
      item={item}
      initialReviews={initialReviews ?? emptyReviews(id)}
      currentUserId={currentUserId}
      presetSlug={presetSlug}
      diners={activeDiners}
      strictness={strictness}
      dinersDropped={dinersDropped}
      addPhoto={addPhoto}
    />
  );
}

function Page({
  restaurant,
  item,
  initialReviews,
  currentUserId,
  presetSlug,
  diners,
  strictness,
  dinersDropped,
  addPhoto,
}: {
  restaurant: Restaurant;
  item: RestaurantItem;
  initialReviews: ReviewsResponse;
  currentUserId: string | null;
  presetSlug: string | null;
  /** Who's eating, from the menu this dish was opened from. */
  diners: string | null;
  /** The strictness that menu was toggled to, when it was. */
  strictness: Strictness | null;
  /** The link named a diner who no longer exists; this is the reader's own verdict. */
  dinersDropped: boolean;
  addPhoto: boolean;
}) {
  const photoSrc = item.photo_urls?.full || item.photo_url;
  return (
    <main className="mx-auto max-w-3xl px-bw-6 py-bw-12">
      <p className="text-bite text-bw-sm font-semibold uppercase tracking-wider">
        <Link
          href={
            // Back to the menu as it was: same table, same toggled strictness.
            `${restaurant.web_path}${itemLinkQuery({ presetSlug, diners, strictness })}` as Route
          }
          className="hover:underline"
        >
          ← {restaurant.name}
        </Link>
      </p>
      <h1 className="mt-bw-2 text-bw-3xl font-bold">{item.name}</h1>
      {dinersDropped && (
        <p
          role="note"
          data-testid="diners-dropped-notice"
          className="mt-bw-3 rounded-bw-md bg-bite-light px-bw-3 py-bw-2 text-bw-sm text-bite-dark"
        >
          Someone picked for this menu is no longer saved, so this page is checked for{' '}
          <strong>{diners ? 'everyone else you picked' : 'you alone'}</strong>.
        </p>
      )}
      {/* The server's verdict, as on the menu. Without it a dish hidden
          for someone's allergy looks the same here as one that passed. */}
      {item.status === 'hidden' && (
        <div
          role="note"
          data-testid="dish-hidden-verdict"
          className="mt-bw-3 rounded-bw-md border border-warn/40 bg-warn/10 p-bw-3 text-bw-sm text-zinc-800"
        >
          <strong>{diners ? 'Hidden for the people you picked.' : 'Hidden by your filter.'}</strong>
          <div className="mt-bw-2 flex flex-wrap gap-bw-1">
            {item.reasons.map((reason, idx) => (
              <HiddenReasonChip key={idx} reason={reason} />
            ))}
          </div>
        </div>
      )}
      {diners && item.status !== 'hidden' && (
        <p className="mt-bw-2 text-bw-sm text-zinc-500" data-testid="diners-context">
          Checked for the people you picked under &ldquo;Who&rsquo;s eating?&rdquo;
        </p>
      )}
      {item.description && <p className="mt-bw-2 text-bw-base text-zinc-700">{item.description}</p>}

      {photoSrc && (
        <figure className="mt-bw-4">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={photoSrc}
            alt={item.name}
            data-testid="dish-photo"
            className="max-h-[28rem] w-full rounded-bw-lg object-cover"
          />
          {item.photo_credit?.display_name && (
            <figcaption
              className="mt-bw-1 text-bw-xs text-zinc-500"
              data-testid="dish-photo-credit"
            >
              Photo by {item.photo_credit.display_name}
            </figcaption>
          )}
        </figure>
      )}

      {currentUserId && (
        <div className="mt-bw-4">
          <FavoriteDishButton itemId={item.id} initialFavorited={item.favorited ?? false} />
        </div>
      )}

      <DetectedIngredients
        ingredients={item.detected_ingredients ?? []}
        tags={item.detected_tags ?? []}
      />

      <DishPhotoOffer
        itemId={item.id}
        returnPath={`${restaurant.web_path}/items/${item.id}?addPhoto=1`}
        signedIn={currentUserId != null}
        startOpen={addPhoto}
        hasPhoto={Boolean(photoSrc)}
      />

      <ReviewsClient
        itemId={item.id}
        restaurantSlug={restaurant.slug}
        restaurantPath={restaurant.web_path}
        initial={initialReviews}
        currentUserId={currentUserId}
      />
      <SuggestFixClient itemId={item.id} restaurantSlug={restaurant.slug} />
    </main>
  );
}

function emptyReviews(itemId: string): ReviewsResponse {
  return { item_id: itemId, reviews: [], total: 0 };
}
