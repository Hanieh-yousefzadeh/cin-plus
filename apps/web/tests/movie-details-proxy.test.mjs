import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { NextRequest } from 'next/server.js';

const route = new URL('../app/api/viewer/movie-details/[[...path]]/route.ts', import.meta.url);
const routePath = fileURLToPath(route);
// Next resolves these imports in the app. Give Node's test runner the same two targets.
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.startsWith('file:') && fileURLToPath(context.parentURL) === routePath) {
      if (specifier === 'next/server') return nextResolve('next/server.js', context);
      if (specifier === '../../../../../features/homepage/api') return nextResolve(specifier + '.ts', context);
    }
    return nextResolve(specifier, context);
  },
});
let handlers;
try {
  handlers = await import(route.href);
} finally {
  hooks.deregister();
}

const webOrigin = 'https://web.example.test';
const item = 'catalog/items/12345678-1234-1234-1234-123456789012';

test('OTP verification stores the session in the HttpOnly cookie and strips the response token', async t => {
  const upstream = t.mock.method(globalThis, 'fetch', async url => url.pathname.endsWith('/verify')
    ? Response.json({ token: 'fixture-otp-session', expiresAt: new Date(Date.now() + 60_000).toISOString() })
    : Response.json({ status: 'accepted' }, { status: 202 }));
  for (const [path, status] of [['auth/login/otp', 202], ['auth/login/otp/verify', 200]]) {
    const incoming = new NextRequest(webOrigin + '/api/viewer/movie-details/' + path, {
      method: 'POST', headers: { origin: webOrigin, Cookie: 'cin_movie_viewer=fixture-session', 'Content-Type': 'application/json' },
      body: JSON.stringify({ mobile: '09121234567', ...(status === 200 && { code: '123456' }) }),
    });
    const response = await handlers.POST(incoming, { params: Promise.resolve({ path: path.split('/') }) });
    assert.equal(response.status, status);
    assert.equal(upstream.mock.calls.at(-1).arguments[1].headers.get('Authorization'), null);
    const cookie = response.headers.get('Set-Cookie');
    if (status === 200) {
      assert.match(cookie, /cin_movie_viewer=fixture-otp-session/);
      assert.match(cookie, /HttpOnly/i);
      assert.match(cookie, /SameSite=strict/i);
      assert.deepEqual(await response.json(), {});
    } else assert.equal(cookie, null);
    assert.equal((await request('GET', path)).status, 404);
    assert.equal((await request('POST', path, { origin: 'https://other.example.test' })).status, 403);
  }
  assert.equal((await request('POST', 'auth/login/otp/resend')).status, 404);
  assert.equal(upstream.mock.callCount(), 2);
});

test('password recovery proxy restricts routes and preserves upstream recovery statuses', async t => {
  const upstream = t.mock.method(globalThis, 'fetch', async url =>
    new Response(null, { status: url.pathname.endsWith('/reset') ? 204 : 503 }));
  for (const [path, status] of [['auth/password-recovery', 503], ['auth/password-recovery/reset', 204]]) {
    const body = '{}';
    const incoming = new NextRequest(webOrigin + '/api/viewer/movie-details/' + path, {
      method: 'POST', headers: { origin: webOrigin, Cookie: 'cin_movie_viewer=fixture-session', 'Content-Type': 'application/json' }, body,
    });
    const response = await handlers.POST(incoming, { params: Promise.resolve({ path: path.split('/') }) });
    assert.equal(response.status, status);
    assert.equal(response.headers.get('Set-Cookie'), null);
    assert.equal(upstream.mock.calls.at(-1).arguments[1].headers.get('Authorization'), null);
    assert.equal(upstream.mock.calls.at(-1).arguments[1].body, body);
    assert.equal((await request('GET', path)).status, 404);
    assert.equal((await request('POST', path, { origin: 'https://other.example.test' })).status, 403);
    assert.equal((await request('POST', path, { query: '?token=fixture' })).status, 400);
  }
  assert.equal((await request('POST', 'auth/password-recovery/extra')).status, 404);
  assert.equal(upstream.mock.callCount(), 2);
});

test('registration proxy forwards only the three POST operations without the viewer bearer', async t => {
  const upstream = t.mock.method(globalThis, 'fetch', async () => Response.json({ registrationId: 'fixture' }, {
    status: 429, headers: { 'Retry-After': '60' },
  }));
  const prefix = 'auth/registration';
  const challenge = prefix + '/12345678-1234-1234-1234-123456789012';
  for (const [path, body] of [[prefix, '{}'], [challenge + '/verify', '{"code":"123456"}'], [challenge + '/resend', undefined]]) {
    const incoming = new NextRequest(webOrigin + '/api/viewer/movie-details/' + path, {
      method: 'POST', headers: { origin: webOrigin, Cookie: 'cin_movie_viewer=fixture-session', 'Content-Type': 'application/json' }, body,
    });
    const response = await handlers.POST(incoming, { params: Promise.resolve({ path: path.split('/') }) });
    assert.equal(response.status, 429);
    assert.equal(response.headers.get('Retry-After'), '60');
    assert.equal(upstream.mock.calls.at(-1).arguments[1].headers.get('Authorization'), null);
  }
  assert.equal((await request('POST', challenge + '/delete')).status, 404);
  assert.equal((await request('GET', challenge + '/resend')).status, 404);
  assert.equal((await request('POST', prefix, { origin: 'https://other.example.test' })).status, 403);
  assert.equal(upstream.mock.callCount(), 3);
  const loopback = new NextRequest('http://localhost:3001/api/viewer/movie-details/' + prefix, {
    method: 'POST', headers: { host: '127.0.0.1:3001', origin: 'http://127.0.0.1:3001', 'Content-Type': 'application/json' },
    body: '{}',
  });
  assert.equal((await handlers.POST(loopback, { params: Promise.resolve({ path: prefix.split('/') }) })).status, 429);
  const emptyResend = new NextRequest(webOrigin + '/api/viewer/movie-details/' + challenge + '/resend', {
    method: 'POST', headers: { origin: webOrigin, 'Content-Length': '0' }, body: '',
  });
  assert.equal((await handlers.POST(emptyResend, { params: Promise.resolve({ path: (challenge + '/resend').split('/') }) })).status, 429);
});

test('checkout routes require a viewer cookie and reject unsupported operations', async t => {
  const upstream = t.mock.method(globalThis, 'fetch', async () => Response.json({ status: 'unverified' }));
  const order = 'me/subscription-orders/12345678-1234-1234-1234-123456789012';
  const verify = order + '/payment-attempts/12345678-1234-1234-1234-123456789013/verify';
  assert.equal((await request('POST', verify, { signedIn: false })).status, 401);
  assert.equal((await request('POST', verify, { query: '?status=delivered' })).status, 400);
  assert.equal((await request('POST', verify, { origin: 'https://other.example.org' })).status, 403);
  assert.equal((await request('GET', verify)).status, 404);
  assert.equal((await request('POST', order + '/payment-attempts')).status, 400);
  assert.equal(upstream.mock.callCount(), 0);
  assert.equal((await request('POST', verify)).status, 200);
  assert.equal(upstream.mock.calls[0].arguments[1].headers.get('Authorization'), 'Bearer fixture-session');
  const key = '12345678-1234-1234-1234-123456789014';
  const path = order + '/payment-attempts';
  const req = new NextRequest(webOrigin + '/api/viewer/movie-details/' + path, {
    method: 'POST', headers: { origin: webOrigin, Cookie: 'cin_movie_viewer=fixture-session', 'Idempotency-Key': key },
  });
  assert.equal((await handlers.POST(req, { params: Promise.resolve({ path: path.split('/') }) })).status, 200);
  assert.equal(upstream.mock.calls[1].arguments[1].headers.get('Idempotency-Key'), key);
});

test('allows only the declared account panel operations', async t => {
  const upstream = t.mock.method(globalThis, 'fetch', async () => Response.json({ items: [] }));
  for (const [method, path, status] of [
    ['GET', 'subscription-plans', 200], ['GET', 'me/support/tickets', 200],
    ['GET', 'me/content-requests', 404], ['DELETE', 'me/support/tickets', 404],
    ['POST', 'subscription-plans', 404],
  ]) assert.equal((await request(method, path)).status, status);
  assert.equal(upstream.mock.calls[0].arguments[1].headers.get('Authorization'), null);
  assert.equal(upstream.mock.calls[1].arguments[1].headers.get('Authorization'), 'Bearer fixture-session');
  for (const path of ['me/content-requests', 'me/support/tickets']) {
    assert.equal((await request('POST', path, { origin: 'https://other.example.test' })).status, 403);
    const body = JSON.stringify(path.endsWith('/tickets') ? { body: 'Support request' } : { title: 'Dune', kind: 'movie' });
    const incoming = new NextRequest(webOrigin + '/api/viewer/movie-details/' + path,
      { method: 'POST', headers: { origin: webOrigin, 'Content-Type': 'application/json', Cookie: 'cin_movie_viewer=fixture-session' }, body });
    assert.equal((await handlers.POST(incoming, { params: Promise.resolve({ path: path.split('/') }) })).status, 200);
    assert.equal(upstream.mock.calls.at(-1).arguments[1].body, body);
  }
});

function request(method, path, { origin = webOrigin, signedIn = true, query = '' } = {}) {
  const headers = new Headers({ origin });
  if (signedIn) headers.set('Cookie', 'cin_movie_viewer=fixture-session');
  const incoming = new NextRequest(webOrigin + '/api/viewer/movie-details/' + path + query, { method, headers });
  return handlers[method](incoming, { params: Promise.resolve({ path: path.split('/') }) });
}

test('forwards only the intended reaction operations with the viewer session', async t => {
  const operations = [
    ['PUT', item + '/dislike', 204],
    ['DELETE', item + '/dislike', 204],
    ['GET', item + '/interactions/me', 200],
    ['PUT', item + '/like', 204],
    ['DELETE', item + '/like', 204],
    ['GET', item + '/interactions', 200],
  ];
  const upstream = t.mock.method(globalThis, 'fetch', async (_target, options) => options.method === 'GET'
    ? Response.json({ contentLikeCount: 0, contentDislikeCount: 1 })
    : new Response(null, { status: 204 }));

  for (const [method, path, status] of operations) {
    const response = await request(method, path);
    assert.equal(response.status, status);
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
    assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
  }
  assert.deepEqual(upstream.mock.calls.map(({ arguments: [target, init] }) => [
    init.method, target.pathname, init.headers.get('Authorization'), init.cache, init.redirect,
  ]), operations.map(([method, path]) => [method, '/' + path, 'Bearer fixture-session', 'no-store', 'error']));
});

test('rejects unsupported methods and paths before contacting the API', async t => {
  const upstream = t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('Rejected requests must not reach the API.');
  });
  const rejected = [
    ['GET', item + '/dislike'],
    ['POST', item + '/dislike'],
    ['PUT', item + '/interactions/me'],
    ['POST', item + '/interactions/me'],
    ['DELETE', item + '/interactions/me'],
    ['GET', item + '/interactions/other'],
    ['GET', item + '/interactions/me/extra'],
    ['DELETE', item + '/dislike/extra'],
    ['PUT', item + '/rating'],
    ['GET', 'admin/catalog/items'],
    ['PUT', 'catalog/items/invalid-id/dislike'],
  ];
  for (const [method, path] of rejected) {
    assert.equal((await request(method, path)).status, 404, method + ' ' + path);
  }
  assert.equal(upstream.mock.callCount(), 0);
});

test('preserves origin and query checks and does not fabricate a guest session', async t => {
  const upstream = t.mock.method(globalThis, 'fetch', async () => Response.json({}, { status: 401 }));

  for (const method of ['PUT', 'DELETE']) {
    assert.equal((await request(method, item + '/dislike', { origin: 'https://other.example.test' })).status, 403);
  }
  assert.equal((await request('GET', item + '/interactions/me', { query: '?accountId=someone-else' })).status, 400);
  assert.equal((await request('PUT', item + '/dislike', { query: '?reaction=like' })).status, 400);
  assert.equal(upstream.mock.callCount(), 0);

  for (const [method, path] of [
    ['PUT', item + '/dislike'],
    ['DELETE', item + '/dislike'],
    ['GET', item + '/interactions/me'],
  ]) {
    const response = await request(method, path, { signedIn: false });
    assert.equal(response.status, 401);
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
    assert.match(response.headers.get('Set-Cookie'), /cin_movie_viewer=;.*Max-Age=0/i);
  }
  assert.equal(upstream.mock.callCount(), 3);
  for (const { arguments: [, init] } of upstream.mock.calls) assert.equal(init.headers.has('Authorization'), false);
});
