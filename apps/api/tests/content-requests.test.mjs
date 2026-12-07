import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contentRequestInput } from '../dist/content-requests/input.js';
import { openApiDocument } from '../dist/openapi.js';

test('content request input normalizes the title and preserves original casing', () => {
  assert.deepEqual(contentRequestInput({ title: '  Cafe\u0301  ', kind: 'movie', year: 2000, description: '  دوبله  ' }), {
    title: 'Café', normalizedTitle: 'café', kind: 'movie', year: 2000, description: 'دوبله',
  });
  assert.deepEqual(contentRequestInput({ title: 'تست', kind: 'series' }), {
    title: 'تست', normalizedTitle: 'تست', kind: 'series', year: null, description: null,
  });
});

test('content request input is closed and rejects invalid fields', () => {
  const valid = { title: 'Title', kind: 'movie' };
  for (const body of [null, [], {}, { title: 'Title' }, { kind: 'movie' },
    ...[{ accountId: 'spoofed' }, { catalogItemId: 'spoofed' }, { status: 'pending' },
      { title: ' ' }, { title: 'A'.repeat(251) }, { title: 'A\x00' }, { kind: 'episode' },
      { year: '2000' }, { year: 1.5 }, { year: 0 }, { year: 10000 }, { description: 1 },
      { description: 'A'.repeat(2001) }].map(extra => ({ ...valid, ...extra }))]) {
    assert.throws(() => contentRequestInput(body), { status: 400 });
  }
});

test('OpenAPI documents minimal receipts and has no user history route', () => {
  const path = openApiDocument.paths['/me/content-requests'];
  assert.deepEqual(Object.keys(path), ['post']);
  assert.deepEqual(path.post.security, [{ userBearer: [] }]);
  const request = path.post.requestBody.content['application/json'].schema;
  assert.deepEqual(request.required, ['title', 'kind']);
  assert.equal(request.additionalProperties, false);
  assert.deepEqual(request.properties.kind.enum, ['movie', 'series']);
  for (const code of ['200', '201']) {
    const response = path.post.responses[code].content['application/json'].schema;
    assert.deepEqual(Object.keys(response.properties), ['id']);
    assert.equal(response.additionalProperties, false);
  }
});
