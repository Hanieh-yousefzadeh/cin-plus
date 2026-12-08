import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openApiDocument } from '../dist/openapi.js';
import { periodHistoryStatus } from '../dist/subscription-periods/history.js';

test('subscription period history changes status at the exact half-open boundaries', () => {
  assert.equal(periodHistoryStatus(1000n, 2000n, 999n), 'queued');
  assert.equal(periodHistoryStatus(1000n, 2000n, 1000n), 'active');
  assert.equal(periodHistoryStatus(1000n, 2000n, 1999n), 'active');
  assert.equal(periodHistoryStatus(1000n, 2000n, 2000n), 'expired');
  assert.equal(periodHistoryStatus(2000n, 3000n, 2000n), 'active');
  assert.equal(periodHistoryStatus(null, null, 2000n), 'queued');
});

test('OpenAPI allows only private reads and the public subscription period fields', () => {
  const path = openApiDocument.paths['/me/subscription-periods'];
  assert.deepEqual(Object.keys(path), ['get']);
  const { get } = path;
  assert.deepEqual(get.security, [{ userBearer: [] }]);
  assert.deepEqual(get.parameters[0].schema, { type: 'integer', minimum: 1, maximum: 100, default: 20 });
  assert.equal(get.parameters[1].schema.format, 'uuid');
  const page = get.responses[200].content['application/json'].schema;
  assert.deepEqual(page.required, ['items', 'nextCursor']);
  assert.equal(page.additionalProperties, false);
  const item = page.properties.items.items;
  assert.deepEqual(item.required, ['id', 'status', 'startsAt', 'endsAt']);
  assert.equal(item.additionalProperties, false);
  assert.deepEqual(item.properties.status.enum, ['active', 'queued', 'expired']);
  assert.deepEqual(item.properties.startsAt, { type: 'string', format: 'date-time', nullable: true });
  assert.deepEqual(item.properties.endsAt, item.properties.startsAt);
});
