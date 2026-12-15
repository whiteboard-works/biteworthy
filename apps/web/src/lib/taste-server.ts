/** Server-only: the guest taste the menu page ranks its first response by. */
import { cookies } from 'next/headers';
import { GUEST_TASTE_COOKIE, parseGuestTaste, type GuestTaste } from './taste';

export async function readGuestTasteCookie(): Promise<GuestTaste | null> {
  const jar = await cookies();
  const raw = jar.get(GUEST_TASTE_COOKIE)?.value;
  return parseGuestTaste(raw ? decodeURIComponent(raw) : raw);
}
