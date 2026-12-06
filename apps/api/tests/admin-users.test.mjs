import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openApiDocument } from '../dist/openapi.js';

test('OpenAPI documents both admin-only user blocking routes', () => {
  for (const action of ['block', 'unblock']) {
    const { post } = openApiDocument.paths[`/admin/users/{userId}/${action}`];
    assert.deepEqual(post.security, [{ adminBearer: [] }]);
    assert.deepEqual(post.parameters, [{ name: 'userId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }]);
    for (const code of [204, 400, 401, 404, 409, 500, 503]) assert.ok(post.responses[code]);
  }
});
