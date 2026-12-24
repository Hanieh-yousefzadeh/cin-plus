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
import { discoveryQuery, peopleDirectory, peopleQuery, publicChildren, publicVisible } from '../src/catalog/discovery.ts';
import { openApiDocument } from '../src/openapi.ts';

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
