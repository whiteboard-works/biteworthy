'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { Route } from 'next';
import {
  brandRestaurant,
  createRestaurant,
  GUEST_RESTAURANT_LIMIT,
  TOO_MANY_REQUESTS,
  type City,
  type DuplicateCandidate,
} from '../../../lib/cities';
import { NotSignedInError } from '../../../lib/chat';
import { MAX_UPLOAD_BYTES, shrinkForUpload, tooLargeToUpload } from '../../../lib/shrink-image';
import {
  addCity,
  tidyCityName,
  type PrintedCity,
  type RestaurantPhotoRead,
} from '../../../lib/restaurant-photos';
import { startScan } from '../../../lib/scans';
import { PhotoStart } from './_PhotoStart';

const INPUT = 'mt-bw-1 w-full rounded-bw-md border border-zinc-300 px-bw-3 py-bw-2 text-bw-base';
const IMAGE_TYPES = 'image/jpeg,image/jpg,image/png,image/heic,image/heif,image/webp';

type ImageSlot = 'logo' | 'banner';

/**
 * One optional image for the new restaurant. The file is shrunk client
 * side before it is held, and previewed; it is uploaded only after the
 * restaurant exists, through the same branding door the owner uses.
 */
function ImageField({
  slot,
  label,
  hint,
  file,
  disabled,
  onChange,
  onError,
}: {
  slot: ImageSlot;
  label: string;
  hint: string;
  file: File | null;
  disabled: boolean;
  onChange: (file: File | null) => void;
  onError: (message: string | null) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);

  const replacePreview = (url: string | null) => {
    setPreview((old) => {
      if (old) URL.revokeObjectURL(old);
      return url;
    });
  };
  // The preview holds the shrunk bytes until revoked; drop it when the
  // form unmounts (App Router navigation keeps the document alive).
  useEffect(() => () => replacePreview(null), []);

  const pick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files?.[0];
    if (!picked) return;
    onError(null);
    setProcessing(true);
    try {
      const shrunk = await shrinkForUpload(picked);
      if (tooLargeToUpload(shrunk)) {
        onError(`That image is still over ${MAX_UPLOAD_BYTES / (1024 * 1024)} MB after resizing.`);
        e.target.value = '';
        return;
      }
      replacePreview(URL.createObjectURL(shrunk));
      onChange(shrunk);
    } catch {
      onError('That image could not be processed. Try a different file.');
      e.target.value = '';
    } finally {
      setProcessing(false);
    }
  };

  const clear = () => {
    replacePreview(null);
    onChange(null);
    if (input.current) input.current.value = '';
  };

  // A HEIC the browser cannot decode comes back unshrunk; its preview
  // would be a broken image, so show the name instead.
  const undecodable = /image\/hei[cf]/i.test(file?.type ?? '');

  return (
    <div className="text-bw-sm">
      <p className="font-semibold text-zinc-800">
        {label} <span className="font-normal text-zinc-500">(optional)</span>
      </p>
      <p className="text-bw-xs text-zinc-500">{hint}</p>
      {file && preview ? (
        <div className="mt-bw-2 flex items-start gap-bw-3">
          {undecodable ? (
            <p
              className="rounded-bw-md bg-zinc-100 px-bw-3 py-bw-2 text-bw-xs text-zinc-600"
              data-testid={`new-restaurant-${slot}-preview`}
            >
              {file.name} selected (no preview for HEIC here; it is converted on save)
            </p>
          ) : (
            <img
              src={preview}
              alt={`${label} preview`}
              className={
                slot === 'logo'
                  ? 'h-20 w-20 rounded-bw-md object-cover'
                  : 'aspect-[8/3] w-full max-w-sm rounded-bw-md object-cover'
              }
              data-testid={`new-restaurant-${slot}-preview`}
            />
          )}
          <button
            type="button"
            onClick={clear}
            disabled={disabled}
            data-testid={`new-restaurant-${slot}-clear`}
            className="text-bw-xs font-semibold text-zinc-600 underline hover:text-zinc-900 disabled:opacity-50"
          >
            Remove
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => input.current?.click()}
          disabled={disabled || processing}
          data-testid={`new-restaurant-${slot}-upload`}
          className="mt-bw-2 text-bw-xs font-semibold text-bite underline hover:text-bite-dark disabled:opacity-50"
        >
          {processing ? 'Processing…' : `Add a ${slot}`}
        </button>
      )}
      <input
        ref={input}
        type="file"
        accept={IMAGE_TYPES}
        onChange={(e) => void pick(e)}
        className="hidden"
        data-testid={`new-restaurant-${slot}-input`}
      />
    </div>
  );
}

export function NewRestaurantForm({
  cities,
  loadFailed = false,
  guest = false,
}: {
  cities: City[];
  loadFailed?: boolean;
  /** A guest account: it cannot set a logo or banner or start from a photo, so those are left out. */
  guest?: boolean;
}) {
  const router = useRouter();
  // The list can grow: a photo can name a city we do not cover yet, which
  // the person may add from here.
  const [known, setKnown] = useState(cities);
  const [citySlug, setCitySlug] = useState(cities.length === 1 ? cities[0]!.slug : '');
  // From a photo read: the city as printed when we do not cover it, and
  // the uploads that are menu pages, scanned once the restaurant exists.
  const [uncovered, setUncovered] = useState<PrintedCity | null>(null);
  // The printed name fits more than one city we cover: pick, don't add.
  const [ambiguousCity, setAmbiguousCity] = useState(false);
  const [addingCity, setAddingCity] = useState(false);
  const [menuIds, setMenuIds] = useState<string[]>([]);
  const [readingPhotos, setReadingPhotos] = useState(false);
  // What the last read put in the form, so a later read of another
  // place can take its values back out instead of mixing two restaurants.
  const filled = useRef({ name: '', street: '', postalCode: '', citySlug: '' });
  const [name, setName] = useState('');
  const [street, setStreet] = useState('');
  const [postalCode, setPostalCode] = useState('');
  const [candidates, setCandidates] = useState<DuplicateCandidate[] | null>(null);
  const [logo, setLogo] = useState<File | null>(null);
  const [banner, setBanner] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The restaurant exists but its images did not save: offer the scan
  // link rather than a retry, which would trip the duplicate check.
  const [brandingFailed, setBrandingFailed] = useState<{ scanPath: string } | null>(null);

  if (loadFailed) {
    return (
      <p data-testid="new-restaurant-load-failed" className="mt-bw-6 text-bw-sm text-red-700">
        We couldn&apos;t load the cities we cover. Refresh to try again.
      </p>
    );
  }

  if (cities.length === 0) {
    return (
      <p data-testid="new-restaurant-no-cities" className="mt-bw-6 text-bw-sm text-zinc-600">
        We don&apos;t cover any cities yet.
      </p>
    );
  }

  const selectCity = (city: City) => {
    setKnown((list) => (list.some((c) => c.slug === city.slug) ? list : [...list, city]));
    setCitySlug(city.slug);
    setUncovered(null);
    setAmbiguousCity(false);
  };

  // A new read replaces the last one's menu pages, and a read still in
  // flight must not land on a form that was already submitted.
  const photosBusy = (busy: boolean) => {
    setReadingPhotos(busy);
    if (busy) setMenuIds([]);
  };

  // What was read is what a stranger printed: it only fills the fields,
  // and the person submits the form themselves. A field this read could
  // not see is emptied if the previous read filled it, and left alone if
  // the person typed it.
  const applyRead = (read: RestaurantPhotoRead) => {
    const last = filled.current;
    const next = (value: string | null, current: string, was: string) =>
      value ?? (current === was ? '' : current);
    const printed = read.city.printed;
    const city = read.city.city;
    setError(null);
    setCandidates(null);
    setName((v) => next(read.restaurant.name, v, last.name));
    setStreet((v) => next(read.restaurant.street, v, last.street));
    setPostalCode((v) => next(read.restaurant.postal_code, v, last.postalCode));
    setMenuIds(read.photos.filter((p) => p.kind === 'menu').map((p) => p.attachment_id));
    if (city) {
      selectCity(city);
    } else {
      setAmbiguousCity(read.city.ambiguous);
      setUncovered(
        printed && !read.city.ambiguous ? { ...printed, name: tidyCityName(printed.name) } : null,
      );
      // A city chosen earlier, or by the last read, is not the one on
      // this sign; make the person pick or add one rather than file the
      // place under it.
      setCitySlug((v) => (printed || v === last.citySlug ? '' : v));
    }
    filled.current = {
      name: read.restaurant.name ?? '',
      street: read.restaurant.street ?? '',
      postalCode: read.restaurant.postal_code ?? '',
      citySlug: city?.slug ?? '',
    };
  };

  const addUncoveredCity = async () => {
    if (!uncovered?.region || !uncovered.name.trim()) return;
    setAddingCity(true);
    setError(null);
    try {
      selectCity(
        await addCity({ ...uncovered, name: uncovered.name.trim(), region: uncovered.region }),
      );
    } catch (err) {
      if (err instanceof NotSignedInError) {
        router.push('/login?next=%2Frestaurants%2Fnew');
        return;
      }
      setError((err as Error).message);
    } finally {
      setAddingCity(false);
    }
  };

  const submit = async (force: boolean) => {
    if (readingPhotos) return;
    // The restaurant already exists; a second create would only trip the
    // duplicate guard. Enter in a field after the image failure goes on.
    if (brandingFailed) {
      router.push(brandingFailed.scanPath as Route);
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const result = await createRestaurant({
        name: name.trim(),
        city_slug: citySlug,
        street: street.trim() || undefined,
        postal_code: postalCode.trim() || undefined,
        force,
      });
      if (result.kind === 'duplicate') {
        setCandidates(result.candidates);
        return;
      }
      let scanPath = `${result.web_path}/scan`;
      if (menuIds.length > 0) {
        // The menu pages are already uploaded: start their scan now so
        // the person lands on it running. If it cannot start, the scan
        // page still takes the photos by hand.
        try {
          const started = await startScan(result.slug, { attachmentIds: menuIds });
          scanPath = `${scanPath}?scan=${encodeURIComponent(started.scan_id)}`;
        } catch {
          // Fall through to the plain scan page.
        }
      }
      if (logo || banner) {
        // Both images ride one request through the web server's body
        // cap; two files that each passed the check can fail together,
        // so they go one after the other (never concurrently: both write
        // the same restaurant row). Any failure here, a lapsed session
        // included, lands on the "added, images did not save" path: the
        // restaurant exists, so a login round trip into a fresh form
        // would only recreate it.
        try {
          if ((logo?.size ?? 0) + (banner?.size ?? 0) > MAX_UPLOAD_BYTES) {
            await brandRestaurant(result.slug, { logo });
            await brandRestaurant(result.slug, { banner });
          } else {
            await brandRestaurant(result.slug, { logo, banner });
          }
        } catch {
          setBrandingFailed({ scanPath });
          return;
        }
      }
      router.push(scanPath as Route);
    } catch (err) {
      if (err instanceof NotSignedInError) {
        router.push('/login?next=%2Frestaurants%2Fnew');
        return;
      }
      const reason = (err as Error).message;
      setError(
        reason === GUEST_RESTAURANT_LIMIT
          ? 'That is three places today, the most without an account. Make a free account to add more.'
          : reason === TOO_MANY_REQUESTS
            ? 'Too many requests just now. Wait a minute and try again.'
            : 'Something went wrong adding that restaurant. Try again.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit(false);
      }}
      data-testid="new-restaurant-form"
      className="mt-bw-6 space-y-bw-4"
    >
      {!guest && (
        <PhotoStart
          disabled={submitting}
          onRead={applyRead}
          onBusy={photosBusy}
          onSignedOut={() => router.push('/login?next=%2Frestaurants%2Fnew')}
        />
      )}
      <label className="block text-bw-sm font-semibold text-zinc-800">
        City
        <select
          value={citySlug}
          onChange={(e) => {
            setCitySlug(e.target.value);
            setCandidates(null);
            setUncovered(null);
            setAmbiguousCity(false);
          }}
          required
          disabled={submitting}
          data-testid="new-restaurant-city"
          className={INPUT}
        >
          <option value="" disabled>
            Pick a city
          </option>
          {known.map((c) => (
            <option key={c.slug} value={c.slug}>
              {c.name}, {c.region}
            </option>
          ))}
        </select>
      </label>
      {ambiguousCity && (
        <p
          data-testid="new-restaurant-ambiguous-city"
          className="rounded-bw-lg border border-amber-300 bg-amber-50 p-bw-4 text-bw-sm text-zinc-900"
        >
          More than one city we cover has the name on the photo. Pick the right one above.
        </p>
      )}
      {uncovered && (
        <div
          data-testid="new-restaurant-uncovered-city"
          className="rounded-bw-lg border border-amber-300 bg-amber-50 p-bw-4 text-bw-sm"
        >
          <p className="text-zinc-900">
            The photo says{' '}
            <span className="font-semibold">
              {[uncovered.name, uncovered.region].filter(Boolean).join(', ')}
            </span>
            , which we don&apos;t cover yet.
          </p>
          {uncovered.region ? (
            <>
              <label className="mt-bw-2 block font-semibold text-zinc-800">
                City name, as it should appear
                <input
                  value={uncovered.name}
                  onChange={(e) => setUncovered({ ...uncovered, name: e.target.value })}
                  disabled={submitting || addingCity}
                  maxLength={40}
                  data-testid="new-restaurant-uncovered-name"
                  className={INPUT}
                />
              </label>
              <button
                type="button"
                disabled={submitting || addingCity || !uncovered.name.trim()}
                onClick={() => void addUncoveredCity()}
                data-testid="new-restaurant-add-city"
                className="mt-bw-2 font-semibold text-bite underline hover:text-bite-dark disabled:opacity-50"
              >
                {addingCity ? 'Adding…' : `Add ${uncovered.name.trim()}`}
              </button>
            </>
          ) : (
            <p className="mt-bw-1 text-zinc-600">Pick the city from the list if it is there.</p>
          )}
        </div>
      )}
      <label className="block text-bw-sm font-semibold text-zinc-800">
        Restaurant name
        <input
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setCandidates(null);
          }}
          required
          disabled={submitting}
          data-testid="new-restaurant-name"
          className={INPUT}
        />
      </label>
      <label className="block text-bw-sm font-semibold text-zinc-800">
        Street address <span className="font-normal text-zinc-500">(optional)</span>
        <input
          value={street}
          onChange={(e) => setStreet(e.target.value)}
          disabled={submitting}
          data-testid="new-restaurant-street"
          className={INPUT}
        />
      </label>
      <label className="block text-bw-sm font-semibold text-zinc-800">
        ZIP <span className="font-normal text-zinc-500">(optional)</span>
        <input
          value={postalCode}
          onChange={(e) => setPostalCode(e.target.value)}
          inputMode="numeric"
          disabled={submitting}
          data-testid="new-restaurant-postal"
          className={INPUT}
        />
      </label>

      {menuIds.length > 0 && (
        <p data-testid="new-restaurant-menu-photos" className="text-bw-sm text-zinc-700">
          {menuIds.length === 1 ? 'Your menu photo' : `Your ${menuIds.length} menu photos`} will be
          scanned into this restaurant when you add it.{' '}
          <button
            type="button"
            disabled={submitting}
            onClick={() => setMenuIds([])}
            data-testid="new-restaurant-menu-photos-drop"
            className="font-semibold text-zinc-600 underline hover:text-zinc-900 disabled:opacity-50"
          >
            Don&apos;t scan {menuIds.length === 1 ? 'it' : 'them'}
          </button>
        </p>
      )}

      {!guest && (
        <>
          <ImageField
            slot="logo"
            label="Logo"
            hint="Square works best. Shown beside the name on cards and the page."
            file={logo}
            disabled={submitting}
            onChange={setLogo}
            onError={setError}
          />
          <ImageField
            slot="banner"
            label="Banner"
            hint="Wide (about 8:3). Runs across the top of the restaurant page."
            file={banner}
            disabled={submitting}
            onChange={setBanner}
            onError={setError}
          />
        </>
      )}

      {brandingFailed ? (
        <div
          data-testid="new-restaurant-branding-failed"
          className="rounded-bw-lg border border-amber-300 bg-amber-50 p-bw-4 text-bw-sm"
        >
          <p className="font-semibold text-zinc-900">
            The restaurant was added, but its images could not be saved.
          </p>
          <a
            href={brandingFailed.scanPath}
            data-testid="new-restaurant-continue"
            className="mt-bw-2 inline-block font-semibold text-bite hover:text-bite-dark"
          >
            Continue to scan the menu →
          </a>
        </div>
      ) : candidates ? (
        <div
          data-testid="new-restaurant-duplicates"
          className="rounded-bw-lg border border-amber-300 bg-amber-50 p-bw-4"
        >
          <p className="text-bw-sm font-semibold text-zinc-900">Is it one of these?</p>
          <ul className="mt-bw-2 space-y-bw-1 text-bw-sm">
            {candidates.map((c, i) => (
              <li key={c.id ?? `hidden-${i}`} data-testid="new-restaurant-candidate">
                {c.scannable && c.slug ? (
                  <a
                    href={
                      c.status === 'published'
                        ? `/restaurants/${c.slug}`
                        : `/restaurants/${c.slug}/scan`
                    }
                    className="font-semibold text-bite hover:text-bite-dark"
                  >
                    {c.name}
                  </a>
                ) : (
                  <span className="font-semibold text-zinc-900">{c.name}</span>
                )}
                {c.street && <span className="text-zinc-500"> · {c.street}</span>}
                {!c.scannable && (
                  <span className="text-zinc-500">
                    {c.status === 'draft'
                      ? ' · someone is already adding this one'
                      : ' · no longer listed'}
                  </span>
                )}
              </li>
            ))}
          </ul>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void submit(true)}
            data-testid="new-restaurant-force"
            className="mt-bw-3 text-bw-sm font-semibold text-zinc-700 underline disabled:opacity-50"
          >
            None of these — add it anyway
          </button>
        </div>
      ) : (
        <button
          type="submit"
          disabled={submitting || readingPhotos}
          data-testid="new-restaurant-submit"
          className="rounded-bw-md bg-bite px-bw-4 py-bw-2 font-semibold text-white disabled:opacity-50"
        >
          {submitting ? 'Adding…' : 'Add and scan the menu'}
        </button>
      )}
      {error && (
        <p data-testid="new-restaurant-error" className="text-bw-sm text-red-700">
          {error}
        </p>
      )}
    </form>
  );
}
