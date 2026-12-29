import type { NextRequest } from 'next/server';
import { adminSessionCookie, apiRequest, bearer } from '../../../../../../lib/server/api';

type RouteContext = { params: Promise<{ operation: string; id: string }> };
const privateHeaders = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const catalogId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function empty(status: number) {
  return new Response(null, { status, headers: privateHeaders });
}

async function target(request: NextRequest, context: RouteContext, operation: 'poster' | 'delete') {
  const params = await context.params;
  if (params.operation !== operation || request.nextUrl.search || !catalogId.test(params.id)) return empty(404);
  const token = request.cookies.get(adminSessionCookie)?.value;
  if (!token) return empty(401);
  return { path: '/admin/catalog/items/' + params.id, headers: bearer(token) };
}

export async function GET(request: NextRequest, context: RouteContext) {
  const item = await target(request, context, 'poster');
  if (item instanceof Response) return item;
  try {
    const upstream = await apiRequest(item.path + '/image', { headers: item.headers });
    if (!upstream.ok) return empty(upstream.status);
    const contentType = upstream.headers.get('Content-Type') ?? '';
    if (!/^image\/(?:jpeg|png|webp)$/i.test(contentType)) {
      await upstream.body?.cancel();
      return empty(502);
    }
    return new Response(upstream.body, { headers: { ...privateHeaders, 'Content-Type': contentType } });
  } catch {
    return empty(503);
  }
}

async function bulkDelete(request: NextRequest) {
  const token = request.cookies.get(adminSessionCookie)?.value;
  if (!token) return empty(401);
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return empty(415);
  const body = request.body?.getReader();
  if (!body) return empty(400);
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  try {
    for (;;) {
      const chunk = await body.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > 512) {
        await body.cancel();
        return empty(413);
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
    const input: unknown = JSON.parse(text + decoder.decode());
    if (!input || typeof input !== 'object' || Object.keys(input).length !== 1 || !('ids' in input)
      || !Array.isArray(input.ids) || input.ids.length < 1 || input.ids.length > 5
      || input.ids.some(id => typeof id !== 'string' || !catalogId.test(id))) return empty(400);
    const ids = input.ids.map((id: string) => id.toLowerCase());
    if (new Set(ids).size !== ids.length) return empty(400);
    const result = await apiRequest('/admin/catalog/items/bulk-delete', {
      method: 'POST', headers: { ...bearer(token), 'Content-Type': 'application/json' }, body: JSON.stringify({ ids }),
    });
    return empty(result.status);
  } catch (error) {
    return empty(error instanceof SyntaxError ? 400 : 503);
  } finally {
    body.releaseLock();
  }
}

export async function POST(request: NextRequest, context: RouteContext) {
  const host = request.headers.get('host');
  if (!host || request.headers.get('origin') !== `${request.nextUrl.protocol}//${host}`) return empty(403);
  const { operation, id } = await context.params;
  if (operation === 'delete' && id === 'bulk') return request.nextUrl.search ? empty(404) : bulkDelete(request);
  if (request.headers.has('transfer-encoding') || (request.headers.get('content-length') ?? '0') !== '0') return empty(400);
  const item = await target(request, context, 'delete');
  if (item instanceof Response) return item;
  try {
    const record = await apiRequest(item.path, { headers: item.headers });
    if (!record.ok) return empty(record.status);
    const { kind }: { kind: unknown } = await record.json();
    if (kind !== 'movie' && kind !== 'series') return empty(404);
    const result = await apiRequest(item.path + '/delete', { method: 'POST', headers: item.headers });
    return empty(result.status);
  } catch {
    return empty(503);
  }
}
