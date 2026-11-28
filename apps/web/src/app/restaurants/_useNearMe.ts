'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { LatLng } from '../../lib/restaurant-browse';

const KEY = 'bw_browse_near_me';
const MAX_AGE_MS = 5 * 60 * 1000;

export type NearMeStatus = 'off' | 'locating' | 'on' | 'denied' | 'unavailable';

export interface NearMe {
  status: NearMeStatus;
  origin: LatLng | null;
  toggle: () => void;
}

/**
 * "Near me" for the browse list. Off until the person turns it on; the
 * choice is remembered per browser, the position never is, and it is
 * only ever used to sort the list already on the page.
 */
export function useNearMe(): NearMe {
  const [status, setStatus] = useState<NearMeStatus>('off');
  const [origin, setOrigin] = useState<LatLng | null>(null);
  const enabled = useRef(false);

  const locate = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setStatus('unavailable');
      return;
    }
    enabled.current = true;
    setStatus('locating');
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (!enabled.current) return;
        setOrigin({ lat: position.coords.latitude, lng: position.coords.longitude });
        setStatus('on');
      },
      (error) => {
        if (!enabled.current) return;
        // Off again either way, so the next tap retries.
        enabled.current = false;
        const denied = error.code === error.PERMISSION_DENIED;
        if (denied) remember(false);
        setStatus(denied ? 'denied' : 'unavailable');
      },
      { enableHighAccuracy: false, maximumAge: MAX_AGE_MS, timeout: 15_000 },
    );
  }, []);

  // In an effect: the server has no `localStorage`, and reading it during
  // render would hydrate a different tree than the server sent.
  useEffect(() => {
    let on = false;
    try {
      on = window.localStorage.getItem(KEY) === 'on';
    } catch {
      // Private mode, or storage disabled. Off stands.
    }
    if (on) locate();
  }, [locate]);

  const toggle = useCallback(() => {
    if (enabled.current) {
      enabled.current = false;
      remember(false);
      setOrigin(null);
      setStatus('off');
      return;
    }
    remember(true);
    locate();
  }, [locate]);

  return { status, origin, toggle };
}

function remember(on: boolean): void {
  try {
    if (on) window.localStorage.setItem(KEY, 'on');
    else window.localStorage.removeItem(KEY);
  } catch {
    // Not being able to remember the choice is no reason to refuse it.
  }
}
