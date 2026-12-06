import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openApiDocument } from '../dist/openapi.js';

test('OpenAPI documents admin-only user status routes', () => {
  for (const [suffix, method] of [['/block', 'post'], ['/unblock', 'post'], ['', 'delete']]) {
    const operation = openApiDocument.paths[`/admin/users/{userId}${suffix}`][method];
    assert.deepEqual(operation.security, [{ adminBearer: [] }]);
    assert.deepEqual(operation.parameters, [{ name: 'userId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }]);
    for (const code of [204, 400, 401, 404, 409, 500, 503]) assert.ok(operation.responses[code]);
  }
});
