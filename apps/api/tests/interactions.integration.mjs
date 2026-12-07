import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createApp } from '../dist/app.js';
import { disconnectDatabase, getDatabase } from '../dist/database.js';
import { startHttpServer } from '../dist/server.js';

test('Content interactions on isolated PostgreSQL', { timeout: 45000 }, async t => {
  const url = URL.parse(process.env.TEST_DATABASE_URL ?? '');
  assert.ok(url && ['postgres:', 'postgresql:'].includes(url.protocol) && url.hostname === '127.0.0.1' && url.port === '55433'
    && url.username === 'cin_plus_test' && url.pathname === '/cin_plus_test' && !url.search && !url.hash);
  const db = getDatabase(url.href);
  const [identity] = await db.$queryRaw`SELECT current_database() AS db, current_user AS role`;
  assert.deepEqual(identity, { db: 'cin_plus_test', role: 'cin_plus_test' });

  const items = [];
  const seasons = [];
  const adminId = randomUUID();
  const users = [randomUUID(), randomUUID()];
  let shutdown;
  t.after(async () => {
    try {
      await db.rating.deleteMany({ where: { account_id: { in: users } } });
      await db.favorite.deleteMany({ where: { account_id: { in: users } } });
      await db.contentLike.deleteMany({ where: { account_id: { in: users } } });
      await db.urlRecord.deleteMany({ where: { OR: [{ catalog_item_id: { in: items } }, { season_id: { in: seasons } }] } });
      await db.trailer.deleteMany({ where: { catalog_item_id: { in: items } } });
      await db.playableItem.deleteMany({ where: { catalog_item_id: { in: items } } });
      await db.season.deleteMany({ where: { id: { in: seasons } } });
      await db.seriesDetail.deleteMany({ where: { catalog_item_id: { in: items } } });
      await db.catalogItem.deleteMany({ where: { id: { in: items } } });
      await db.authSession.deleteMany({ where: { OR: [{ admin_id: adminId }, { user_id: { in: users } }] } });
      await db.userAccount.deleteMany({ where: { id: { in: users } } });
      await db.adminAccount.deleteMany({ where: { id: adminId } });
    } finally {
      if (shutdown) await shutdown();
      else await disconnectDatabase();
    }
  });

  async function session(owner, domain) {
    const token = randomBytes(32).toString('base64url');
    await db.authSession.create({ data: {
      id: randomUUID(), domain, ...(domain === 'admin' ? { admin_id: owner } : { user_id: owner }),
      token_digest: createHash('sha256').update(token).digest(),
      created_at: new Date(), expires_at: new Date(Date.now() + 120000),
    } });
    return token;
  }
  await db.adminAccount.create({ data: { id: adminId, username_key: 'interaction-fixture', password_hash: 'fixture' } });
  const admin = await session(adminId, 'admin');
  const mobilePrefix = String(parseInt(users[0].slice(0, 7), 16) % 1000000).padStart(6, '0');
  const tokens = [];
  for (const [index, id] of users.entries()) {
    await db.userAccount.create({ data: {
      id, username_key: 'interaction-' + id, registered_email_key: id + '@example.test',
      mobile_key: '+98910' + mobilePrefix + index, mobile_verified_at: new Date(), password_hash: 'fixture', status: 'active',
    } });
    tokens.push(await session(id, 'user'));
  }
  const [user, other] = tokens;
  const app = createApp(undefined, undefined, undefined, { hasHealthyHls: async () => true });
  const http = await startHttpServer('127.0.0.1', 0, app, disconnectDatabase);
  shutdown = http.shutdown;
  const base = 'http://127.0.0.1:' + http.server.address().port;
  async function call(path, method = 'GET', token, body) {
    const response = await fetch(base + path, { method, signal: AbortSignal.timeout(10000), headers: {
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, cache: response.headers.get('cache-control'),
      body: response.headers.get('content-type')?.includes('application/json') ? await response.json() : null };
  }
  const itemAdmin = (id, action) => '/admin/catalog/items/' + id + '/' + action;
  async function createItem(kind, published = true) {
    const result = await call('/admin/catalog/' + kind, 'POST', admin, {
      title: 'Interaction fixture', slug: randomUUID(), ...(kind === 'movies' ? { access: 'free' } : {}),
    });
    assert.equal(result.status, 201);
    items.push(result.body.id);
    if (published) assert.equal((await call(itemAdmin(result.body.id, 'publish'), 'POST', admin)).status, 204);
    return result.body.id;
  }
  const movie = await createItem('movies');
  const series = await createItem('series');
  const draft = await createItem('movies', false);
  const season = (await call('/admin/catalog/series/' + series + '/seasons', 'POST', admin, { slug: 's', seasonNumber: 1 })).body.id;
  seasons.push(season);
  assert.equal((await call('/admin/catalog/seasons/' + season + '/publish', 'POST', admin)).status, 204);
  const episode = (await call('/admin/catalog/seasons/' + season + '/episodes', 'POST', admin,
    { title: 'Episode', slug: 'e', access: 'free', episodeNumber: 1 })).body.id;
  items.push(episode);
  assert.equal((await call(itemAdmin(episode, 'publish'), 'POST', admin)).status, 204);
  const trailerKey = randomUUID();
  assert.equal((await call(itemAdmin(movie, 'trailer'), 'PUT', admin, { mediaKey: trailerKey })).status, 204);

  const favorite = id => '/me/favorites/' + id;
  const like = id => '/catalog/items/' + id + '/like';
  const stats = id => '/catalog/items/' + id + '/interactions';

  await t.test('requires a user session and uses only its owner', async () => {
    for (const token of [undefined, admin]) {
      assert.equal((await call('/me/favorites', 'GET', token)).status, 401);
      for (const path of [favorite(movie), like(movie)]) assert.equal((await call(path, 'PUT', token)).status, 401);
    }
    assert.equal((await call(favorite(movie) + '?accountId=' + users[1], 'PUT', user)).status, 400);
    assert.equal((await call(like(movie), 'PUT', user, { accountId: users[1] })).status, 400);
    assert.equal((await call(favorite(movie), 'PUT', user)).status, 204);
    const privateList = await call('/me/favorites', 'GET', user);
    assert.equal(privateList.cache, 'no-store');
    assert.deepEqual(privateList.body.items.map(row => row.id), [movie]);
    assert.deepEqual((await call('/me/favorites', 'GET', other)).body.items, []);
  });

  await t.test('add and remove are idempotent and safe under concurrent writes', async () => {
    for (const [path, delegate] of [[favorite(movie), db.favorite], [like(movie), db.contentLike]]) {
      const key = { account_id: users[0], catalog_item_id: movie };
      const put = () => call(path, 'PUT', user);
      const remove = () => call(path, 'DELETE', user);
      assert.deepEqual((await Promise.all([put(), put(), put()])).map(r => r.status), [204, 204, 204]);
      assert.equal(await delegate.count({ where: key }), 1);
      assert.deepEqual((await Promise.all([put(), remove()])).map(r => r.status), [204, 204]);
      assert.ok(await delegate.count({ where: key }) <= 1);
      assert.deepEqual((await Promise.all([remove(), remove()])).map(r => r.status), [204, 204]);
      assert.equal(await delegate.count({ where: key }), 0);
    }
    assert.equal((await call(like(series), 'PUT', user)).status, 204);
    assert.equal((await call(like(series), 'PUT', other)).status, 204);
    assert.equal((await call(stats(series))).body.contentLikeCount, 2);
    assert.equal((await call(stats(movie))).body.contentLikeCount, 0);
  });

  await t.test('rejects other kinds and hidden works and preserves soft-deleted records', async () => {
    for (const id of [season, episode, trailerKey, draft]) {
      for (const path of [favorite(id), like(id)]) {
        for (const method of ['PUT', 'DELETE']) assert.equal((await call(path, method, user)).status, 404);
      }
      assert.equal((await call(stats(id))).status, 404);
    }
    assert.equal((await call(favorite(series), 'PUT', user)).status, 204);
    for (const [hide, show] of [['unpublish', 'publish'], ['delete', 'restore']]) {
      assert.equal((await call(itemAdmin(series, hide), 'POST', admin)).status, 204);
      assert.equal((await call(stats(series))).status, 404);
      assert.equal((await call(like(series), 'DELETE', user)).status, 404);
      assert.deepEqual((await call('/me/favorites', 'GET', user)).body.items, []);
      assert.equal(await db.favorite.count({ where: { account_id: users[0], catalog_item_id: series } }), 1);
      assert.equal(await db.contentLike.count({ where: { catalog_item_id: series } }), 2);
      assert.equal((await call(itemAdmin(series, show), 'POST', admin)).status, 204);
    }
    assert.equal((await call(stats(series))).body.contentLikeCount, 2);
  });

  await t.test('UUID paging survives removal of the previous cursor item', async () => {
    const another = await createItem('series');
    for (const id of [movie, another]) assert.equal((await call(favorite(id), 'PUT', user)).status, 204);
    const expected = [movie, series, another].sort();
    const first = (await call('/me/favorites?limit=1', 'GET', user)).body;
    assert.equal(first.items[0].id, expected[0]);
    assert.equal(first.nextCursor, expected[0]);
    assert.equal((await call(favorite(first.nextCursor), 'DELETE', user)).status, 204);
    const next = (await call('/me/favorites?limit=2&after=' + first.nextCursor, 'GET', user)).body;
    assert.deepEqual(next.items.map(row => row.id), expected.slice(1));
    assert.equal(next.nextCursor, null);
  });

  await t.test('database enforces uniqueness, actor ownership and target kind', async () => {
    for (const delegate of [db.favorite, db.contentLike]) {
      const data = { account_id: users[1], catalog_item_id: movie, catalog_kind: 'movie' };
      await delegate.create({ data });
      await assert.rejects(delegate.create({ data }), { code: 'P2002' });
      await assert.rejects(delegate.create({ data: { ...data, account_id: randomUUID() } }), { code: 'P2003' });
      await assert.rejects(delegate.create({ data: { ...data, catalog_item_id: episode } }), { code: 'P2003' });
    }
    for (const table of ['Favorite', 'ContentLike']) {
      const insert = table === 'Favorite'
        ? db.$executeRaw`INSERT INTO "Favorite" (account_id,catalog_item_id,catalog_kind) VALUES (${users[0]}::uuid,${episode}::uuid,'episode')`
        : db.$executeRaw`INSERT INTO "ContentLike" (account_id,catalog_item_id,catalog_kind) VALUES (${users[0]}::uuid,${episode}::uuid,'episode')`;
      await assert.rejects(insert, /catalog_kind_check/);
    }
  });

  const rating = id => '/catalog/items/' + id + '/rating';

  await t.test('validates rating input, authenticates writes and exposes empty public statistics', async () => {
    assert.deepEqual((await call(stats(movie))).body, { contentLikeCount: 1, ratingAverage: null, ratingCount: 0 });
    for (const token of [undefined, admin]) assert.equal((await call(rating(movie), 'PUT', token, { score: 3 })).status, 401);
    for (const body of [undefined, null, {}, { score: 0 }, { score: 5 }, { score: -1 }, { score: 2.5 }, { score: '2' },
      { score: 3, accountId: users[1] }]) assert.equal((await call(rating(movie), 'PUT', user, body)).status, 400);
    assert.equal((await call(rating(movie) + '?userId=' + users[1], 'PUT', user, { score: 3 })).status, 400);
    const malformed = await fetch(base + rating(movie), { method: 'PUT', headers: {
      Authorization: 'Bearer ' + user, 'Content-Type': 'application/json',
    }, body: '{"score":', signal: AbortSignal.timeout(10000) });
    assert.equal(malformed.status, 400);
    assert.equal(await db.rating.count({ where: { catalog_item_id: movie } }), 0);
  });

  await t.test('stores one current editable rating and calculates a fractional average', async () => {
    const key = { account_id_catalog_item_id: { account_id: users[0], catalog_item_id: movie } };
    let original;
    for (const score of [1, 2, 3, 4]) {
      assert.equal((await call(rating(movie), 'PUT', user, { score })).status, 204);
      const row = await db.rating.findUniqueOrThrow({ where: key });
      original ??= row.created_at;
      assert.deepEqual(row.created_at, original);
      assert.equal(row.score, score);
      assert.deepEqual((await call(stats(movie))).body, { contentLikeCount: 1, ratingAverage: score, ratingCount: 1 });
    }
    const before = await db.rating.findUniqueOrThrow({ where: key });
    assert.equal((await call(rating(movie), 'PUT', user, { score: 4 })).status, 204);
    assert.deepEqual(await db.rating.findUniqueOrThrow({ where: key }), before);
    assert.equal((await call(rating(movie), 'PUT', other, { score: 3 })).status, 204);
    assert.deepEqual((await call(stats(movie))).body, { contentLikeCount: 1, ratingAverage: 3.5, ratingCount: 2 });
  });

  await t.test('concurrent writes keep one rating per user on a supported series', async () => {
    const path = rating(series);
    const results = await Promise.all([[user, 1], [user, 4], [other, 2], [other, 3]].map(([token, score]) => call(path, 'PUT', token, { score })));
    assert.deepEqual(results.map(result => result.status), [204, 204, 204, 204]);
    const rows = await db.rating.findMany({ where: { catalog_item_id: series } });
    assert.deepEqual(rows.map(row => row.account_id).sort(), [...users].sort());
    const aggregate = (await call(stats(series))).body;
    assert.equal(aggregate.ratingCount, 2);
    assert.equal(aggregate.ratingAverage, rows.reduce((sum, row) => sum + row.score, 0) / 2);
  });

  await t.test('rating rejects unsupported and hidden targets without erasing previous ratings', async () => {
    for (const id of [draft, season, episode, trailerKey]) {
      assert.equal((await call(rating(id), 'PUT', user, { score: 3 })).status, 404);
      assert.equal((await call(stats(id))).status, 404);
    }
    for (const [hide, show] of [['unpublish', 'publish'], ['delete', 'restore']]) {
      assert.equal((await call(itemAdmin(movie, hide), 'POST', admin)).status, 204);
      assert.equal((await call(rating(movie), 'PUT', other, { score: 1 })).status, 404);
      assert.equal((await call(stats(movie))).status, 404);
      assert.equal(await db.rating.count({ where: { catalog_item_id: movie } }), 2);
      assert.equal((await call(itemAdmin(movie, show), 'POST', admin)).status, 204);
    }
    assert.equal((await call(stats(movie))).body.ratingAverage, 3.5);
  });

  await t.test('PostgreSQL independently checks rating ownership, uniqueness, score and content type', async () => {
    const ratingData = { account_id: users[0], catalog_item_id: movie, catalog_kind: 'movie', score: 1 };
    await assert.rejects(db.rating.create({ data: ratingData }), { code: 'P2002' });
    await assert.rejects(db.rating.create({ data: { ...ratingData, account_id: randomUUID() } }), { code: 'P2003' });
    await assert.rejects(db.rating.create({ data: { ...ratingData, catalog_item_id: episode } }), { code: 'P2003' });
    await assert.rejects(db.$executeRaw`INSERT INTO "Rating" (account_id,catalog_item_id,catalog_kind,score)
      VALUES (${users[0]}::uuid,${episode}::uuid,'episode',1)`, /Rating_catalog_kind_check/);
    await assert.rejects(db.$executeRaw`UPDATE "Rating" SET score = 5
      WHERE account_id = ${users[0]}::uuid AND catalog_item_id = ${movie}::uuid`, /Rating_score_check/);
  });
});
