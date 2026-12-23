import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createApp } from '../src/app.ts';
import { disconnectDatabase, getDatabase } from '../src/database.ts';
import { findUserSession } from '../src/user-auth/service.ts';
import { asUser } from '../src/interactions/service.ts';
import { changeCommentLike } from '../src/interactions/comments.ts';
import { startHttpServer } from '../src/server.ts';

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
      await db.commentLike.deleteMany({ where: { account_id: { in: users } } });
      await db.commentModeration.deleteMany({ where: { comment: { catalog_item_id: { in: items } } } });
      await db.comment.deleteMany({ where: { catalog_item_id: { in: items }, parent_id: { not: null } } });
      await db.comment.deleteMany({ where: { catalog_item_id: { in: items } } });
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
  const app = createApp();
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
  const dislike = id => '/catalog/items/' + id + '/dislike';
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

  await t.test('switches reactions, ignores stale deletes and keeps viewer selection private', async () => {
    const mine = stats(movie) + '/me';
    const key = { account_id: users[0], catalog_item_id: movie };
    async function check(contentLikeCount, contentDislikeCount, viewerReaction) {
      const counts = { contentLikeCount, contentDislikeCount };
      assert.deepEqual((await call(stats(movie))).body, { ...counts, ratingAverage: null, ratingCount: 0 });
      assert.deepEqual((await call(stats(movie), 'GET', user)).body, { ...counts, ratingAverage: null, ratingCount: 0 });
      const viewer = await call(mine, 'GET', user);
      assert.equal(viewer.cache, 'no-store');
      assert.deepEqual(viewer.body, { ...counts, viewerReaction });
      assert.deepEqual((await call(mine, 'GET', other)).body, { ...counts, viewerReaction: null });
    }

    await check(0, 0, null);
    for (const token of [undefined, admin]) {
      assert.equal((await call(mine, 'GET', token)).status, 401);
      for (const method of ['PUT', 'DELETE']) assert.equal((await call(dislike(movie), method, token)).status, 401);
    }
    // A row inserted without a reaction models a legacy Like and exercises the database default.
    await db.$executeRaw`INSERT INTO "ContentLike" (account_id, catalog_item_id, catalog_kind)
      VALUES (${users[0]}::uuid, ${movie}::uuid, 'movie')`;
    await check(1, 0, 'like');
    for (const [path, stale, counts] of [[dislike(movie), like(movie), [0, 1, 'dislike']],
      [like(movie), dislike(movie), [1, 0, 'like']]]) {
      const duplicate = await Promise.all([call(path, 'PUT', user), call(path, 'PUT', user)]);
      assert.deepEqual(duplicate.map(response => response.status), [204, 204]);
      assert.equal((await call(stale, 'DELETE', user)).status, 204);
      await check(...counts);
    }
    assert.equal((await call(like(movie), 'DELETE', user)).status, 204);
    await check(0, 0, null);
    assert.equal((await call(dislike(movie), 'PUT', user)).status, 204);
    assert.equal((await call(dislike(movie), 'DELETE', user)).status, 204);
    await check(0, 0, null);

    const concurrent = await Promise.all([call(like(movie), 'PUT', user), call(dislike(movie), 'PUT', user)]);
    assert.deepEqual(concurrent.map(response => response.status), [204, 204]);
    const rows = await db.contentLike.findMany({ where: key });
    assert.equal(rows.length, 1);
    await check(rows[0].reaction === 'like' ? 1 : 0, rows[0].reaction === 'dislike' ? 1 : 0, rows[0].reaction);
    for (const path of [like(movie), dislike(movie)]) assert.equal((await call(path, 'DELETE', user)).status, 204);
    await check(0, 0, null);
  });

  await t.test('rejects other kinds and hidden works and preserves soft-deleted records', async () => {
    for (const id of [season, episode, trailerKey, draft]) {
      for (const path of [favorite(id), like(id), dislike(id)]) {
        for (const method of ['PUT', 'DELETE']) assert.equal((await call(path, method, user)).status, 404);
      }
      assert.equal((await call(stats(id))).status, 404);
      assert.equal((await call(stats(id) + '/me', 'GET', user)).status, 404);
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
    assert.deepEqual((await call(stats(movie))).body, { contentLikeCount: 1, contentDislikeCount: 0, ratingAverage: null, ratingCount: 0 });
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
      assert.deepEqual((await call(stats(movie))).body, { contentLikeCount: 1, contentDislikeCount: 0, ratingAverage: score, ratingCount: 1 });
    }
    const before = await db.rating.findUniqueOrThrow({ where: key });
    assert.equal((await call(rating(movie), 'PUT', user, { score: 4 })).status, 204);
    assert.deepEqual(await db.rating.findUniqueOrThrow({ where: key }), before);
    assert.equal((await call(rating(movie), 'PUT', other, { score: 3 })).status, 204);
    assert.deepEqual((await call(stats(movie))).body, { contentLikeCount: 1, contentDislikeCount: 0, ratingAverage: 3.5, ratingCount: 2 });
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

  const comments = item => '/catalog/items/' + item + '/comments';
  const addComment = (item, token, body, parentId) => call(comments(item), 'POST', token, { body, parentId });
  const moderate = (id, status, token = admin) => call('/admin/comments/' + id + '/moderation', 'PATCH', token, { status });
  const deleteComment = (item, id, token = user) => call(comments(item) + '/' + id, 'DELETE', token);

  await t.test('moderates comments and replies, hides children with their parent and keeps audit events', async () => {
    for (const token of [undefined, admin]) assert.equal((await addComment(movie, token, 'body')).status, 401);
    assert.equal((await call('/admin/comments', 'GET', user)).status, 401);
    assert.equal((await call(comments(movie), 'POST', user, { body: 'spoof', accountId: users[1] })).status, 400);
    for (const id of [season, episode, trailerKey, draft]) {
      assert.equal((await addComment(id, user, 'body')).status, 404);
      assert.equal((await call(comments(id))).status, 404);
    }
    const created = await addComment(movie, user, ' root ');
    assert.equal(created.status, 201);
    const id = created.body.id;
    assert.equal(created.body.moderation_status, 'pending');
    assert.deepEqual((await call(comments(movie))).body, { items: [], nextCursor: null, commentCount: 0 });
    assert.equal((await addComment(movie, other, 'reply', id)).status, 404);
    assert.equal((await moderate(id, 'approved', user)).status, 401);
    assert.equal((await moderate(id, 'pending')).status, 400);
    assert.equal((await moderate(id, 'approved')).status, 204);
    assert.equal((await moderate(id, 'approved')).status, 204);
    assert.equal((await addComment(series, other, 'cross-item', id)).status, 404);
    assert.equal((await deleteComment(movie, id, other)).status, 404);
    const reply = await addComment(movie, other, 'child', id);
    assert.equal(reply.status, 201);
    const replyId = reply.body.id;
    assert.deepEqual((await call(comments(movie))).body.items[0].replies, []);
    assert.equal((await moderate(replyId, 'approved')).status, 204);
    assert.equal((await addComment(movie, user, 'nested', replyId)).status, 404);
    const visible = (await call(comments(movie))).body;
    assert.equal(visible.commentCount, 2);
    assert.equal(visible.items[0].body, 'root');
    assert.deepEqual(visible.items[0].replies.map(row => row.id), [replyId]);
    assert.equal(visible.items[0].account_id, undefined);
    assert.equal(visible.items[0].moderation_status, undefined);
    await assert.rejects(db.$executeRaw`INSERT INTO "Comment" (id,account_id,catalog_item_id,catalog_kind,parent_id,body)
      VALUES (${randomUUID()}::uuid,${users[0]}::uuid,${movie}::uuid,'movie',${replyId}::uuid,'invalid')`, /Comment parent must be a top-level comment/);
    await assert.rejects(db.$executeRaw`INSERT INTO "Comment" (id,account_id,catalog_item_id,catalog_kind,body)
      VALUES (${randomUUID()}::uuid,${users[0]}::uuid,${episode}::uuid,'episode','invalid')`, /Comment_kind_check/);

    assert.equal((await moderate(id, 'rejected')).status, 204);
    assert.equal((await call(comments(movie))).body.commentCount, 0);
    assert.equal((await moderate(id, 'approved')).status, 204);
    assert.equal((await deleteComment(movie, id)).status, 204);
    assert.equal((await call(comments(movie))).body.commentCount, 0);
    assert.equal((await moderate(id, 'approved')).status, 409);
    const audit = (await call('/admin/comments', 'GET', admin)).body.items.find(row => row.id === id);
    assert.ok(audit.deleted_at);
    assert.deepEqual(audit.moderationEvents.map(row => [row.previous, row.decision, row.admin_id]), [
      ['pending', 'approved', adminId], ['approved', 'rejected', adminId], ['rejected', 'approved', adminId],
    ]);
    assert.equal(await db.comment.count({ where: { parent_id: id } }), 1);
  });

  await t.test('paginates five roots with tied timestamps while grouping approved replies', async () => {
    const roots = [];
    for (let index = 0; index < 7; index++) {
      const created = await addComment(series, user, 'root ' + index);
      assert.equal(created.status, 201);
      roots.push(created.body.id);
      assert.equal((await moderate(created.body.id, 'approved')).status, 204);
    }
    const timestamp = new Date('2026-01-01T00:00:00.125Z');
    await db.comment.updateMany({ where: { id: { in: roots } }, data: { created_at: timestamp } });
    roots.sort().reverse();
    const reply = await addComment(series, other, 'newer reply', roots[0]);
    assert.equal((await moderate(reply.body.id, 'approved')).status, 204);
    assert.equal((await addComment(series, other, 'pending reply', roots[0])).status, 201);
    const first = (await call(comments(series))).body;
    assert.deepEqual(first.items.map(row => row.id), roots.slice(0, 5));
    assert.deepEqual(first.items[0].replies.map(row => row.id), [reply.body.id]);
    assert.equal(first.commentCount, 8);
    const second = (await call(comments(series) + '?after=' + encodeURIComponent(first.nextCursor))).body;
    assert.deepEqual(second.items.map(row => row.id), roots.slice(5));
    assert.equal(second.nextCursor, null);
    assert.equal(second.commentCount, 8);
    assert.equal((await call(comments(series) + '?after=bad')).status, 400);
    assert.equal((await call(itemAdmin(series, 'delete'), 'POST', admin)).status, 204);
    assert.equal((await call(comments(series))).status, 404);
    assert.equal((await moderate(roots[0], 'rejected')).status, 404);
    assert.equal(await db.comment.count({ where: { catalog_item_id: series } }), 9);
    assert.equal((await call(itemAdmin(series, 'restore'), 'POST', admin)).status, 204);
    assert.equal((await call(comments(series))).body.commentCount, 8);
  });

  await t.test('serializes reply creation with parent moderation and author deletion', async () => {
    const target = await createItem('movies');
    for (const hide of [id => moderate(id, 'rejected'), id => deleteComment(target, id)]) {
      const root = (await addComment(target, user, 'race')).body.id;
      assert.equal((await moderate(root, 'approved')).status, 204);
      const [reply, transition] = await Promise.all([addComment(target, other, 'racing', root), hide(root)]);
      assert.equal(transition.status, 204);
      assert.ok([201, 404].includes(reply.status));
      if (reply.status === 201) assert.equal((await moderate(reply.body.id, 'approved')).status, 204);
      assert.equal((await call(comments(target))).body.commentCount, 0);
      assert.equal((await addComment(target, other, 'too late', root)).status, 404);
    }
  });

  const commentLike = (item, id) => comments(item) + '/' + id + '/like';

  await t.test('comment likes are private writes with idempotent removal and public active counts', async () => {
    const item = await createItem('movies');
    const root = (await addComment(item, user, 'a liked root')).body.id;
    const path = commentLike(item, root);
    assert.equal((await call(path, 'PUT', other)).status, 404);
    assert.equal((await moderate(root, 'approved')).status, 204);
    for (const token of [undefined, admin]) {
      for (const method of ['PUT', 'DELETE']) assert.equal((await call(path, method, token)).status, 401);
    }
    assert.equal((await call(path, 'PUT', user)).status, 409);
    assert.equal((await call(path, 'PUT', other, { accountId: users[0] })).status, 400);
    assert.equal((await call(path + '?accountId=' + users[0], 'PUT', other)).status, 400);
    assert.equal((await call(commentLike(series, root), 'PUT', other)).status, 404);
    assert.equal((await call(path, 'DELETE', other)).status, 204);
    const data = { account_id: users[1], comment_id: root };
    assert.equal(await db.commentLike.count({ where: data }), 0);
    const likeStatuses = await Promise.all(Array.from({ length: 3 }, () => call(path, 'PUT', other)));
    assert.deepEqual(likeStatuses.map(result => result.status), [204, 204, 204]);
    const original = await db.commentLike.findFirstOrThrow({ where: data });
    assert.equal((await call(comments(item))).body.items[0].commentLikeCount, 1);
    await assert.rejects(db.commentLike.create({ data }), { code: 'P2002' });
    await assert.rejects(db.commentLike.create({ data: { ...data, comment_id: randomUUID() } }), { code: 'P2003' });

    const removals = await Promise.all([call(path, 'DELETE', other), call(path, 'DELETE', other)]);
    assert.deepEqual(removals.map(result => result.status), [204, 204]);
    const removed = await db.commentLike.findFirstOrThrow({ where: data });
    assert.ok(removed.removed_at);
    assert.equal((await call(comments(item))).body.items[0].commentLikeCount, 0);
    assert.equal((await call(path, 'PUT', other)).status, 204);
    const restored = await db.commentLike.findFirstOrThrow({ where: data });
    assert.equal(restored.removed_at, null);
    assert.deepEqual(restored.created_at, original.created_at);
    assert.equal((await call(comments(item))).body.items[0].commentLikeCount, 1);
  });

  await t.test('rejection and deletion hide counts of the parent and its approved replies', async () => {
    const item = await createItem('movies');
    const parent = (await addComment(item, user, 'visible parent')).body.id;
    assert.equal((await moderate(parent, 'approved')).status, 204);
    const reply = (await addComment(item, other, 'visible reply', parent)).body.id;
    assert.equal((await call(commentLike(item, reply), 'PUT', user)).status, 404);
    assert.equal((await moderate(reply, 'approved')).status, 204);
    assert.equal((await call(commentLike(item, reply), 'PUT', user)).status, 204);
    assert.equal((await call(commentLike(item, parent), 'PUT', other)).status, 204);
    assert.equal((await call(comments(item))).body.items[0].replies[0].commentLikeCount, 1);
    assert.equal((await moderate(reply, 'rejected')).status, 204);
    assert.deepEqual((await call(comments(item))).body.items[0].replies, []);
    assert.equal((await call(commentLike(item, reply), 'PUT', user)).status, 404);
    assert.equal((await moderate(reply, 'approved')).status, 204);
    assert.equal((await moderate(parent, 'rejected')).status, 204);
    assert.equal((await call(comments(item))).body.commentCount, 0);
    for (const method of ['PUT', 'DELETE']) {
      assert.equal((await call(commentLike(item, parent), method, other)).status, 404);
      assert.equal((await call(commentLike(item, reply), method, user)).status, 404);
    }
    assert.equal((await moderate(parent, 'approved')).status, 204);
    assert.equal((await call(comments(item))).body.items[0].replies[0].commentLikeCount, 1);
    assert.equal((await deleteComment(item, parent)).status, 204);
    assert.equal((await call(commentLike(item, parent), 'PUT', other)).status, 404);
    assert.equal((await call(commentLike(item, reply), 'PUT', user)).status, 404);
    assert.deepEqual((await call(comments(item))).body.items, []);
    assert.equal(await db.commentLike.count({ where: { comment_id: { in: [parent, reply] }, removed_at: null } }), 2);
  });

  await t.test('likes revalidate stale sessions and serialize with catalog and comment visibility changes', async () => {
    const item = await createItem('movies');
    const root = (await addComment(item, user, 'race target')).body.id;
    const path = commentLike(item, root);
    assert.equal((await moderate(root, 'approved')).status, 204);
    const [likeResult, deleted] = await Promise.all([call(path, 'PUT', other), call(itemAdmin(item, 'delete'), 'POST', admin)]);
    assert.ok([204, 404].includes(likeResult.status));
    assert.equal(deleted.status, 204);
    assert.equal((await call(path, 'PUT', other)).status, 404);
    assert.equal((await call(comments(item))).status, 404);
    assert.equal((await call(itemAdmin(item, 'restore'), 'POST', admin)).status, 204);
    assert.equal((await call(path, 'DELETE', other)).status, 204);
    const [replyLike, rejected] = await Promise.all([call(path, 'PUT', other), moderate(root, 'rejected')]);
    assert.ok([204, 404].includes(replyLike.status));
    assert.equal(rejected.status, 204);
    assert.deepEqual((await call(comments(item))).body.items, []);
    assert.equal((await call(path, 'PUT', other)).status, 404);
    assert.equal((await moderate(root, 'approved')).status, 204);

    const stale = await findUserSession(db, other);
    assert.ok(stale);
    await db.authSession.update({ where: { id: stale.id }, data: { revoked_at: new Date() } });
    const change = session => asUser(db, session, (tx, actor) => changeCommentLike(tx, actor, item, root, true));
    await assert.rejects(change(stale), { status: 401 });
    assert.equal((await call(path, 'PUT', other)).status, 401);

    const token = await session(users[1], 'user');
    const active = await findUserSession(db, token);
    assert.ok(active);
    assert.equal((await call('/admin/users/' + users[1] + '/block', 'POST', admin)).status, 204);
    await assert.rejects(change(active), { status: 401 });
    assert.equal((await call(path, 'PUT', token)).status, 401);
  });
});
