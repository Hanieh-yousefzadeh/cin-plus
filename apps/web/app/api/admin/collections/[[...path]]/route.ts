import { NextResponse, type NextRequest } from 'next/server';
import { apiUrl } from '../../../../../features/homepage/api';

const sessionName = 'cin_admin_collections';
const base = '/api/admin/collections';
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const noCache = { 'Cache-Control': 'no-store' };

function upstreamPath(method: string, path: string[], query: URLSearchParams) {
  const [id, action] = path;
  if (path.length === 0 && ['GET', 'POST'].includes(method) && !query.size) return '/admin/catalog/collections';
  if (method === 'POST' && path.length === 1 && !query.size && (id === 'login' || id === 'logout')) return '/admin/auth/' + id;
  if (method === 'GET' && path.length === 1 && id === 'search') {
    const type = query.get('type');
    if (type !== 'movie' && type !== 'series') return null;
    const params = new URLSearchParams({ type, limit: '18', offset: query.get('offset') ?? '0' });
    const q = query.get('q');
    if (q) params.set('q', q);
    return '/catalog/' + (q ? 'search' : 'items') + '?' + params;
  }
  if (method === 'GET' && path.length === 2 && id === 'item' && uuid.test(action) && !query.size) return '/admin/catalog/items/' + action;
  if (!id || !uuid.test(id) || query.size) return null;
  const root = '/admin/catalog/collections/' + id;
  if (path.length === 1 && ['GET', 'PATCH'].includes(method)) return root;
  if (path.length === 2 && ((method === 'POST' && ['publish', 'unpublish'].includes(action)) || (method === 'PUT' && action === 'items'))) {
    return root + '/' + action;
  }
  return null;
}

function response(status: number) {
  return NextResponse.json({}, { status, headers: noCache });
}

async function handle(request: NextRequest, context: { params: Promise<{ path?: string[] }> }) {
  const { path = [] } = await context.params;
  const method = request.method;
  const target = upstreamPath(method, path, request.nextUrl.searchParams);
  if (!target) return response(404);
  if (method !== 'GET' && request.headers.get('origin') !== request.nextUrl.origin) return response(403);
  const login = target === '/admin/auth/login';
  const logout = target === '/admin/auth/logout';
  const cookie = { httpOnly: true, sameSite: 'strict' as const, secure: request.nextUrl.protocol === 'https:', path: base };
  const token = request.cookies.get(sessionName)?.value;
  if (!login && !token) return logout ? response(200) : response(401);

  try {
    const headers = new Headers();
    if (!login && token) headers.set('Authorization', 'Bearer ' + token);
    let body: string | undefined;
    if (method !== 'GET' && !logout) {
      if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') return response(415);
      if (Number(request.headers.get('content-length')) > 32768) return response(413);
      body = await request.text();
      if (Buffer.byteLength(body) > 32768) return response(413);
      headers.set('Content-Type', 'application/json');
    }
    // Public search still requires a current admin session for this workspace.
    if (target.startsWith('/catalog/')) {
      const session = await fetch(apiUrl('/admin/catalog/collections'), {
        headers, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000),
      });
      if (!session.ok) return response(session.status);
      headers.delete('Authorization');
    }
    const upstream = await fetch(apiUrl(target), {
      method, headers, body, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000),
    });
    if (login && upstream.ok) {
      const { token: nextToken, expiresAt } = await upstream.json() as { token?: string; expiresAt?: string };
      const expires = new Date(expiresAt ?? '');
      if (!nextToken || !Number.isFinite(expires.getTime()) || expires.getTime() <= Date.now()) return response(502);
      const result = response(200);
      result.cookies.set(sessionName, nextToken, { ...cookie, expires });
      return result;
    }
    if (logout || upstream.status === 401) {
      const result = response(logout && upstream.ok ? 200 : upstream.status);
      result.cookies.set(sessionName, '', { ...cookie, maxAge: 0 });
      return result;
    }
    const contentType = upstream.headers.get('content-type');
    return new NextResponse(upstream.body, { status: upstream.status, headers: {
      ...noCache, ...(contentType ? { 'Content-Type': contentType } : {}),
    } });
  } catch {
    const result = response(502);
    if (logout) result.cookies.set(sessionName, '', { ...cookie, maxAge: 0 });
    return result;
  }
}

export { handle as GET, handle as POST, handle as PATCH, handle as PUT };
