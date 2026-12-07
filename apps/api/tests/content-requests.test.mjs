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

test('admin request validation accepts only final statuses and bounded, well-formed cursors', async () => {
  const { groupPage, requestDecision } = await import('../dist/content-requests/input.js');
  const id = 'b847f26e-97ca-43e3-8877-4787a512789f';
  assert.deepEqual(groupPage({}), { limit: 20, after: null });
  assert.deepEqual(groupPage({ limit: '100', after: '5:' + id }), { limit: 100, after: { count: 5, id } });
  for (const after of ['-1:' + id, '1.5:' + id, '01:' + id, '9007199254740992:' + id, '1:' + id + '\n', '4:bad', [id]]) {
    assert.throws(() => groupPage({ after }), { status: 400 });
  }
  assert.throws(() => groupPage({ limit: '101' }), { status: 400 });
  assert.equal(requestDecision({ status: 'accepted' }), 'accepted');
  assert.equal(requestDecision({ status: 'rejected' }), 'rejected');
  for (const body of [{ status: 'pending' }, { status: 'closed' }, {}, { status: 'accepted', adminId: id }]) {
    assert.throws(() => requestDecision(body), { status: 400 });
  }
});

test('admin OpenAPI declares admin-only security, closed decisions, and private requester variants', () => {
  const paths = openApiDocument.paths;
  const groups = paths['/admin/content-requests'].get;
  const requests = paths['/admin/content-requests/{groupId}/requests'].get;
  const decision = paths['/admin/content-requests/{groupId}/status'].patch;
  for (const route of [groups, requests, decision]) assert.deepEqual(route.security, [{ adminBearer: [] }]);
  const success = requests.responses[200].content['application/json'].schema;
  assert.deepEqual(success.properties.items.items.properties.requester.oneOf.map(entry => Object.keys(entry.properties)), [
    ['username'], ['label'],
  ]);
  assert.deepEqual(decision.requestBody.content['application/json'].schema.properties.status.enum, ['accepted', 'rejected']);
  assert.ok(decision.responses[409]);
  assert.ok(!decision.responses[204].content);
});
