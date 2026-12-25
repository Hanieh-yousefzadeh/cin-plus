import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { siteFixture } from './fixtures/site-content.mjs';
import { createItem } from '../src/catalog/service.ts';

test('Homepage management and publication on isolated PostgreSQL', { timeout: 30000 }, async t => {
  const items = [], people = [], sections = [];
  let seasonId;
  const { db, admin, user, expired, call, queuedWrite } = await siteFixture(t, async db => {
    await db.homepageSection.deleteMany({ where: { OR: [{ id: { in: sections } }, { purpose: { in: ['recommendations', 'coming-soon'] } }] } });
    await db.person.deleteMany({ where: { id: { in: people } } });
    await db.urlRecord.deleteMany({ where: { OR: [{ catalog_item_id: { in: items } }, ...(seasonId ? [{ season_id: seasonId }] : [])] } });
    await db.playableItem.deleteMany({ where: { catalog_item_id: { in: items } } });
    if (seasonId) await db.season.deleteMany({ where: { id: seasonId } });
    await db.seriesDetail.deleteMany({ where: { catalog_item_id: { in: items } } });
    await db.catalogItem.deleteMany({ where: { id: { in: items } } });
  });
  const manage = (path, body, method = 'PUT') => call('/admin/homepage' + path, { method, token: admin, body });
  const page = async () => {
    const result = await call('/homepage');
    assert.equal(result.status, 200);
    return result.data;
  };
  const ids = list => list.map(item => item.id);
  async function item(kind, state = 'published') {
    const slug = randomUUID();
    const row = await db.$transaction(tx => createItem(tx, kind, {
      data: { title: slug }, slug, access: 'subscription', episodeNumber: kind === 'episode' ? 1 : undefined,
    }, kind === 'episode' ? seasonId : undefined));
    items.push(row.id);
    if (state === 'published') {
      const result = await call('/admin/catalog/items/' + row.id + '/publish', { method: 'POST', token: admin });
      assert.equal(result.status, 204);
    }
    return row.id;
  }
  const movie = await item('movie');
  const series = await item('series');
  const draft = await item('movie', 'draft');
  seasonId = randomUUID();
  await db.season.create({ data: { id: seasonId, series_id: series, season_number: 1, published_at: new Date() } });
  await db.urlRecord.create({ data: { id: randomUUID(), season_id: seasonId,
    scope_key: 'series:' + series, slug_key: 'season-1', is_current: true } });
  const episode = await item('episode');
  for (const [first_name, last_name] of [['آوا', 'آزاد'], ['آرش', 'رضایی']]) {
    const id = randomUUID();
    people.push(id);
    await db.person.create({ data: { id, first_name, last_name, image_key: 'people/' + id } });
  }
  async function section(title) {
    const result = await manage('/sections', { title }, 'POST');
    assert.equal(result.status, 201);
    sections.push(result.data.id);
    return result.data.id;
  }

  await t.test('public empty state and restricted management', async () => {
    assert.deepEqual(await page(), { slider: [], sections: [], stars: [], recommendations: [], comingSoon: [] });
    for (const token of [undefined, user, expired]) {
      assert.equal((await call('/admin/homepage', { token })).status, 401);
      assert.equal((await call('/admin/homepage/slider', { method: 'PUT', token, body: { ids: [movie] } })).status, 401);
    }
    assert.equal((await manage('/sections', { title: ' ', purpose: 'recommendations' }, 'POST')).status, 400);
  });

  await t.test('recent movies use full original release date and public movie visibility', async () => {
    const route = '/homepage/recent-movies';
    const releaseDate = (id, value, token = admin) => call('/admin/catalog/items/' + id, {
      method: 'PATCH', token, body: { originalReleaseDate: value },
    });
    const older = await item('movie');
    const newer = await item('movie');
    const unknown = await item('movie');
    const deleted = await item('movie');
    const unselected = await item('movie');
    try {
      const empty = await call(route);
      assert.equal(empty.status, 200);
      assert.deepEqual(empty.data, []);
      const shelfId = await section('Edited movie shelf title');
      await db.homepageSection.update({ where: { id: shelfId }, data: { purpose: 'recent-movies' } });
      assert.equal((await manage('/sections/' + shelfId + '/items', {
        ids: [older, newer, unknown, draft, series, episode, deleted],
      })).status, 204);
      assert.equal((await releaseDate(newer, '2025-02-29')).status, 400);
      assert.equal((await releaseDate(newer, '2024-02-29', user)).status, 401);
      for (const [id, date] of [
        [older, '2024-02-29'], [newer, '2024-10-01'], [draft, '2026-01-01'],
        [series, '2026-01-01'], [episode, '2026-01-01'], [deleted, '2026-01-01'], [unselected, '2026-01-01'],
      ]) {
        assert.equal((await releaseDate(id, date)).status, 200);
      }
      await db.catalogItem.update({ where: { id: deleted }, data: { deleted_at: new Date() } });
      const shelf = await call(route);
      assert.equal(shelf.status, 200);
      assert.deepEqual(ids(shelf.data), [newer, older]);
      assert.deepEqual(shelf.data.map(row => row.originalReleaseDate), ['2024-10-01', '2024-02-29']);
      assert.deepEqual(shelf.data[0].genres, []);
      assert.equal(shelf.data[0].shelfTitle, 'Edited movie shelf title');
      assert.match(shelf.data[0].path, /^\/catalog\/movies\//);
      assert.ok(!ids(shelf.data).includes(unknown));
      assert.equal((await releaseDate(newer, null)).status, 200);
      assert.deepEqual(ids((await call(route)).data), [older]);
    } finally {
      if (sections.length) await db.homepageSection.delete({ where: { id: sections.pop() } });
      for (const id of [draft, series, episode]) await releaseDate(id, null);
    }
  });

  await t.test('recent series use their own membership and match movie shelf eligibility and ordering', async () => {
    const route = '/homepage/recent-series';
    const empty = await call(route);
    assert.equal(empty.status, 200);
    assert.deepEqual(empty.data, []);
    const older = await item('series');
    const newer = await item('series');
    const unknown = await item('series');
    const unpublished = await item('series', 'draft');
    const deleted = await item('series');
    const unselected = await item('series');
    const wrongKind = await item('movie');
    const shelfId = await section('Edited series shelf title');
    await db.homepageSection.update({ where: { id: shelfId }, data: { purpose: 'recent-series' } });
    try {
      for (const [id, date] of [
        [older, '2025-02-01'], [newer, '2025-12-01'], [unpublished, '2026-01-01'],
        [deleted, '2026-01-01'], [unselected, '2026-01-01'], [wrongKind, '2026-01-01'],
      ]) {
        assert.equal((await call('/admin/catalog/items/' + id, {
          method: 'PATCH', token: admin, body: { originalReleaseDate: date },
        })).status, 200);
      }
      assert.equal((await manage('/sections/' + shelfId + '/items', {
        ids: Array.from({ length: 25 }, () => randomUUID()),
      })).status, 400);
      assert.equal((await manage('/sections/' + shelfId + '/items', {
        ids: [older, newer, unknown, unpublished, deleted, wrongKind],
      })).status, 204);
      await db.catalogItem.update({ where: { id: deleted }, data: { deleted_at: new Date() } });
      const shelf = await call(route);
      assert.equal(shelf.status, 200);
      assert.deepEqual(ids(shelf.data), [newer, older]);
      assert.deepEqual(shelf.data.map(row => row.originalReleaseDate), ['2025-12-01', '2025-02-01']);
      assert.deepEqual(shelf.data[0].genres, []);
      assert.deepEqual((await call('/homepage/recent-movies')).data, []);
    } finally {
      await db.homepageSection.delete({ where: { id: shelfId } });
    }
  });

  await t.test('orders slider and stars, validates references, and hides drafts', async () => {
    assert.equal((await manage('/slider', { ids: [series, draft, movie] })).status, 204);
    assert.equal((await manage('/stars', { ids: people.toReversed() })).status, 204);
    const publicPage = await page();
    assert.deepEqual(ids(publicPage.slider), [series, movie]);
    assert.deepEqual(Object.keys(publicPage.slider[1]).sort(), [
      'access', 'ageRating', 'country', 'hasTrailer', 'id', 'imageKey', 'imdbScore', 'kind', 'language', 'path', 'title', 'year',
    ].sort());
    assert.deepEqual(ids(publicPage.stars), people.toReversed());
    assert.deepEqual(Object.keys(publicPage.stars[0]).sort(), ['firstName', 'homepageDisplayName', 'id', 'imageKey', 'lastName', 'path']);
    assert.equal(publicPage.stars[0].homepageDisplayName, null);
    for (const invalid of [[episode], [movie, movie.toUpperCase()], [randomUUID()]]) {
      assert.equal((await manage('/slider', { ids: invalid })).status, 400);
    }
    assert.equal((await manage('/stars', { ids: [randomUUID()] })).status, 400);
    assert.deepEqual((await call('/admin/homepage', { token: admin })).data.slider, [series, draft, movie]);
    await assert.rejects(db.homepageSliderItem.create({ data: { id: randomUUID(), catalog_item_id: episode,
      catalog_kind: 'episode', display_order: 10 } }), /HomepageSliderItem_kind_check/);
  });

  await t.test('reorders sections and memberships, hides unavailable descendants, and keeps recommendations independent', async t => {
    const genreRows = ['Homepage Z', 'Homepage A'].map(name => ({ id: randomUUID(), name }));
    t.after(() => db.genre.deleteMany({ where: { id: { in: genreRows.map(genre => genre.id) } } }));
    await db.genre.createMany({ data: genreRows });
    for (const id of [movie, series]) {
      await db.genreAssignment.createMany({
        data: genreRows.map(genre => ({ catalog_item_id: id, genre_id: genre.id })),
      });
    }
    const first = await section('تازه‌ها');
    const second = await section('منتخب‌ها');
    const firstItems = '/sections/' + first + '/items';
    assert.equal((await manage(firstItems, { ids: [episode, series, draft, movie] })).status, 204);
    const recommended = [series, draft, movie];
    assert.equal((await manage('/recommendations', { ids: recommended })).status, 204);
    for (const invalid of [[movie, episode], Array.from({ length: 25 }, () => randomUUID())]) {
      assert.equal((await manage('/recommendations', { ids: invalid })).status, 400);
      assert.deepEqual((await call('/admin/homepage', { token: admin })).data.recommendations, recommended);
    }
    const recommendationSection = await db.homepageSection.findUniqueOrThrow({ where: { purpose: 'recommendations' } });
    await db.homepageSectionItem.create({ data: {
      section_id: recommendationSection.id, catalog_item_id: episode, display_order: recommended.length,
    } });
    assert.equal((await manage('/section-order', { ids: [second, first] })).status, 204);
    const visible = await page();
    assert.deepEqual(ids(visible.sections), [second, first]);
    assert.deepEqual(ids(visible.sections[1].items), [episode, series, movie]);
    assert.deepEqual(ids(visible.recommendations), [series, movie]);
    assert.deepEqual(visible.recommendations.map(card => card.genres), [
      ['Homepage A', 'Homepage Z'], ['Homepage A', 'Homepage Z'],
    ]);
    assert.equal('genres' in visible.sections[1].items[1], false);
    assert.equal((await manage('/section-order', { ids: [first] })).status, 400);
    assert.equal((await manage(firstItems, { ids: [episode, episode] })).status, 400);
    assert.equal((await manage('/sections/' + randomUUID() + '/items', { ids: [] })).status, 404);
    await db.catalogItem.update({ where: { id: series }, data: { published_at: null } });
    assert.deepEqual(ids((await page()).sections[1].items), [movie]);
    assert.deepEqual(ids((await page()).recommendations), [movie]);
    await db.catalogItem.update({ where: { id: series }, data: { published_at: new Date() } });
    await db.season.update({ where: { id: seasonId }, data: { published_at: null } });
    assert.deepEqual(ids((await page()).sections[1].items), [series, movie]);
    await db.season.update({ where: { id: seasonId }, data: { published_at: new Date() } });
    await db.catalogItem.update({ where: { id: movie }, data: { deleted_at: new Date() } });
    assert.deepEqual(ids((await page()).recommendations), [series]);
    await db.catalogItem.update({ where: { id: movie }, data: { deleted_at: null } });
    assert.equal((await manage(firstItems, { ids: [movie, episode] })).status, 204);
    assert.equal((await manage(firstItems, { ids: [movie, episode] })).status, 204);
    assert.deepEqual(ids((await page()).sections[1].items), [movie, episode]);
    assert.equal(await db.catalogItem.count({ where: { id: { in: items } } }), items.length);
    assert.equal((await manage('/recommendations', { ids: [] })).status, 204);
    assert.deepEqual((await page()).recommendations, []);
  });

  await t.test('Coming Soon uses ordered eligible previews and preserves normal publication', async () => {
    const operation = (path, method, body) => call('/admin/catalog' + path, { method, token: admin, body });
    const baseline = await page();
    const create = async (kind, status, date = '2027-01-15', poster = true) => {
      const slug = randomUUID();
      const result = await operation(kind === 'movie' ? '/movies' : '/series', 'POST', {
        title: slug, slug, status, originalReleaseDate: date, synopsis: 'Fixture preview',
        ...(kind === 'movie' && { access: 'free' }),
        ...(poster && { imageKey: 'fixture/poster.jpeg' }),
      });
      if (result.status === 201) items.push(result.data.id);
      return result;
    };
    assert.equal((await create('movie', 'coming_soon', null)).status, 400);
    const upcomingMovie = await create('movie', 'coming_soon');
    const upcomingSeries = await create('series', 'coming_soon');
    const third = await create('movie', 'draft');
    const posterless = await create('movie', 'coming_soon', '2027-01-15', false);
    const publishedSeries = await create('series', 'published');
    for (const result of [upcomingMovie, upcomingSeries, third, posterless, publishedSeries]) assert.equal(result.status, 201);
    assert.equal(publishedSeries.data.is_coming_soon, false);
    assert.ok(publishedSeries.data.published_at);
    const first = upcomingMovie.data.id, second = upcomingSeries.data.id, last = third.data.id;
    for (const result of [upcomingMovie, upcomingSeries]) {
      assert.equal(result.data.is_coming_soon, true);
      assert.equal(result.data.published_at, null);
      const path = result.data.kind === 'movie' ? 'movies' : 'series';
      assert.equal((await call('/catalog/' + path + '/' + result.data.urls[0].slug_key)).status, 404);
    }
    assert.equal((await manage('/coming-soon', { ids: [first] })).status, 204);
    assert.deepEqual(ids((await page()).comingSoon), [first]);
    assert.equal((await manage('/coming-soon', { ids: [second, first] })).status, 204);
    assert.deepEqual(ids((await page()).comingSoon), [second, first]);
    for (const bad of [[movie], [episode], [last], [first, first], [first, second, last, movie]]) {
      assert.equal((await manage('/coming-soon', { ids: bad })).status, 400);
    }
    assert.deepEqual((await call('/admin/homepage', { token: admin })).data.comingSoon, [second, first]);
    assert.equal((await manage('/coming-soon', { ids: [first, second, posterless.data.id] })).status, 204);
    const previews = (await page()).comingSoon;
    assert.deepEqual(ids(previews), [first, second, posterless.data.id]);
    assert.equal(previews[2].imageKey, null);
    assert.equal((await operation('/items/' + first, 'PATCH', { originalReleaseDate: null })).status, 400);
    assert.equal((await operation('/items/' + last, 'PATCH', { status: 'coming_soon' })).status, 200);
    assert.equal((await manage('/coming-soon', { ids: [last, first, second] })).status, 204);
    const featured = await page();
    assert.deepEqual(ids(featured.comingSoon), [last, first, second]);
    assert.deepEqual(featured.comingSoon[1], {
      id: first, kind: 'movie', title: upcomingMovie.data.title, year: null,
      imageKey: 'fixture/poster.jpeg', originalReleaseDate: '2027-01-15', synopsis: 'Fixture preview', genres: [],
    });
    assert.deepEqual({ ...featured, comingSoon: [] }, baseline);
    const cleared = await operation('/items/' + last, 'PATCH', { imageKey: null });
    assert.equal(cleared.status, 200);
    assert.equal(cleared.data.image_key, null);
    assert.equal(cleared.data.is_coming_soon, true);
    assert.deepEqual((await call('/admin/homepage', { token: admin })).data.comingSoon, [first, second]);
    assert.deepEqual(ids((await page()).comingSoon), [first, second]);
    assert.equal((await manage('/coming-soon', { ids: [last, first, second] })).status, 204);
    assert.equal((await page()).comingSoon[0].imageKey, null);

    assert.equal((await operation('/items/' + first + '/publish', 'POST')).status, 204);
    assert.equal((await call('/catalog/movies/' + upcomingMovie.data.urls[0].slug_key)).status, 200);
    assert.deepEqual(ids((await page()).comingSoon), [last, second]);
    assert.equal((await operation('/items/' + second, 'PATCH', { status: 'draft' })).status, 200);
    assert.deepEqual(ids((await page()).comingSoon), [last]);
    assert.equal((await manage('/coming-soon', { ids: [] })).status, 204);
    assert.deepEqual((await page()).comingSoon, []);
    assert.equal((await operation('/items/' + last, 'GET')).status, 200);
  });

  await t.test('a queued homepage write cannot use a session that expires while waiting', async () => {
    const before = (await call('/admin/homepage', { token: admin })).data;
    assert.equal((await queuedWrite('/admin/homepage/slider', 62717002, 'PUT', { ids: [] }, 'expire')).status, 401);
    assert.deepEqual((await call('/admin/homepage', { token: admin })).data, before);
  });

  await t.test('failed database replacement rolls back and concurrent lists never interleave', async () => {
    const before = (await call('/admin/homepage', { token: admin })).data.slider;
    await db.$executeRaw`ALTER TABLE "HomepageSliderItem" ADD CONSTRAINT "homepage_fixture_fail" CHECK (display_order <> 1) NOT VALID`;
    try {
      assert.equal((await manage('/slider', { ids: [movie, series] })).status, 500);
      assert.deepEqual((await call('/admin/homepage', { token: admin })).data.slider, before);
    } finally { await db.$executeRaw`ALTER TABLE "HomepageSliderItem" DROP CONSTRAINT "homepage_fixture_fail"`; }
    const outcomes = await Promise.all([
      manage('/slider', { ids: [movie, series] }), manage('/slider', { ids: [series, movie] }),
    ]);
    assert.deepEqual(outcomes.map(result => result.status), [204, 204]);
    const final = ids((await page()).slider);
    assert.deepEqual(final.toSorted(), [movie, series].toSorted());
    assert.ok(final[0] === movie || final[0] === series);
  });
});
