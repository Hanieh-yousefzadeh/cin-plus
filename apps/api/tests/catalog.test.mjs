import assert from 'node:assert/strict';
import { test } from 'node:test';
import { draft, slug } from '../dist/catalog/input.js';
import { openApiDocument } from '../dist/openapi.js';

test('catalog drafts normalize metadata and require access only for playable content', () => {
  const input = { title: ' فیلم ', slug: ' فیلم-یک ', access: 'free', country: [' IR ', 'ir'], language: [' FA '], year: 2026 };
  assert.deepEqual(draft(input, 'movie').data, {
    title: 'فیلم', countries: ['ir'], languages: ['fa'], release_year: 2026, age_rating: undefined, image_key: undefined,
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
});
