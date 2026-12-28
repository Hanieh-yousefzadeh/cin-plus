import { NextResponse, type NextRequest } from 'next/server';
import { apiUrl } from '../../../../../features/homepage/api';

const mount = '/api/viewer/movie-details';
const sessionName = 'cin_movie_viewer';
const recoveryCookieName = 'cin_password_reset';
const recoveryReset = 'auth/password-recovery/reset';
const id = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
const item = new RegExp(`^catalog/items/${id}/(comments|interactions(?:/me)?|like|dislike|trailer)$`);
const favorite = new RegExp(`^me/favorites/${id}$`);
const delivery = new RegExp(`^media/${id}(?:/editions/${id}/releases/${id}/(?:hls/(?:master\\.m3u8|(?:480|720|1080)/[a-zA-Z0-9_-]+/(?:stream\\.m3u8|segments/[a-zA-Z0-9_.-]+))|downloads/(?:480|720|1080)/[a-zA-Z0-9_-]+/video\\.mp4))?$`);
const activity = new RegExp(`^media/${id}/editions/${id}/releases/${id}/activity/(watch|download)$`);
const noStore = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const registrationAction = new RegExp(`^auth/registration/${id}/(?:verify|resend)$`, 'i');
const recoveryPath = /^auth\/password-recovery(?:\/(?:challenge|code|resend|verify|reset))?$/;
const isRecovery = (path: string) => recoveryPath.test(path);
const order = new RegExp(`^me/subscription-orders/${id}$`);
const paymentWrite = new RegExp(`^me/subscription-orders/${id}/(?:cancel|payment-attempts(?:/${id}/verify)?)$`);
const attemptStart = new RegExp(`^me/subscription-orders/${id}/payment-attempts$`);

function permitted(path: string, method: string) {
  if (isRecovery(path)) return method === 'POST';
  if (path === 'auth/registration' || registrationAction.test(path)) return method === 'POST';
  if (order.test(path)) return method === 'GET';
  if (path === 'me/subscription-orders' || paymentWrite.test(path)) return method === 'POST';
  if (path === 'subscription-plans') return method === 'GET';
  if (path === 'me/content-requests') return method === 'POST';
  if (path === 'me/support/tickets') return method === 'GET' || method === 'POST';
  if (activity.test(path)) return method === 'POST';
  if (path === 'auth/login' || path === 'auth/login/otp' || path === 'auth/login/otp/verify' || path === 'auth/logout') return method === 'POST';
  if (path === 'me/favorites' || delivery.test(path)) return method === 'GET';
  if (favorite.test(path)) return method === 'PUT' || method === 'DELETE';
  const action = item.exec(path)?.[1];
  if (action === 'comments') return method === 'GET' || method === 'POST';
  if (action === 'trailer' || action === 'interactions' || action === 'interactions/me') return method === 'GET';
  return (action === 'like' || action === 'dislike') && (method === 'PUT' || method === 'DELETE');
}

const reply = (status: number) => NextResponse.json({}, { status, headers: noStore });

async function handler(request: NextRequest, context: { params: Promise<{ path?: string[] }> }) {
  const { path: segments = [] } = await context.params;
  if (segments.some(segment => !/^[a-zA-Z0-9_.-]+$/.test(segment) || segment === '..' || segment === '.')) return reply(404);
  const path = segments.join('/');
  const method = request.method;
  if (!permitted(path, method)) return reply(404);
  // Next can normalize loopback hostnames in nextUrl. Authenticate against the browser-facing Host.
  const recovery = isRecovery(path);
  const establishesSession = path === 'auth/login' || path === 'auth/login/otp/verify';
  const login = establishesSession || path === 'auth/login/otp';
  const authWrite = recovery || login || path === 'auth/registration' || registrationAction.test(path);
  const host = request.headers.get('host');
  const origin = authWrite && host ? `${request.nextUrl.protocol}//${host}` : request.nextUrl.origin;
  if (method !== 'GET' && request.headers.get('origin') !== origin) return reply(403);
  const query = request.nextUrl.searchParams;
  const hls = method === 'GET' && delivery.test(path) && path.includes('/hls/');
  const watch = hls ? query.get('watch') : null;
  if (watch !== null && !new RegExp(`^${id}$`).test(watch)) return reply(400);
  const allowedQuery = method === 'GET' && (path === 'me/favorites' || path === 'me/support/tickets') ? ['after', 'limit']
    : method === 'GET' && path.endsWith('/comments') ? ['after'] : hls ? ['watch'] : [];
  if ([...query.keys()].some(key => !allowedQuery.includes(key) || query.getAll(key).length !== 1)) return reply(400);
  const token = request.cookies.get(sessionName)?.value;
  const createOrder = path === 'me/subscription-orders';
  const startsAttempt = attemptStart.test(path);
  if ((createOrder || order.test(path) || paymentWrite.test(path)) && !token) return reply(401);
  const registration = path === 'auth/registration' || registrationAction.test(path);
  const resend = registration && path.endsWith('/resend');
  const logout = path === 'auth/logout';
  const cookie = { httpOnly: true, sameSite: 'strict' as const, secure: request.nextUrl.protocol === 'https:', path: mount };
  const headers = new Headers();
  if (path === recoveryReset) {
    const resetToken = request.cookies.get(recoveryCookieName)?.value;
    if (resetToken && /^[A-Za-z0-9_-]{43}$/.test(resetToken)) headers.set('Cookie', recoveryCookieName + '=' + resetToken);
  }
  if (createOrder || startsAttempt) {
    const key = request.headers.get('idempotency-key');
    if (!key || !new RegExp(`^${id}$`, 'i').test(key)) return reply(400);
    headers.set('Idempotency-Key', key);
  }
  if (paymentWrite.test(path) && request.body !== null) return reply(400);
  if (token && !login && !registration && !recovery && path !== 'subscription-plans' && !path.endsWith('/trailer')) headers.set('Authorization', 'Bearer ' + token);
  if (method === 'GET' && path.includes('/downloads/') && request.headers.get('x-cin-verified-download') === '1') {
    headers.set('X-CIN-Verified-Download', '1');
  }
  const range = request.headers.get('range');
  if (range && method === 'GET' && (path.endsWith('/video.mp4') || path.endsWith('/trailer'))) headers.set('Range', range);

  try {
    let body: string | undefined;
    if (resend && request.body !== null && request.headers.get('content-length') !== '0') return reply(400);
    if (login || recovery || (registration && !resend) || createOrder || (method === 'POST' && (path.endsWith('/comments') || activity.test(path)
      || path === 'me/content-requests' || path === 'me/support/tickets'))) {
      if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') return reply(415);
      const maxBodySize = recovery ? 8192 : 16384;
      if (Number(request.headers.get('content-length')) > maxBodySize) return reply(413);
      body = await request.text();
      if (Buffer.byteLength(body) > maxBodySize) return reply(413);
      headers.set('Content-Type', 'application/json');
    }
    const target = apiUrl('/' + path);
    target.search = query.toString();
    // Bound upstream connection time without cutting off an active media stream.
    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(), 8000);
    const upstream = await fetch(target, {
      method, headers, body, cache: 'no-store', redirect: 'error',
      signal: AbortSignal.any([request.signal, controller.signal]),
    }).finally(() => clearTimeout(deadline));
    if (path === 'auth/password-recovery/verify' && upstream.status === 204) {
      const value = /^cin_password_reset=([A-Za-z0-9_-]{43});/.exec(upstream.headers.get('Set-Cookie') ?? '')?.[1];
      if (!value) return reply(502);
      const result = new NextResponse(null, { status: 204, headers: noStore });
      result.cookies.set(recoveryCookieName, value, { ...cookie, path: `${mount}/${recoveryReset}`, maxAge: 300 });
      return result;
    }
    if (path === recoveryReset && upstream.status === 204
      && upstream.headers.get('Set-Cookie')?.startsWith(recoveryCookieName + '=;')) {
      const result = new NextResponse(null, { status: 204, headers: noStore });
      result.cookies.set(recoveryCookieName, '', { ...cookie, path: `${mount}/${recoveryReset}`, maxAge: 0 });
      return result;
    }
    if (establishesSession && upstream.ok) {
      const session: { token?: string; expiresAt?: string } = await upstream.json();
      const expires = new Date(session.expiresAt ?? '');
      if (!session.token || !Number.isFinite(+expires) || +expires <= Date.now()) return reply(502);
      const result = reply(200);
      result.cookies.set(sessionName, session.token, { ...cookie, expires });
      return result;
    }
    if (logout || (!recovery && upstream.status === 401)) {
      const result = reply(logout && upstream.ok ? 200 : upstream.status);
      result.cookies.set(sessionName, '', { ...cookie, maxAge: 0 });
      return result;
    }
    if (upstream.ok && path.endsWith('.m3u8')) {
      const playlist = (await upstream.text()).replace(/^\/media\/[^\r\n]+/gm, line => mount + line + (watch ? '?watch=' + watch : ''));
      return new NextResponse(playlist, { headers: { ...noStore, 'Content-Type': 'application/vnd.apple.mpegurl' } });
    }
    const output = new Headers(noStore);
    const retryAfter = registration ? upstream.headers.get('Retry-After') : null;
    if (retryAfter && /^\d+$/.test(retryAfter)) output.set('Retry-After', retryAfter);
    for (const key of ['content-type', 'content-range', 'accept-ranges', 'content-disposition', 'x-cin-download-activity']) {
      const value = upstream.headers.get(key);
      if (value) output.set(key, value);
    }
    return new NextResponse(upstream.body, { status: upstream.status, headers: output });
  } catch {
    const result = reply(502);
    if (logout) result.cookies.set(sessionName, '', { ...cookie, maxAge: 0 });
    return result;
  }
}

export { handler as GET, handler as POST, handler as PUT, handler as DELETE };
