import { type NextRequest } from 'next/server';
import { proxyAuthed } from '../../../../../lib/api-proxy';

type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, context: Context) {
  const { id } = await context.params;
  return proxyAuthed(`/api/v1/profile/diners/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: await request.text(),
  });
}

export async function DELETE(_request: NextRequest, context: Context) {
  const { id } = await context.params;
  return proxyAuthed(`/api/v1/profile/diners/${encodeURIComponent(id)}`, { method: 'DELETE' });
}
