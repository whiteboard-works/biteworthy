'use client';

import { useRef, useState } from 'react';
import { NotSignedInError } from '../../../lib/chat';
import {
  MAX_READ_PHOTOS,
  readRestaurantPhotos,
  type RestaurantPhotoRead,
} from '../../../lib/restaurant-photos';

// Photos only: the reader does not take PDFs.
const PHOTO_TYPES = 'image/jpeg,image/jpg,image/png,image/heic,image/heif,image/webp';

/**
 * The photo-first start of the "add a restaurant" form: pick photos of
 * the sign or the menu and the API reads the name and address into the
 * fields below, where the person checks them before anything is created.
 */
export function PhotoStart({
  disabled,
  onRead,
  onSignedOut,
  onBusy,
}: {
  disabled: boolean;
  onRead: (read: RestaurantPhotoRead) => void;
  onSignedOut: () => void;
  /** True from the moment photos are picked until the read settles. */
  onBusy: (busy: boolean) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;
    if (files.length > MAX_READ_PHOTOS) {
      setError(`Pick up to ${MAX_READ_PHOTOS} photos.`);
      return;
    }
    setError(null);
    setDone(false);
    setReading(true);
    onBusy(true);
    try {
      onRead(await readRestaurantPhotos(files));
      setDone(true);
    } catch (err) {
      if (err instanceof NotSignedInError) {
        onSignedOut();
        return;
      }
      setError((err as Error).message || 'Those photos could not be read. Type the name instead.');
    } finally {
      setReading(false);
      onBusy(false);
    }
  };

  return (
    <div
      data-testid="new-restaurant-photo-start"
      className="rounded-bw-lg border border-zinc-200 bg-zinc-50 p-bw-4 text-bw-sm"
    >
      <p className="font-semibold text-zinc-900">Start from a photo</p>
      <p className="mt-bw-1 text-bw-xs text-zinc-600">
        Snap the sign, the storefront, or the top of the menu and we fill in the name and address
        for you to check. Restaurant photos only: photos of other things can lock an account out of
        adding places.
      </p>
      <button
        type="button"
        onClick={() => input.current?.click()}
        disabled={disabled || reading}
        data-testid="new-restaurant-photo-pick"
        className="mt-bw-3 rounded-bw-md border border-bite px-bw-3 py-bw-2 font-semibold text-bite hover:bg-white disabled:opacity-50"
      >
        {reading ? 'Reading your photos…' : done ? 'Use different photos' : 'Choose photos'}
      </button>
      <input
        ref={input}
        type="file"
        accept={PHOTO_TYPES}
        multiple
        onChange={(e) => void pick(e)}
        className="hidden"
        data-testid="new-restaurant-photo-input"
      />
      {done && !error && (
        <p data-testid="new-restaurant-photo-read" className="mt-bw-2 text-bw-xs text-zinc-700">
          Read from your photos. Check the details below before adding.
        </p>
      )}
      {error && (
        <p data-testid="new-restaurant-photo-error" className="mt-bw-2 text-bw-xs text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}
