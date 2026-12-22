import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createApp } from '../src/app.ts';
import { disconnectDatabase, getDatabase } from '../src/database.ts';
import { startHttpServer } from '../src/server.ts';

test('collection API on isolated PostgreSQL', { timeout: 30_000 }, async t => {
  const url = URL.parse(process.env.TEST_DATABASE_URL ?? '');
  assert.ok(url && ['postgres:', 'postgresql:'].includes(url.protocol) && url.hostname === '127.0.0.1'
    && url.port === '55433' && url.username === 'cin_plus_test' && url.pathname === '/cin_plus_test'
    && !url.search && !url.hash, 'Requires the isolated Compose test database');
  const db = getDatabase(process.env.TEST_DATABASE_URL);
  const [target] = await db.$queryRaw`SELECT current_database() AS db, current_user AS role,
    to_regclass('public."Collection"') IS NOT NULL AND to_regclass('public."CollectionItem"') IS NOT NULL AS ready`;
  if (target.db !== 'cin_plus_test' || target.role !== 'cin_plus_test' || !target.ready) {
    await disconnectDatabase();
    assert.deepEqual(target, { db: 'cin_plus_test', role: 'cin_plus_test', ready: true }, 'Run only with pre-existing collection tables on the isolated test database');
  }
  const fixture = randomUUID();
  const token = randomBytes(32).toString('base64url');
  const ids = [];
  let server;
  t.after(async () => {
    try {
      await db.collection.deleteMany({ where: { slug: fixture } });
      await db.urlRecord.deleteMany({ where: { catalog_item_id: { in: ids } } });
      await db.playableItem.deleteMany({ where: { catalog_item_id: { in: ids } } });
      await db.seriesDetail.deleteMany({ where: { catalog_item_id: { in: ids } } });
      await db.catalogItem.deleteMany({ where: { id: { in: ids } } });
      await db.authSession.deleteMany({ where: { admin_id: fixture } });
      await db.adminAccount.deleteMany({ where: { id: fixture } });
    } finally {
      if (server) await server.shutdown();
      else await disconnectDatabase();
    }
  });
  await db.adminAccount.create({ data: { id: fixture, username_key: 'collection-' + fixture, password_hash: 'fixture' } });
  await db.authSession.create({ data: {
    id: randomUUID(), admin_id: fixture, domain: 'admin', token_digest: createHash('sha256').update(token).digest(),
    created_at: new Date(), expires_at: new Date(Date.now() + 300_000),
  } });
  server = await startHttpServer('127.0.0.1', 0, createApp(), disconnectDatabase);
  const origin = 'http://127.0.0.1:' + server.server.address().port;
  async function call(path, method = 'GET', body, authorized = true) {
    const response = await fetch(origin + path, { method, signal: AbortSignal.timeout(6000),
      headers: { ...(authorized ? { Authorization: 'Bearer ' + token } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: response.headers.get('content-type')?.includes('application/json') ? await response.json() : null };
  }
  const admin = '/admin/catalog';
  const path = admin + '/collections';
  const publicPath = '/catalog/collections/' + fixture;
  async function item(kind, suffix, publish = true) {
    const response = await call(admin + '/' + kind, 'POST', { slug: fixture + '-' + suffix, title: suffix,
      ...(kind === 'movies' ? { access: 'free' } : {}) });
    assert.equal(response.status, 201);
    ids.push(response.data.id);
    if (publish) assert.equal((await call(admin + '/items/' + response.data.id + '/publish', 'POST')).status, 204);
    return response.data.id;
  }
  assert.equal((await call(path, 'GET', undefined, false)).status, 401);
  assert.equal((await call(path, 'POST', { slug: 'bad slug', title: 'Invalid' })).status, 400);
  const created = await call(path, 'POST', { slug: fixture, title: 'Fixture' });
  assert.equal(created.status, 201);
  assert.equal((await call(path, 'POST', { slug: fixture, title: 'Duplicate' })).status, 409);
  const detail = path + '/' + created.data.id;
  assert.equal((await call(publicPath, 'GET', undefined, false)).status, 404);
  assert.ok((await call(path)).data.collections.some(row => row.id === created.data.id));
  assert.equal((await call(detail, 'PATCH', { revision: 0, title: 'Edited' })).data.title, 'Edited');
  const movie = await item('movies', 'movie');
  const series = await item('series', 'series');
  const draft = await item('movies', 'draft', false);
  assert.equal((await call(detail + '/items', 'PUT', { revision: 1, itemIds: [movie, movie] })).status, 400);
  assert.equal((await call(detail + '/items', 'PUT', { revision: 1, itemIds: [draft] })).status, 400);
  assert.equal((await call(detail)).data.revision, 1);
  const race = await Promise.all([
    call(detail + '/items', 'PUT', { revision: 1, itemIds: [movie] }),
    call(detail + '/items', 'PUT', { revision: 1, itemIds: [series] }),
  ]);
  assert.deepEqual(race.map(result => result.status).sort(), [200, 409]);
  const ordered = await call(detail + '/items', 'PUT', { revision: 2, itemIds: [series, movie] });
  assert.deepEqual(ordered.data.itemIds, [series, movie]);
  assert.equal((await call(detail + '/publish', 'POST', { revision: 3 })).status, 200);
  const first = await call(publicPath + '?limit=1', 'GET', undefined, false);
  assert.equal(first.data.total, 2);
  assert.deepEqual(first.data.items.map(({ id, access, path }) => [id, access, path]), [[series, null, '/catalog/series/' + fixture + '-series']]);
  const second = await call(publicPath + '?limit=1&offset=1', 'GET', undefined, false);
  assert.deepEqual(second.data.items.map(({ id, access }) => [id, access]), [[movie, 'free']]);
  assert.equal((await call(publicPath + '?limit=101')).status, 400);
  assert.equal((await call(admin + '/items/' + series + '/unpublish', 'POST')).status, 204);
  const filtered = await call(publicPath + '?limit=1');
  assert.equal(filtered.data.total, 1);
  assert.equal(filtered.data.items[0].id, movie);
  assert.deepEqual((await call(detail + '/items', 'PUT', { revision: 4, itemIds: [] })).data.itemIds, []);
  assert.equal((await call(detail + '/unpublish', 'POST', { revision: 5 })).status, 200);
  assert.equal((await call(publicPath, 'GET', undefined, false)).status, 404);
});
