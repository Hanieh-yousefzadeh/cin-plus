import assert from 'node:assert/strict';
import { test } from 'node:test';
import { favoritePage, ratingScore } from '../src/interactions/input.ts';
import { openApiDocument } from '../src/openapi.ts';

test('favorite pagination validates a bounded limit and canonical UUID cursor', () => {
  const after = 'BBBBBBBB-0000-0000-0000-000000000000';
  assert.deepEqual(favoritePage({}), { after: undefined, limit: 20 });
  assert.deepEqual(favoritePage({ after, limit: '1' }), { after: after.toLowerCase(), limit: 1 });
  for (const query of [{ after: 'bad' }, { limit: '0' }, { limit: '101' }, { limit: '1.5' }, { limit: ['1'] }, { accountId: after }]) {
    assert.throws(() => favoritePage(query), { status: 400 });
  }
});

test('OpenAPI documents private reactions and public reaction counts', () => {
  const paths = openApiDocument.paths;
  for (const name of ['/me/favorites/{itemId}', '/catalog/items/{itemId}/like', '/catalog/items/{itemId}/dislike']) {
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
  assert.deepEqual(schema.properties.contentDislikeCount, { type: 'integer', minimum: 0 });
  assert.equal(schema.properties.viewerReaction, undefined);
  const viewer = paths['/catalog/items/{itemId}/interactions/me'].get;
  assert.deepEqual(viewer.security, [{ userBearer: [] }]);
  assert.ok(viewer.responses[401]);
  assert.deepEqual(viewer.responses[200].content['application/json'].schema.properties.viewerReaction,
    { type: 'string', nullable: true, enum: ['like', 'dislike', null] });
});

test('ratings validate integer inputs and document nullable public aggregates', () => {
  for (const score of [1, 2, 3, 4]) assert.equal(ratingScore({ score }), score);
  for (const body of [null, {}, [], { score: 0 }, { score: 5 }, { score: -1 }, { score: 1.5 }, { score: '2' },
    { score: 2, accountId: 'another-account' }]) assert.throws(() => ratingScore(body), { status: 400 });
  const paths = openApiDocument.paths;
  const write = paths['/catalog/items/{itemId}/rating'].put;
  assert.deepEqual(write.security, [{ userBearer: [] }]);
  assert.deepEqual(write.requestBody.content['application/json'].schema.properties.score, { type: 'integer', minimum: 1, maximum: 4 });
  assert.ok(write.responses[204]);
  assert.ok(write.responses[401]);
  const aggregate = paths['/catalog/items/{itemId}/interactions'].get.responses[200].content['application/json'].schema;
  assert.equal(aggregate.properties.ratingAverage.nullable, true);
  assert.deepEqual(aggregate.properties.ratingCount, { type: 'integer', minimum: 0 });
});

test('comment inputs reject spoofed authors and invalid cursors and document grouped paging', async () => {
  const { commentCursor, commentInput, moderationDecision } = await import('../src/interactions/comment-input.ts');
  const id = 'bbbbbbbb-0000-0000-0000-000000000000';
  const time = '2026-01-01T00:00:00.125Z';
  assert.deepEqual(commentInput({ body: ' متن ', parentId: id }), { body: 'متن', parentId: id });
  assert.throws(() => commentInput({ body: 'ok', accountId: id }), { status: 400 });
  assert.throws(() => commentInput({ body: 'a'.repeat(2001) }), { status: 400 });
  assert.deepEqual(commentCursor({ after: time + '~' + id }), { created_at: new Date(time), id });
  assert.throws(() => commentCursor({ after: '2026-02-31T00:00:00.125Z~' + id }), { status: 400 });
  assert.throws(() => moderationDecision({ status: 'pending' }), { status: 400 });
  const paths = openApiDocument.paths;
  const collection = paths['/catalog/items/{itemId}/comments'];
  assert.deepEqual(collection.post.security, [{ userBearer: [] }]);
  assert.equal(collection.get.responses[200].content['application/json'].schema.properties.items.maxItems, 5);
  assert.deepEqual(paths['/admin/comments/{commentId}/moderation'].patch.security, [{ adminBearer: [] }]);
});

test('OpenAPI scopes comment-like writes to user sessions and exposes counts on visible roots and replies', () => {
  const paths = openApiDocument.paths;
  const resource = paths['/catalog/items/{itemId}/comments/{commentId}/like'];
  for (const method of ['put', 'delete']) {
    assert.deepEqual(resource[method].security, [{ userBearer: [] }]);
    assert.ok(resource[method].responses[204]);
    assert.ok(resource[method].responses[404]);
    assert.ok(resource[method].responses[409]);
  }
  const entry = paths['/catalog/items/{itemId}/comments'].get.responses[200].content['application/json'].schema.properties.items.items;
  assert.ok(entry.required.includes('commentLikeCount'));
  assert.ok(entry.properties.replies.items.required.includes('commentLikeCount'));
});
