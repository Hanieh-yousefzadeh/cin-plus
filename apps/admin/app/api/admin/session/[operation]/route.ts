import { NextRequest, NextResponse } from 'next/server';
import { adminSessionCookie, apiRequest, bearer } from '../../../../../lib/server/api';

function redirectTo(path: string) {
  return new NextResponse(null, { status: 303, headers: { Location: path, 'Cache-Control': 'no-store' } });
}

function cookieOptions(request: NextRequest) {
  return { httpOnly: true, sameSite: 'strict' as const, secure: request.nextUrl.protocol === 'https:', path: '/' };
}

async function readLoginFields(request: NextRequest) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let size = 0;
  let body = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return new URLSearchParams(body + decoder.decode());
      size += value.byteLength;
      if (size > 8192) {
        await reader.cancel();
        return null;
      }
      body += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

export async function POST(request: NextRequest, context: { params: Promise<{ operation: string }> }) {
  const { operation } = await context.params;
  if (operation !== 'login' && operation !== 'logout') return new NextResponse(null, { status: 404 });
  const host = request.headers.get('host');
  if (!host || request.headers.get('origin') !== `${request.nextUrl.protocol}//${host}`) {
    return new NextResponse(null, { status: 403 });
  }

  if (operation === 'logout') {
    const token = request.cookies.get(adminSessionCookie)?.value;
    try {
      if (token) {
        const upstream = await apiRequest('/admin/auth/logout', { method: 'POST', headers: bearer(token) });
        if (!upstream.ok && upstream.status !== 401) return redirectTo('/?error=logout');
      }
    } catch {
      return redirectTo('/?error=logout');
    }
    const response = redirectTo('/login');
    response.cookies.set(adminSessionCookie, '', { ...cookieOptions(request), maxAge: 0 });
    return response;
  }

  if (!request.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded')
      || Number(request.headers.get('content-length')) > 8192) {
    return redirectTo('/login?error=invalid');
  }

  let fields: URLSearchParams | null;
  try {
    fields = await readLoginFields(request);
  } catch {
    return redirectTo('/login?error=invalid');
  }
  const identifier = fields?.get('identifier')?.trim();
  const password = fields?.get('password');
  if (!identifier || !password) return redirectTo('/login?error=invalid');

  try {
    const upstream = await apiRequest('/admin/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier, password }),
    });
    if (upstream.status === 401 || upstream.status === 400) return redirectTo('/login?error=invalid');
    if (!upstream.ok) return redirectTo('/login?error=unavailable');
    const data: { token?: unknown; expiresAt?: unknown } = await upstream.json();
    const expires = typeof data.expiresAt === 'string' ? new Date(data.expiresAt) : new Date(NaN);
    if (typeof data.token !== 'string' || !data.token || !(expires.getTime() > Date.now())) {
      return redirectTo('/login?error=unavailable');
    }
    const response = redirectTo('/');
    response.cookies.set(adminSessionCookie, data.token, { ...cookieOptions(request), expires });
    return response;
  } catch {
    return redirectTo('/login?error=unavailable');
  }
}
