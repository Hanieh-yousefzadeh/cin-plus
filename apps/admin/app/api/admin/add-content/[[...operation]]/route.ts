import type { NextRequest } from 'next/server';
import { isId } from '../../../../../features/add-content/content-input';
import { adminSessionCookie, bearer } from '../../../../../lib/server/api';

type Context = { params: Promise<{ operation?: string[] }> };
const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const assets = { poster: 'image', backdrop: 'backdrop', trailer: 'trailer-file' } as const;

function target(segments: string[], method: string) {
  const [slot, id, session, action, part] = segments;
  if (!id || !isId(id)) return;
  if (segments.length === 2 && method === 'PUT' && (slot === 'poster' || slot === 'backdrop' || slot === 'trailer')) {
    return { path: '/admin/catalog/items/' + id + '/' + assets[slot], limit: slot === 'trailer' ? 128_000_000 : 5_000_000,
      type: slot === 'trailer' ? /^video\/mp4$/ : /^image\/(jpeg|png|webp)$/ };
  }
  if (slot !== 'media') return;
  const path = '/admin/media/items/' + id + '/uploads';
  if (segments.length === 2 && method === 'POST') return { path, limit: 8192, type: /^application\/json$/ };
  if (!session || !isId(session)) return;
  const upload = path + '/' + session;
  if (segments.length === 3 && method === 'GET') return { path: upload, limit: 0 };
  if (segments.length === 4 && action === 'complete' && method === 'POST') return { path: upload + '/complete', limit: 0 };
  if (segments.length === 5 && action === 'parts' && /^[1-9]\d{0,9}$/.test(part) && method === 'PUT') {
    return { path: upload + '/parts/' + part, limit: 128 * 1024 * 1024, type: /^application\/octet-stream$/ };
  }
}

async function forward(request: NextRequest, context: Context) {
  const destination = target((await context.params).operation ?? [], request.method);
  if (!destination || request.nextUrl.search) return new Response(null, { headers, status: 404 });
  const token = request.cookies.get(adminSessionCookie)?.value;
  if (!token) return new Response(null, { headers, status: 401 });
  if (request.method !== 'GET') {
    // Next may normalize its internal URL host to localhost, even on a 127.0.0.1 request.
    const origin = request.headers.get('origin');
    const host = request.headers.get('host');
    if (!host || origin !== request.nextUrl.protocol + '//' + host
      || request.headers.get('sec-fetch-site') === 'cross-site') {
      return new Response(null, { headers, status: 403 });
    }
  }
  const upstreamHeaders = new Headers(bearer(token));
  if (destination.type) {
    const type = request.headers.get('content-type') ?? '';
    const length = request.headers.get('content-length') ?? '';
    if (!destination.type.test(type) || (request.headers.get('content-encoding') ?? 'identity') !== 'identity') {
      return new Response(null, { headers, status: 415 });
    }
    if (!request.body || !/^[1-9]\d{0,9}$/.test(length)) return new Response(null, { headers, status: 400 });
    if (Number(length) > destination.limit) return new Response(null, { headers, status: 413 });
    upstreamHeaders.set('Content-Type', type);
    upstreamHeaders.set('Content-Length', length);
  } else if (request.body) {
    const length = request.headers.get('content-length');
    if (length && length !== '0') return new Response(null, { headers, status: 400 });
    const reader = request.body.getReader();
    for (;;) {
      const part = await reader.read().catch(() => null);
      if (!part) return new Response(null, { headers, status: 400 });
      if (part.done) break;
      if (part.value.byteLength) {
        await reader.cancel().catch(() => {});
        return new Response(null, { headers, status: 400 });
      }
    }
  }
  try {
    const origin = new URL(process.env.CIN_API_BASE_URL ?? 'http://127.0.0.1:3000');
    if (!['http:', 'https:'].includes(origin.protocol) || origin.href !== origin.origin + '/') throw new Error('Invalid API origin.');
    const options: RequestInit & { duplex: 'half' } = {
      method: request.method, headers: upstreamHeaders, body: destination.type ? request.body : undefined,
      duplex: 'half', redirect: 'error', cache: 'no-store',
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(600_000)]),
    };
    const response = await fetch(new URL(destination.path, origin), options);
    if (!response.ok || response.status === 204) {
      await response.body?.cancel();
      return new Response(null, { headers, status: response.status });
    }
    return new Response(response.body, { status: response.status, headers: { ...headers, 'Content-Type': 'application/json' } });
  } catch {
    return new Response(null, { headers, status: 503 });
  }
}

export const GET = forward;
export const POST = forward;
export const PUT = forward;
