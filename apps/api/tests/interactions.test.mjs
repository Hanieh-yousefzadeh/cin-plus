import assert from 'node:assert/strict';
import { test } from 'node:test';
import { favoritePage } from '../dist/interactions/input.js';
import { openApiDocument } from '../dist/openapi.js';

test('favorite pagination validates a bounded limit and canonical UUID cursor', () => {
  const after = 'BBBBBBBB-0000-0000-0000-000000000000';
  assert.deepEqual(favoritePage({}), { after: undefined, limit: 20 });
  assert.deepEqual(favoritePage({ after, limit: '1' }), { after: after.toLowerCase(), limit: 1 });
  for (const query of [{ after: 'bad' }, { limit: '0' }, { limit: '101' }, { limit: '1.5' }, { limit: ['1'] }, { accountId: after }]) {
    assert.throws(() => favoritePage(query), { status: 400 });
  }
});

test('OpenAPI documents private reactions and public content-like counts', () => {
  const paths = openApiDocument.paths;
  for (const name of ['/me/favorites/{itemId}', '/catalog/items/{itemId}/like']) {
    for (const method of ['put', 'delete']) {
      assert.deepEqual(paths[name][method].security, [{ userBearer: [] }]);
      assert.ok(paths[name][method].responses[204]);
      assert.ok(paths[name][method].responses[404]);
      assert.equal(paths[name][method].requestBody, undefined);
    }
  }
  assert.deepEqual(paths['/me/favorites'].get.security, [{ userBearer: [] }]);
  assert.equal(paths['/catalog/items/{itemId}/interactions'].get.security, undefined);
  const schema = paths['/catalog/items/{itemId}/interactions'].get.responses[200].content['application/json'].schema;
  assert.deepEqual(schema.properties.contentLikeCount, { type: 'integer', minimum: 0 });
});
