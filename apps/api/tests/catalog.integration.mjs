import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { getDatabase, disconnectDatabase } from '../src/database.ts';
import { createApp } from '../src/app.ts';
import { startHttpServer } from '../src/server.ts';

function isolatedUrl() {
  const value = process.env.TEST_DATABASE_URL;
  const url = URL.parse(value ?? '');
  assert.ok(url && ['postgres:', 'postgresql:'].includes(url.protocol) && url.hostname === '127.0.0.1'
    && url.port === '55433' && url.username === 'cin_plus_test' && url.pathname === '/cin_plus_test'
    && !url.search && !url.hash, 'Requires the isolated Compose test database');
  return value;
}

test('Catalog API on isolated PostgreSQL', { timeout: 35_000 }, async t => {
  const url = isolatedUrl();
  const db = getDatabase(url);
  const [target] = await db.$queryRaw`SELECT current_database() AS db, current_user AS role`;
  assert.deepEqual(target, { db: 'cin_plus_test', role: 'cin_plus_test' });
  const ids = [];
  const seasons = [];
  const genreIds = [];
  const categoryIds = [];
  const personIds = [];
  const adminId = randomUUID();
  const sessionId = randomUUID();
  const token = randomBytes(32).toString('base64url');
  let shutdown;
  t.after(async () => {
    try {
      await db.genre.deleteMany({ where: { id: { in: genreIds } } });
      await db.category.deleteMany({ where: { id: { in: categoryIds } } });
      await db.person.deleteMany({ where: { id: { in: personIds } } });
      await db.trailer.deleteMany({ where: { catalog_item_id: { in: ids } } });
      await db.urlRecord.deleteMany({ where: { OR: [{ catalog_item_id: { in: ids } }, { season_id: { in: seasons } }] } });
      await db.playableItem.deleteMany({ where: { catalog_item_id: { in: ids } } });
      await db.season.deleteMany({ where: { id: { in: seasons } } });
      await db.seriesDetail.deleteMany({ where: { catalog_item_id: { in: ids } } });
      await db.catalogItem.deleteMany({ where: { id: { in: ids } } });
      await db.authSession.deleteMany({ where: { admin_id: adminId } });
      await db.adminAccount.deleteMany({ where: { id: adminId } });
    } finally {
      if (shutdown) await shutdown();
      else await disconnectDatabase();
    }
  });
  await db.adminAccount.create({ data: { id: adminId, username_key: 'catalog-fixture', password_hash: 'fixture' } });
  await db.authSession.create({ data: {
    id: sessionId, admin_id: adminId, domain: 'admin', token_digest: createHash('sha256').update(token).digest(),
    created_at: new Date(), expires_at: new Date(Date.now() + 300_000),
  } });
  const app = createApp();
  const api = await startHttpServer('127.0.0.1', 0, app, disconnectDatabase);
  shutdown = api.shutdown;
  const base = `http://127.0.0.1:${api.server.address().port}`;
  async function call(path, method = 'GET', body, bearer = token) {
    const response = await fetch(base + path, { method, redirect: 'manual', signal: AbortSignal.timeout(6000),
      headers: { ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, headers: response.headers,
      data: response.headers.get('content-type')?.includes('application/json') ? await response.json() : null };
  }
  const admin = '/admin/catalog';
  const movieSlug = 'movie-' + adminId;
  const seriesSlug = 'series-' + adminId;
  let movie;
  let series;
  let season;
  let episode;
  let secondEpisode;

  await t.test('only an admin can manage unpublished drafts and concurrent slug writes are atomic', async () => {
    assert.equal((await call(admin + '/movies', 'GET', undefined, null)).status, 401);
    const userId = randomUUID();
    const userToken = randomBytes(32).toString('base64url');
    await db.userAccount.create({ data: {
      id: userId, username_key: 'catalog-user-' + userId, registered_email_key: userId + '@example.test',
      mobile_key: '+98910' + String(parseInt(userId.slice(0, 7), 16) % 10_000_000).padStart(7, '0'),
      mobile_verified_at: new Date(), password_hash: 'fixture', status: 'active',
    } });
    try {
      await db.authSession.create({ data: {
        id: randomUUID(), user_id: userId, domain: 'user', token_digest: createHash('sha256').update(userToken).digest(),
        created_at: new Date(), expires_at: new Date(Date.now() + 300_000),
      } });
      assert.equal((await call(admin + '/series', 'POST', { title: 'Test', slug: seriesSlug }, userToken)).status, 401);
    } finally {
      await db.authSession.deleteMany({ where: { user_id: userId } });
      await db.userAccount.delete({ where: { id: userId } });
    }
    const results = await Promise.all(['Draft A', 'Draft B'].map(title =>
      call(admin + '/movies', 'POST', { title, slug: movieSlug, access: 'free' })));
    for (const result of results) if (result.status === 201) ids.push(result.data.id);
    assert.deepEqual(results.map(result => result.status).sort(), [201, 409]);
    movie = results.find(result => result.status === 201).data;
    assert.equal(movie.published_at, null);
    assert.equal(movie.playable.access_level, 'free');
    assert.equal(await db.catalogItem.count({ where: { title: { in: ['Draft A', 'Draft B'] } } }), 1);
    const created = await call(admin + '/series', 'POST', { title: 'Test Series', slug: seriesSlug });
    assert.equal(created.status, 201);
    series = created.data;
    ids.push(series.id);
    assert.equal(series.playable, null);
    const updated = await call(admin + '/items/' + movie.id, 'PATCH', { access: 'subscription', ageRating: ' PG ', country: ['IR'] });
    assert.equal(updated.status, 200);
    assert.equal(updated.data.playable.access_level, 'subscription');
    assert.equal(updated.data.age_rating, 'pg');
    assert.deepEqual(updated.data.countries, ['ir']);
    assert.equal((await call(admin + '/items/' + series.id, 'PATCH', { access: 'free' })).status, 400);
  });

  await t.test('PostgreSQL rejects wrong subtypes, missing episode parents and invalid URL owners', async () => {
    await assert.rejects(db.seriesDetail.create({ data: { catalog_item_id: movie.id, kind: 'series' } }), { code: 'P2003' });
    await assert.rejects(db.$executeRaw`INSERT INTO "PlayableItem" (catalog_item_id, kind, access_level)
      VALUES (${series.id}::uuid, 'episode', 'free')`, /PlayableItem_shape_check/);
    await assert.rejects(db.$executeRaw`INSERT INTO "UrlRecord" (id, scope_key, slug_key, is_current)
      VALUES (${randomUUID()}::uuid, 'bad', 'bad', true)`, /UrlRecord_owner_check/);
  });
  await t.test('seasons require a series and episodes keep independent access and unique numbers', async () => {
    assert.equal((await call(admin + '/series/' + movie.id + '/seasons', 'POST', { seasonNumber: 1, slug: 'first' })).status, 404);
    const results = await Promise.all(['first', 'other'].map(slug =>
      call(admin + '/series/' + series.id + '/seasons', 'POST', { seasonNumber: 1, slug })));
    assert.deepEqual(results.map(result => result.status).sort(), [201, 409]);
    season = results.find(result => result.status === 201).data;
    seasons.push(season.id);
    const url = admin + '/seasons/' + season.id + '/episodes';
    const input = { title: 'Episode', slug: 'first', episodeNumber: 1, access: 'free' };
    const first = await call(url, 'POST', input);
    assert.equal(first.status, 201);
    episode = first.data;
    ids.push(episode.id);
    const second = await call(url, 'POST', { ...input, episodeNumber: 2, slug: 'second', access: 'subscription' });
    assert.equal(second.status, 201);
    secondEpisode = second.data;
    ids.push(secondEpisode.id);
    assert.equal((await call(url, 'POST', { ...input, slug: 'duplicate' })).status, 409);
    assert.deepEqual((await call(url)).data.map(row => row.playable.access_level), ['free', 'subscription']);
    assert.equal((await call(admin + '/items/' + episode.id, 'PATCH', { episodeNumber: 2 })).status, 409);
    assert.equal((await call(admin + '/items/' + movie.id, 'PATCH', { episodeNumber: 4 })).status, 400);
    assert.equal((await call(admin + '/seasons/' + season.id, 'PATCH', { seasonNumber: 3 })).data.season_number, 3);
  });

  await t.test('publishes movie metadata without any uploaded media or configured storage', async () => {
    const path = `${admin}/items/${movie.id}`;
    assert.equal(await db.videoEdition.count({ where: { playable_id: movie.id } }), 0);
    assert.equal(await db.uploadSession.count({ where: { playable_id: movie.id } }), 0);
    assert.equal((await call(path + '/publish', 'POST')).status, 204);
    assert.equal((await call('/catalog/movies/' + movieSlug)).data.id, movie.id);
    assert.ok((await call('/catalog/items?type=movie')).data.items.some(item => item.id === movie.id));
    assert.equal((await call(path + '/unpublish', 'POST')).status, 204);
  });

  await t.test('metadata-only publication, historical parent URLs resolve and hidden records never redirect', async () => {
    const item = id => admin + '/items/' + id;
    const seasonRoute = admin + '/seasons/' + season.id;
    const oldPath = `/catalog/series/${seriesSlug}/seasons/first/episodes/first`;
    assert.equal((await call(oldPath)).status, 404);
    assert.equal((await call(item(series.id) + '/publish', 'POST')).status, 204);
    assert.equal((await call(seasonRoute + '/publish', 'POST')).status, 204);
    assert.equal((await call(item(episode.id) + '/publish', 'POST')).status, 204);
    assert.equal((await call(oldPath)).data.access, 'free');

    const newSeries = seriesSlug + '-new';
    assert.equal((await call(item(series.id) + '/slug', 'PATCH', { slug: newSeries })).status, 204);
    assert.equal((await call(seasonRoute + '/slug', 'PATCH', { slug: 'changed' })).status, 204);
    assert.equal((await call(item(episode.id) + '/slug', 'PATCH', { slug: 'result' })).status, 204);
    const canonical = `/catalog/series/${newSeries}/seasons/changed/episodes/result`;
    const redirected = await call(oldPath);
    assert.equal(redirected.status, 301);
    assert.equal(redirected.headers.get('location'), canonical);
    assert.equal(redirected.headers.get('cache-control'), 'no-store');
    assert.equal((await call(canonical)).data.id, episode.id);
    const taken = await call(admin + '/series', 'POST', { title: 'Collision', slug: seriesSlug });
    if (taken.status === 201) ids.push(taken.data.id);
    assert.equal(taken.status, 409);

    assert.equal((await call(seasonRoute + '/delete', 'POST')).status, 204);
    assert.equal((await call(oldPath)).status, 404);
    assert.equal((await call(item(episode.id) + '/slug', 'PATCH', { slug: 'forbidden' })).status, 409);
    assert.equal((await call(item(episode.id) + '/delete', 'POST')).status, 204);
    assert.equal((await call(seasonRoute + '/restore', 'POST')).status, 204);
    assert.equal((await call(canonical)).status, 404);
    assert.equal((await call(item(episode.id) + '/restore', 'POST')).status, 204);
    assert.equal((await call(canonical)).status, 200);
    assert.equal((await call(item(series.id) + '/unpublish', 'POST')).status, 204);
    assert.equal((await call(canonical)).status, 404);
    assert.ok((await db.catalogItem.findUniqueOrThrow({ where: { id: episode.id } })).published_at);
    assert.equal((await call(item(series.id) + '/publish', 'POST')).status, 204);
  });

  await t.test('concurrent slug changes preserve aliases and a historical slug can become current again', async () => {
    const slugPath = `${admin}/items/${series.id}/slug`;
    const currentSlug = `${seriesSlug}-new`;
    const candidates = [`${seriesSlug}-a`, `${seriesSlug}-b`];
    const updates = await Promise.all(candidates.map(slug => call(slugPath, 'PATCH', { slug })));
    assert.deepEqual(updates.map(result => result.status), [204, 204]);
    const urls = await db.urlRecord.findMany({ where: { catalog_item_id: series.id } });
    const current = urls.filter(row => row.is_current);
    assert.equal(current.length, 1);
    assert.ok(candidates.includes(current[0].slug_key));
    const original = `/catalog/series/${seriesSlug}`;
    const latest = `/catalog/series/${current[0].slug_key}`;
    for (const row of urls.filter(row => !row.is_current)) {
      const redirect = await call(`/catalog/series/${row.slug_key}`);
      assert.equal(redirect.status, 301);
      assert.equal(redirect.headers.get('location'), latest);
      assert.equal(redirect.headers.get('cache-control'), 'no-store');
    }

    assert.equal((await call(slugPath, 'PATCH', { slug: seriesSlug })).status, 204);
    const restored = await call(original);
    assert.equal(restored.status, 200);
    assert.equal(restored.data.id, series.id);
    const formerCurrent = await call(latest);
    assert.equal(formerCurrent.status, 301);
    assert.equal(formerCurrent.headers.get('location'), original);
    assert.equal(formerCurrent.headers.get('cache-control'), 'no-store');
    assert.equal((await call(slugPath, 'PATCH', { slug: currentSlug })).status, 204);
  });

  let genre;
  let person;
  await t.test('classification and ordered role assignments are scoped, atomic and removable', async () => {
    const create = async (resource, input, list) => {
      const response = await call(admin + '/' + resource, 'POST', input);
      assert.equal(response.status, 201);
      list.push(response.data.id);
      return response.data;
    };
    genre = await create('genres', { name: 'Drama' }, genreIds);
    const category = await create('categories', { name: 'Drama' }, categoryIds);
    person = await create('people', { firstName: 'Casey', lastName: 'Catalog Test', fullName: 'Casey Morgan Catalog Test',
      homepageDisplayName: 'Catalog Stage Name', imageKey: 'images/casey' }, personIds);
    const other = await create('people', { firstName: 'Casey', lastName: 'Catalog Test', imageKey: 'images/other' }, personIds);
    const itemUrl = admin + '/items/' + series.id;
    assert.equal((await call(itemUrl + '/genres', 'PUT', { ids: [genre.id] })).status, 204);
    assert.equal((await call(itemUrl + '/categories', 'PUT', { ids: [category.id] })).status, 204);
    assert.equal((await call(itemUrl + '/genres', 'PUT', { ids: [randomUUID()] })).status, 409);
    const credits = [{ personId: other.id, role: 'actor' }, { personId: person.id, role: 'actor' }, { personId: person.id, role: 'director' }];
    assert.equal((await call(itemUrl + '/credits', 'PUT', { credits })).status, 204);
    assert.equal((await call(admin + '/items/' + episode.id + '/credits', 'PUT',
      { credits: [{ personId: person.id, role: 'actor' }] })).status, 204);
    assert.equal((await call(itemUrl + '/trailer', 'PUT', { mediaKey: 'trailers/test' })).status, 204);
    assert.equal((await call(admin + '/items/' + episode.id + '/trailer', 'PUT', { mediaKey: 'trailers/test' })).status, 400);
    await assert.rejects(db.$executeRaw`INSERT INTO "Trailer" (catalog_item_id, owner_kind, media_key)
      VALUES (${episode.id}::uuid, 'episode', 'trailers/test')`, /Trailer_owner_kind_check/);
    const relations = (await call(itemUrl + '/relationships')).data;
    assert.equal(relations.genres[0].genre.id, genre.id);
    assert.equal(relations.categories[0].category.id, category.id);
    assert.deepEqual(relations.credits.map(row => [row.person_id, row.role]), credits.map(row => [row.personId, row.role]));
    assert.equal(relations.trailer.media_key, 'trailers/test');

    const hidden = await create('people', { firstName: 'Casey', lastName: 'Catalog Test', imageKey: 'images/hidden' }, personIds);
    assert.equal((await call(admin + '/items/' + movie.id + '/credits', 'PUT', {
      credits: [{ personId: hidden.id, role: 'actor' }],
    })).status, 204);
    const directory = async (filters) => {
      const response = await call('/catalog/people?' + new URLSearchParams(filters), 'GET', undefined, null);
      assert.equal(response.status, 200);
      return response.data;
    };
    const orderedIds = [person.id, other.id].sort();
    for (const offset of [0, 1, 2]) {
      const page = await directory({ q: 'casey catalog test', limit: '1', offset: String(offset) });
      assert.equal(page.total, 2);
      assert.deepEqual(page.people.map(row => row.id), orderedIds.slice(offset, offset + 1));
    }
    assert.equal((await directory({ q: 'casey catalog test', role: 'actor' })).total, 2);
    assert.deepEqual((await directory({ q: 'casey catalog test', role: 'director' })).people.map(row => row.id), [person.id]);
    for (const q of ['morgan', 'stage name']) {
      const result = await directory({ q });
      assert.equal(result.total, 1);
      assert.equal(result.people[0].id, person.id);
      assert.deepEqual(result.people[0].roles, ['actor', 'director']);
    }
    assert.equal((await call(admin + '/people/' + other.id, 'DELETE')).status, 400);
    assert.equal((await call(admin + '/people/' + other.id + '?confirm=true', 'DELETE')).status, 204);
    assert.equal(await db.credit.count({ where: { person_id: other.id } }), 0);
    assert.equal((await call(admin + '/categories/' + category.id + '?confirm=true', 'DELETE')).status, 204);
    assert.equal(await db.categoryAssignment.count({ where: { category_id: category.id } }), 0);
    assert.equal(await db.catalogItem.count({ where: { id: series.id } }), 1);
  });

  await t.test('all approved filters, public metadata and guest credits respect visibility', async () => {
    const common = '/catalog/items?';
    const seriesAdmin = admin + '/items/' + series.id;
    const publicSeries = '/catalog/series/' + seriesSlug + '-new';
    assert.equal((await call(seriesAdmin, 'PATCH', {
      country: ['IR', 'FR'], year: 2024, ageRating: 'PG-13', language: ['FA', 'FR'],
    })).status, 200);
    const target = 'type=series&genre=' + genre.id + '&country=IR&year=2024&ageRating=PG-13&language=FA';
    assert.deepEqual((await call(common + target)).data.items.map(row => row.id), [series.id]);
    for (const [field, wrong] of Object.entries({
      type: 'movie', genre: randomUUID(), country: 'xx', year: '2025', ageRating: 'g', language: 'en',
    })) {
      const filter = new URLSearchParams(target);
      filter.set(field, wrong);
      assert.deepEqual((await call(common + filter)).data.items, []);
    }
    assert.equal((await call(common + 'type=unknown')).status, 400);
    assert.equal((await call(common + 'year=invalid')).status, 400);
    assert.equal((await call('/catalog/search?q=Test%20Series&' + target)).data.items[0].id, series.id);
    assert.deepEqual((await call('/catalog/search?q=Episode')).data.items, []);
    assert.deepEqual((await call('/catalog/search?q=Drama')).data.items, []);
    assert.ok((await call('/catalog/search?q=Casey%20Catalog')).data.people.some(row => row.id === person.id));

    const detail = (await call(publicSeries)).data;
    assert.equal(detail.hasTrailer, true);
    assert.equal(detail.mediaKey, undefined);
    assert.deepEqual(detail.credits.map(row => row.role), ['actor', 'director']);
    const seasonDetails = (await call(detail.seasons[0].path)).data;
    assert.equal(seasonDetails.episodes.length, 1);
    const episodePath = seasonDetails.episodes[0].path;
    const episodeDetail = (await call(episodePath)).data;
    assert.deepEqual(episodeDetail.credits.map(row => row.role), ['actor', 'director']);
    assert.deepEqual(episodeDetail.guestCredits.map(row => row.id), [person.id]);

    assert.equal((await call(seriesAdmin + '/credits', 'PUT', { credits: [] })).status, 204);
    assert.equal((await call(`${admin}/items/${secondEpisode.id}/credits`, 'PUT',
      { credits: [{ personId: person.id, role: 'actor' }] })).status, 204);
    assert.equal((await call(`${admin}/items/${secondEpisode.id}/publish`, 'POST')).status, 204);
    const listedEpisodes = await call(common + 'type=episode');
    assert.ok(listedEpisodes.data.items.some(row => row.id === episode.id));
    assert.ok(listedEpisodes.data.items.some(row => row.id === secondEpisode.id));
    const personUrl = '/catalog/people/' + person.id;
    assert.deepEqual((await call(personUrl)).data.works.map(row => row.id), [series.id]);
    assert.equal((await call(seriesAdmin + '/delete', 'POST')).status, 204);
    assert.deepEqual((await call('/catalog/people?q=Catalog%20Stage%20Name')).data, { people: [], total: 0 });
    assert.deepEqual((await call(common + 'type=episode')).data.items, []);
    assert.deepEqual((await call('/catalog/search?q=Test%20Series')).data.items, []);
    assert.deepEqual((await call(personUrl)).data.works, []);
    assert.equal((await call(episodePath)).status, 404);
  });

  await t.test('pagination uses the item ID to order duplicate titles', async () => {
    const title = `Pagination ${adminId}`;
    const matching = [];
    for (const slug of [`page-a-${adminId}`, `page-b-${adminId}`]) {
      const created = await call(`${admin}/series`, 'POST', { title, slug });
      assert.equal(created.status, 201);
      matching.push(created.data.id);
      ids.push(created.data.id);
      assert.equal((await call(`${admin}/items/${created.data.id}/publish`, 'POST')).status, 204);
    }
    const query = `/catalog/search?q=${encodeURIComponent(title)}&type=series&limit=1`;
    matching.sort();
    for (const offset of [0, 1, 0]) {
      const page = await call(`${query}&offset=${offset}`);
      assert.equal(page.status, 200);
      assert.deepEqual(page.data.items.map(row => row.id), [matching[offset]]);
    }
  });

});
