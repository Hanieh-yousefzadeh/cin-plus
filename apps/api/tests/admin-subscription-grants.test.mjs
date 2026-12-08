import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openApiDocument } from '../dist/openapi.js';

test('manual subscription OpenAPI requires Super Admin, a reason and an idempotency key', () => {
  for (const [path, action] of [['grants', 'grant'], ['extensions', 'extend']]) {
    const route = openApiDocument.paths['/admin/users/{userId}/subscription-' + path];
    assert.deepEqual(Object.keys(route), ['post']);
    assert.deepEqual(route.post.security, [{ adminBearer: [] }]);
    assert.deepEqual(route.post.parameters.map(({ name, required }) => [name, required]),
      [['userId', true], ['Idempotency-Key', true]]);
    const input = route.post.requestBody.content['application/json'].schema;
    assert.deepEqual(input.required, ['duration', 'reason']);
    assert.equal(input.additionalProperties, false);
    for (const status of [200, 201]) {
      const result = route.post.responses[status].content['application/json'].schema;
      assert.deepEqual(result.required, ['periodId', 'userId', 'operation', 'duration', 'startsAt', 'endsAt']);
      assert.deepEqual(result.properties.operation.enum, [action]);
      assert.equal(result.properties.startsAt.nullable, true);
    }
    for (const status of [400, 401, 404, 409]) assert.ok(route.post.responses[status]);
  }
});
