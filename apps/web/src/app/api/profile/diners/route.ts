import { type NextRequest } from 'next/server';
import { proxyAuthed } from '../../../../lib/api-proxy';

/** The caller's saved diners (the people they order for). */
export async function GET() {
  return proxyAuthed('/api/v1/profile/diners', { cache: 'no-store' });
}

export async function POST(request: NextRequest) {
  return proxyAuthed('/api/v1/profile/diners', { method: 'POST', body: await request.text() });
}
