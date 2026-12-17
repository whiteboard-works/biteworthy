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
 * choice is remembered per browser once it has worked, the position never
 * is, and it is only ever used to sort the list already on the page.
 */
export function useNearMe(): NearMe {
  const [status, setStatus] = useState<NearMeStatus>('off');
  const [origin, setOrigin] = useState<LatLng | null>(null);
  // The live request; 0 when off. A callback from any other request is stale.
  const request = useRef(0);
  const lastRequest = useRef(0);

  const locate = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setStatus('unavailable');
      return;
    }
    const id = (lastRequest.current += 1);
    request.current = id;
    setStatus('locating');
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (request.current !== id) return;
        remember(true);
        setOrigin({ lat: position.coords.latitude, lng: position.coords.longitude });
        setStatus('on');
      },
      (error) => {
        if (request.current !== id) return;
        // Off again, and forgotten, so only a tap retries.
        request.current = 0;
        remember(false);
        setStatus(error.code === error.PERMISSION_DENIED ? 'denied' : 'unavailable');
      },
      { enableHighAccuracy: false, maximumAge: MAX_AGE_MS, timeout: 15_000 },
    );
  }, []);

  // A return visit locates on its own only while the browser still holds
  // the grant; anything else would raise a permission prompt nobody asked
  // for, so it waits for a tap.
  useEffect(() => {
    let active = true;
    if (!remembered() || !navigator.permissions) return;
    navigator.permissions
      .query({ name: 'geolocation' })
      .then((permission) => {
        if (active && permission.state === 'granted' && request.current === 0) locate();
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [locate]);

  const toggle = useCallback(() => {
    if (request.current !== 0) {
      request.current = 0;
      remember(false);
      setOrigin(null);
      setStatus('off');
      return;
    }
    locate();
  }, [locate]);

  return { status, origin, toggle };
}

function remembered(): boolean {
  try {
    return window.localStorage.getItem(KEY) === 'on';
  } catch {
    // Private mode, or storage disabled.
    return false;
  }
}

function remember(on: boolean): void {
  try {
    if (on) window.localStorage.setItem(KEY, 'on');
    else window.localStorage.removeItem(KEY);
  } catch {
    // Not being able to remember the choice is no reason to refuse it.
  }
}
