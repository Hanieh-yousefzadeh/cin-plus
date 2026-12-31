import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { collectionOrder, collectionPage, collectionUpdate, saveCollectionOrder } from '../src/catalog/collections.ts';
import { openApiDocument } from '../src/openapi.ts';

test('collection validation rejects malformed pages, duplicate normalized IDs and client positions', () => {
  const id = randomUUID();
  assert.deepEqual(collectionPage({}), { limit: 18, offset: 0 });
  assert.deepEqual(collectionPage({ limit: '100', offset: '3' }), { limit: 100, offset: 3 });
  for (const value of [{ limit: '0' }, { limit: '101' }, { offset: '-1' }, { offset: ['1'] }, { page: '1' }]) {
    assert.throws(() => collectionPage(value), { status: 400 });
  }
  for (const value of [{ revision: '1', itemIds: [] }, { revision: -1, itemIds: [] },
    { revision: 0, itemIds: [id, id.toUpperCase()] }, { revision: 0, itemIds: [{ id, position: 1 }] },
    { revision: 0, itemIds: Array.from({ length: 501 }, randomUUID) }]) {
    assert.throws(() => collectionOrder(value), { status: 400 });
  }
  assert.deepEqual(collectionOrder({ revision: 2, itemIds: [] }), { revision: 2, ids: [] });
});

test('a stale revision cannot reach membership writes', async () => {
  const id = randomUUID();
  const tx = { collection: {
    updateMany: async ({ where, data }) => {
      assert.deepEqual(where, { id, deleted_at: null, revision: 2 });
      assert.deepEqual(data, { revision: { increment: 1 } });
      return { count: 0 };
    },
    findFirst: async () => ({ id }),
  } };
  await assert.rejects(saveCollectionOrder(tx, id, { revision: 2, ids: [] }), { status: 409 });
  tx.collection.findFirst = async () => null;
  await assert.rejects(saveCollectionOrder(tx, id, { revision: 2, ids: [] }), { status: 404 });
});

test('membership writes retain requested order and use the published movie/series predicate', async () => {
  const id = randomUUID();
  const movie = randomUUID();
  const series = randomUUID();
  const saved = [];
  const tx = {
    collection: {
      updateMany: async () => ({ count: 1 }),
      findFirst: async () => ({ id, items: saved }),
    },
    catalogItem: { findMany: async ({ where }) => {
      assert.deepEqual(where.AND[1], { kind: { in: ['movie', 'series'] } });
      assert.deepEqual(where.AND[0].published_at, { not: null });
      assert.equal(where.AND[0].deleted_at, null);
      return [{ id: movie, kind: 'movie' }, { id: series, kind: 'series' }];
    } },
    collectionItem: {
      deleteMany: async () => { saved.length = 0; },
      createMany: async ({ data }) => { saved.push(...data); },
    },
  };
  assert.deepEqual((await saveCollectionOrder(tx, id, { revision: 3, ids: [series, movie] })).itemIds, [series, movie]);
  assert.deepEqual(saved.map(({ catalog_kind, position }) => [catalog_kind, position]), [['series', 0], ['movie', 1]]);
  await assert.rejects(saveCollectionOrder(tx, id, { revision: 4, ids: [series, movie, randomUUID()] }), { status: 400 });
  assert.equal(saved.length, 2);
});

test('banner visibility can change independently of membership, publication, and artwork', () => {
  for (const visible of [false, true]) {
    const update = collectionUpdate({ revision: 4, homepageBannerVisible: visible });
    assert.equal(update.revision, 4);
    assert.deepEqual(JSON.parse(JSON.stringify(update.data)), { homepage_banner_visible: visible });
  }
  for (const value of [null, 'false', 0, []]) {
    assert.throws(() => collectionUpdate({ revision: 4, homepageBannerVisible: value }), { status: 400 });
  }
  assert.throws(() => collectionUpdate({ revision: 4, bannerKey: null }), { status: 400 });
});

test('OpenAPI declares public and authenticated collection operations', () => {
  const { paths } = openApiDocument;
  assert.ok(paths['/catalog/collections/{slug}'].get.responses['200']);
  assert.deepEqual(paths['/admin/catalog/collections/{id}/items'].put.security, [{ adminBearer: [] }]);
  assert.ok(paths['/admin/catalog/collections/{id}/items'].put.responses['409']);
  assert.deepEqual(paths['/admin/catalog/collections/{id}'].patch.security, [{ adminBearer: [] }]);
});
