import assert from 'node:assert/strict';
import { test } from 'node:test';
import { creditInput, draft, opaqueFileKey, personInput, slug } from '../src/catalog/input.ts';

test('person input accepts an empty surname only for a matching mononym', () => {
  const mononym = { firstName: 'Aimyon', lastName: '', fullName: 'Aimyon', imageKey: 'assets/pending/aimyon.jpeg' };
  const result = personInput(mononym);
  assert.equal(result.first_name, 'Aimyon');
  assert.equal(result.last_name, '');
  assert.equal(result.full_name, 'Aimyon');
  for (const overrides of [
    { fullName: undefined }, { fullName: 'Other' }, { lastName: ' ' }, { lastName: null },
    { firstName: 'Two Names', fullName: 'Two Names' },
  ]) {
    assert.throws(() => personInput({ ...mononym, ...overrides }), { status: 400 });
  }
});
import { discover, discoveryQuery, globalSearch, matchingAdminTitles, peopleDirectory, peopleQuery, publicChildren, publicVisible } from '../src/catalog/discovery.ts';
import { publicRecentShelf } from '../src/homepage/service.ts';
import { openApiDocument } from '../src/openapi.ts';

test('browse uses stable genre slug and year range, with catalog-wide facets', async () => {
  const tx = { catalogItem: {
    findMany: async query => {
      if (query.select) {
        assert.equal(query.where.AND[1].kind, 'movie');
        return [
          { release_year: 1901, countries: ['gb'], age_rating: 'pg', genres: [] },
          { release_year: 2034, countries: ['us'], age_rating: null, genres: [{ genre: { id: 'id', name: 'Drama' } }] },
        ];
      }
      assert.equal(query.take, 24);
      assert.equal(query.skip, 24);
      assert.deepEqual(query.where.AND[1].release_year, { gte: 2000, lte: 2034 });
      assert.equal(query.where.genres.some.genre.slug, 'drama');
      return [];
    },
    count: async () => 48,
  } };
  const page = await discover(tx, discoveryQuery({
    type: 'movie', genreSlug: 'drama', facets: '1', yearMin: '2000', yearMax: '2034', limit: '24', offset: '24',
  }, false));
  assert.equal(page.total, 48);
  assert.deepEqual(page.facets, {
    yearMin: 1901, yearMax: 2034, countries: ['gb', 'us'], ageRatings: ['pg'], genres: [{ id: 'id', name: 'Drama' }],
  });
});

test('recent shelf resolves by purpose and returns its display title and canonical path', async () => {
  const [item] = await publicRecentShelf({
    homepageSection: { findUnique: async ({ where }) => {
      assert.deepEqual(where, { purpose: 'recent-series' });
      return { title: 'Edited title', items: [{ catalog_item_id: 'series-id' }] };
    } },
    catalogItem: { findMany: async ({ where, select }) => {
      assert.equal(where.AND[1].kind, 'series');
      assert.ok(select.urls);
      return [{ id: 'series-id', title: 'Series', original_release_date: new Date('2024-01-01'),
        urls: [{ slug_key: 'changed-slug' }], image_key: null, imdb_score: 9, genres: [] }];
    } },
  }, 'series');
  assert.equal(item.shelfTitle, 'Edited title');
  assert.equal(item.path, '/catalog/series/changed-slug');
});

test('global search returns unified public title and actor/director credit matches', async () => {
  const calls = [];
  const card = (id, kind, title) => ({ id, kind, title, release_year: kind === 'movie' ? 2021 : null,
    imdb_score: kind === 'movie' ? 8.2 : null, image_key: 'poster', urls: [{ slug_key: id }], trailer: null });
  const tx = { $queryRaw: async () => [], person: { findMany: async query => {
    assert.deepEqual(query.where.credits.some, { role: { in: ['actor', 'director'] }, item: publicVisible });
    assert.equal(query.take, 6);
    return [{ id: 'person', first_name: 'Jane', last_name: 'Doe', full_name: 'Jane Doe', image_key: 'photo',
      credits: [{ role: 'director' }] }];
  } }, catalogItem: { findMany: async query => {
    calls.push(query);
    return calls.length === 1 ? [card('title', 'movie', 'Dune')] : [card('credit', 'series', 'Drama')];
  } } };
  const { items, people } = await globalSearch(tx, { scope: 'global', q: 'DuNe' });
  assert.deepEqual(people, [{ id: 'person', firstName: 'Jane', lastName: 'Doe', fullName: 'Jane Doe',
    displayName: 'Jane Doe', imageKey: 'photo', path: '/catalog/people/person', roles: ['director'] }]);
  assert.deepEqual(items.map(item => [item.kind, item.path, item.imageKey, item.year, item.imdbScore]), [
    ['movie', '/catalog/movies/title', 'poster', 2021, 8.2], ['series', '/catalog/series/credit', 'poster', null, null],
  ]);
  assert.equal(calls[0].take, 12);
  assert.deepEqual(calls[0].where.AND[0].AND[0], publicVisible);
  assert.deepEqual(calls[0].where.AND[1].title, { contains: 'DuNe', mode: 'insensitive' });
  assert.equal(calls[1].take, 11);
  const related = calls[1].where.AND[2].OR;
  assert.deepEqual(related[0].credits.some.role.in, ['actor', 'director']);
  assert.deepEqual(related[0].credits.some.person.AND[0].OR[2].full_name, { contains: 'DuNe', mode: 'insensitive' });
  assert.deepEqual(related[3].synopsis, { contains: 'DuNe', mode: 'insensitive' });
  const season = related[4].series.seasons.some;
  assert.deepEqual(season.episodes.some.item.credits.some, related[0].credits.some);
  assert.deepEqual(season.episodes.some.item.published_at, { not: null });
});

test('global search passes Persian multiword names and returns an empty list without widening visibility', async () => {
  const calls = [];
  const sql = [];
  const tx = {
    $queryRaw: async (parts, ...parameters) => {
      sql.push([parts.join('?'), parameters]);
      if (sql.length === 1) return [{ id: 'title', title_match: true }];
      return sql.length === 2 ? [{ id: 'person' }] : [];
    },
    catalogItem: { findMany: async query => { calls.push(query); return []; } },
    person: { findMany: async query => {
      assert.deepEqual(query.where.AND[0].id, { in: ['person'] });
      assert.equal(query.where.credits.some.item, publicVisible);
      return [];
    } },
  };
  assert.deepEqual(await globalSearch(tx, { scope: 'global', q: 'اصغر فرهادي' }), { items: [], people: [] });
  assert.match(sql[0][0], /AS title_match/);
  assert.deepEqual(sql[0][1].filter(value => typeof value === 'string'), Array(4).fill('%اصغر%فرهادی%'));
  assert.deepEqual(sql[1][1][0], ['%اصغر%', '%فرهادی%']);
  assert.deepEqual(calls[0].where.AND[1], { id: { in: ['title'] } });
  assert.deepEqual(calls[1].where.AND[1], { NOT: calls[0].where.AND[1] });
  assert.deepEqual(calls[1].where.AND[2].OR[0].credits.some.person, { id: { in: ['person'] } });
  assert.equal(calls.length, 2);
  await assert.rejects(globalSearch(tx, { scope: 'global', q: ' ' }), { status: 400 });
  assert.equal(calls.length, 2);
});

test('progressive Persian prefixes use normalized title and synopsis results', async () => {
  const inputs = [
    ['عن', 'عن'], ['عنك', 'عنک'], ['عَنْكَب', 'عنکب'], ['عنک‌بو', 'عنک بو'], ['عنکبوتي', 'عنکبوتی'],
    ['مرد عنكبوتي', 'مرد عنکبوتی'],
  ];
  for (const [q, expected] of inputs) {
    let queries = 0;
    const tx = {
      $queryRaw: async (parts, ...parameters) => {
        if (++queries !== 1) return [];
        assert.match(parts.join('?'), /AS synopsis_match/);
        const pattern = '%' + expected.replaceAll(' ', '%') + '%';
        assert.match(parts.join('?'), /unnest\(title_aliases_fa\)/);
        assert.deepEqual(parameters.filter(value => typeof value === 'string'), Array(4).fill(pattern));
        return [{ id: 'spider-man', title_match: false, synopsis_match: true }];
      },
      catalogItem: { findMany: async query => {
        if (!query.where.AND[2]) return [];
        assert.deepEqual(query.where.AND[2].OR[3], { id: { in: ['spider-man'] } });
        return [{ id: 'spider-man', kind: 'movie', title: 'Spider-Man', release_year: 2021,
          imdb_score: 8, image_key: 'poster', urls: [{ slug_key: 'spider-man' }], trailer: null }];
      } },
      person: { findMany: async () => [] },
    };
    const { items } = await globalSearch(tx, { scope: 'global', q });
    assert.deepEqual(items.map(item => item.id), ['spider-man']);
  }
});

test('admin title search normalizes separator, letter and digit variants in both languages', async () => {
  const cases = [
    ['اسپايدر‌-م', ['%اسپایدر%م%']],
    ['مرد مورچه‑اي', ['%مرد%مورچه%ای%']],
    ['بريكینگ–ب', ['%بریکینگ%ب%']],
    ['Spider Man', ['%Spider%Man%']],
    ['Body Problem ۳', ['%Body%Problem%3%', '%3%Body%Problem%']],
    ['٣ Body Problem', ['%3%Body%Problem%', '%Body%Problem%3%']],
    ['100%_Ready', ['%100\\%\\_Ready%']],
  ];
  for (const [query, expected] of cases) {
    const tx = {
      $queryRaw: async (parts, ...params) => {
        const sql = parts.join('?');
        assert.match(sql, /unnest\(title_aliases_fa\)/);
        assert.match(sql, /deleted_at IS NULL AND is_coming_soon = false/);
        assert.deepEqual(params.flatMap(param => param.values ?? [param]).filter(Array.isArray), [expected, expected, expected]);
        return [{ id: 'matched-title' }];
      },
    };
    assert.deepEqual(await matchingAdminTitles(tx, query, { kind: 'movie', status: 'published' }), [{ id: 'matched-title' }]);
  }
  assert.deepEqual(await matchingAdminTitles({}, '‐‌—', { kind: 'series', status: 'published' }), []);
});

test('global people rank exact full name, exact name parts and partial matches before the cap', async () => {
  const person = (id, last_name, full_name, roles) => ({
    id, first_name: 'Tom', last_name, full_name, image_key: id + '-photo', credits: roles.map(role => ({ role })),
  });
  const calls = [];
  const tx = {
    $queryRaw: async (_query, ...values) => {
      assert.deepEqual(values.filter(value => typeof value === 'string'), ['Tom Holland', 'Tom Holland']);
      return [{ id: 'parts', tier: 1 }, { id: 'exact', tier: 0 }];
    },
    catalogItem: { findMany: async () => [] },
    person: { findMany: async query => {
      calls.push(query);
      assert.deepEqual(query.include.credits.where, query.where.credits.some);
      if (query.where.id?.in.includes('exact')) return [person('exact', 'Holland', 'Tom Holland', ['actor', 'actor', 'director'])];
      if (query.where.id?.in.includes('parts')) return [person('parts', 'Holland', null, ['director'])];
      return [person('partial', 'Hollander', 'Tom Hollander', ['actor'])];
    } },
  };
  const { people } = await globalSearch(tx, { scope: 'global', q: 'Tom Holland' });
  assert.deepEqual(calls.map(query => query.take), [6, 5, 4]);
  assert.deepEqual(calls[2].where.AND[1], { id: { notIn: ['exact', 'parts'] } });
  assert.deepEqual(people.map(person => [person.id, person.displayName, person.roles]), [
    ['exact', 'Tom Holland', ['actor', 'director']],
    ['parts', 'Tom Holland', ['director']],
    ['partial', 'Tom Hollander', ['actor']],
  ]);
});

test('public season episodes expose stored numbers and nullable runtimes', async () => {
  const tx = { catalogItem: { findMany: async query => {
    assert.deepEqual(query.orderBy, { playable: { episode_number: 'asc' } });
    return [null, 48].map((runtime_minutes, index) => ({
      id: 'episode-' + index, kind: 'episode', runtime_minutes, urls: [{ slug_key: 'episode-' + index }],
      playable: { access_level: 'free', episode_number: index + 3, season: {
        urls: [{ slug_key: 'season-1' }], series: { item: { urls: [{ slug_key: 'series' }] } },
      } },
    }));
  } } };
  const episodes = await publicChildren(tx, 'season', 'season', '/catalog/series/series/seasons/season-1');
  assert.deepEqual(episodes.map(episode => [episode.episodeNumber, episode.runtimeMinutes]), [[3, null], [4, 48]]);
  const contract = openApiDocument.paths['/catalog/series/{item}/seasons/{season}'].get
    .responses['200'].content['application/json'].schema.properties.episodes.items.properties;
  assert.equal(contract.episodeNumber.type, 'integer');
  assert.equal(contract.runtimeMinutes.nullable, true);
});

test('public people directory validates search, role, and pagination independently', () => {
  assert.deepEqual(peopleQuery({ q: '', role: '' }), { q: '', role: undefined, limit: 24, offset: 0 });
  assert.deepEqual(peopleQuery({ q: ' Casey ', role: 'director', limit: '1', offset: '2' }),
    { q: 'Casey', role: 'director', limit: 1, offset: 2 });
  for (const input of [{ role: 'writer' }, { limit: '101' }, { offset: '-1' }, { q: ['Casey'] }, { type: 'movie' }]) {
    assert.throws(() => peopleQuery(input), { status: 400 });
  }
  const operation = openApiDocument.paths['/catalog/people'].get;
  assert.deepEqual(operation.responses['200'].content['application/json'].schema.required, ['people', 'total']);
});

test('people directory pages and counts people with the same visible-credit predicate', async () => {
  const person = {
    id: 'person', first_name: 'Casey', last_name: 'Test', full_name: 'Casey Morgan Test',
    homepage_display_name: 'Stage Name', image_key: 'portrait',
    credits: [{ role: 'director' }, { role: 'actor' }, { role: 'actor' }],
  };
  let where;
  const tx = { person: {
    findMany: async (query) => {
      where = query.where;
      assert.deepEqual(where.credits.some, { role: 'actor', item: publicVisible });
      assert.match(JSON.stringify(where.AND), /full_name.*Morgan.*homepage_display_name/);
      assert.deepEqual(query.include.credits.where.item, publicVisible);
      assert.deepEqual(query.orderBy, [{ last_name: 'asc' }, { first_name: 'asc' }, { id: 'asc' }]);
      assert.equal(query.skip, 24);
      assert.equal(query.take, 24);
      return [person];
    },
    count: async (query) => {
      assert.deepEqual(query.where, where);
      return 25;
    },
  } };
  const result = await peopleDirectory(tx, peopleQuery({ q: 'Morgan', role: 'actor', offset: '24' }));
  assert.equal(result.total, 25);
  assert.deepEqual(result.people.map(row => [row.id, row.displayName, row.roles]), [['person', 'Casey Morgan Test', ['actor', 'director']]]);
});

test('person names support distinct full and homepage names without changing legacy requirements', () => {
  const base = { firstName: 'Zendaya', lastName: 'Coleman', imageKey: 'people/portrait.png' };
  const fullName = 'Zendaya Maree Stoermer Coleman';
  assert.deepEqual(personInput({ ...base, fullName, homepageDisplayName: ' Zendaya ' }), {
    first_name: 'Zendaya', last_name: 'Coleman', image_key: base.imageKey,
    full_name: fullName, homepage_display_name: 'Zendaya',
  });
  assert.equal(personInput(base).homepage_display_name, undefined);
  assert.equal(personInput({ ...base, homepageDisplayName: null }).homepage_display_name, null);
  assert.throws(() => personInput({ ...base, homepageDisplayName: ' ' }), { status: 400 });
  const paths = openApiDocument.paths;
  const schema = paths['/admin/catalog/people'].post.requestBody.content['application/json'].schema;
  assert.deepEqual(schema.required, ['firstName', 'lastName', 'imageKey']);
  assert.equal(schema.properties.fullName.nullable, true);
  assert.equal(schema.properties.homepageDisplayName.nullable, true);
});

test('person images accept explicit null while requiring an opaque key for stored images', () => {
  const names = { firstName: 'Jane', lastName: 'Doe' };
  assert.equal(personInput({ ...names, imageKey: null }).image_key, null);
  assert.throws(() => personInput(names), { status: 400 });
  assert.throws(() => personInput({ ...names, imageKey: 'https://example.test/portrait.jpg' }), { status: 400 });
  const schema = openApiDocument.paths['/admin/catalog/people'].post.requestBody.content['application/json'].schema;
  assert.equal(schema.properties.imageKey.nullable, true);
});

test('catalog drafts normalize metadata and require access only for playable content', () => {
  const input = { title: ' فیلم ', slug: ' فیلم-یک ', access: 'free', country: [' IR ', 'ir'], language: [' FA '], year: 2026 };
  assert.deepEqual(draft(input, 'movie').data, {
    title: 'فیلم', countries: ['ir'], languages: ['fa'], release_year: 2026, imdb_score: undefined, age_rating: undefined, image_key: undefined,
    original_release_date: undefined,
  });
  assert.equal(draft(input, 'movie').slug, 'فیلم-یک');
  assert.throws(() => draft(input, 'series'), { status: 400 });
  assert.throws(() => draft({ ...input, year: 10000 }, 'movie'), { status: 400 });
  assert.throws(() => slug('../other'), { status: 400 });
});

test('catalog drafts declare admin-only operations and complete movie creation input', () => {
  const paths = openApiDocument.paths;
  for (const route of ['movies', 'series']) {
    assert.deepEqual(paths['/admin/catalog/' + route].post.security, [{ adminBearer: [] }]);
  }
  assert.deepEqual(paths['/admin/catalog/movies'].post.requestBody.content['application/json'].schema.required,
    ['title', 'slug', 'access']);
  const patch = paths['/admin/catalog/items/{id}'].patch.requestBody.content['application/json'].schema;
  assert.equal(patch.required, undefined);
  assert.equal(patch.minProperties, 1);
});

test('episode drafts require their own valid access setting and number', () => {
  const body = { title: 'Episode', slug: 'episode', episodeNumber: 1, access: 'subscription' };
  assert.equal(draft(body, 'episode').access, 'subscription');
  assert.throws(() => draft({ ...body, episodeNumber: -1 }, 'episode'), { status: 400 });
  assert.throws(() => draft({ ...body, access: undefined }, 'episode'), { status: 400 });
  assert.deepEqual(openApiDocument.paths['/admin/catalog/seasons/{id}/episodes'].post.security, [{ adminBearer: [] }]);
});

test('Coming Soon is an explicit movie or series status with a valid release date', () => {
  const body = { title: 'Preview', slug: 'preview', status: 'coming_soon' };
  assert.throws(() => draft(body, 'series'), { status: 400 });
  assert.throws(() => draft({ ...body, originalReleaseDate: '2027-02-29' }, 'series'), { status: 400 });
  const input = { ...body, originalReleaseDate: '2027-07-30', synopsis: ' Preview synopsis ' };
  assert.equal(draft(input, 'series').status, 'coming_soon');
  assert.equal(draft(input, 'series').synopsis, 'Preview synopsis');
  assert.equal(draft({ ...input, access: 'free' }, 'movie').data.original_release_date.toISOString(), '2027-07-30T00:00:00.000Z');
  assert.throws(() => draft({ ...input, access: 'free', episodeNumber: 1 }, 'episode'), { status: 400 });
});

test('OpenAPI documents guarded publication and public historical redirects', () => {
  const paths = openApiDocument.paths;
  assert.ok(paths['/admin/catalog/items/{id}/publish'].post.responses[409]);
  const redirect = paths['/catalog/series/{item}/seasons/{season}/episodes/{episode}'].get.responses[301];
  assert.deepEqual(redirect.headers['Cache-Control'].schema.enum, ['no-store']);
});

test('media metadata accepts only opaque file references and role assignments are unique', () => {
  assert.equal(opaqueFileKey('images/person.png'), 'images/person.png');
  for (const invalid of ['https://example.test/file', '../secret', '/tmp/file']) {
    assert.throws(() => opaqueFileKey(invalid), { status: 400 });
  }
  const personId = '00000000-0000-0000-0000-000000000001';
  assert.throws(() => creditInput({ credits: [{ personId, role: 'writer' }] }), { status: 400 });
  assert.throws(() => creditInput({ credits: Array(2).fill({ personId, role: 'actor' }) }), { status: 400 });
});

test('all six approved filters are documented and validated without widening public search', () => {
  const { get } = openApiDocument.paths['/catalog/search'];
  const parameters = get.parameters.map(parameter => parameter.name);
  for (const field of ['type', 'genre', 'country', 'year', 'ageRating', 'language']) assert.ok(parameters.includes(field));
  assert.deepEqual(get.parameters.find(parameter => parameter.name === 'type').schema.enum, ['movie', 'series']);
  const listing = openApiDocument.paths['/catalog/items'].get.parameters;
  assert.deepEqual(listing.find(parameter => parameter.name === 'type').schema.enum, ['movie', 'series', 'episode']);
  assert.equal(discoveryQuery({ country: 'IR', language: 'FA', year: '2024' }, false).year, 2024);
  assert.throws(() => discoveryQuery({ year: '2024.5' }, false), { status: 400 });
  assert.throws(() => discoveryQuery({ q: 'Episode' }, false), { status: 400 });
  assert.throws(() => discoveryQuery({ type: ['series', 'movie'] }, false), { status: 400 });
});
