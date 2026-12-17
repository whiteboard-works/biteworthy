/**
 * `POST /api/restaurants/photo-reads` — read who a restaurant is off
 * photos already uploaded as attachments, for the "add a restaurant"
 * form's photo-first start. Signed-in accounts only: no guest fallback,
 * because a read can lock an account and a guest account is disposable.
 */
import { type NextRequest } from 'next/server';
import { proxyAuthed } from '../../../../lib/api-proxy';

export async function POST(request: NextRequest) {
  return proxyAuthed('/api/v1/restaurant_photo_reads', {
    method: 'POST',
    body: await request.text(),
  });
}
