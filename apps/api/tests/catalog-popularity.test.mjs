import assert from 'node:assert/strict';
import { test } from 'node:test';
import { discover, discoveryQuery, publicVisible } from '../src/catalog/discovery.ts';
import { finishConsumption, finishTransfer, qualifiesWatch, recordWatch } from '../src/media/consumption.ts';

test('genre and series type filter the complete public catalog', async () => {
  const tx = { catalogItem: {
    findMany: async ({ where }) => {
      assert.deepEqual(where.AND[0], publicVisible);
      assert.equal(where.AND[1].kind, 'series');
      assert.deepEqual(where.genres, { some: { genre: { name: 'Drama' } } });
      return [];
    },
    count: async () => 0,
  } };
  assert.equal((await discover(tx, discoveryQuery({ type: 'series', genreName: 'Drama' }, false))).total, 0);
});

test('IMDb ranking excludes missing scores and caps global pagination at 250', async () => {
  const tx = { catalogItem: {
    findMany: async ({ where, orderBy, take, skip }) => {
      assert.deepEqual(where.AND[0], publicVisible);
      assert.deepEqual(where.imdb_score, { not: null });
      assert.deepEqual(orderBy, [{ imdb_score: 'desc' }, { title: 'asc' }, { id: 'asc' }]);
      assert.equal(take, 10);
      assert.equal(skip, 240);
      return [];
    },
    count: async () => 300,
  } };
  const query = discoveryQuery({ type: 'movie', ranking: 'imdb', offset: '240', limit: '24' }, false);
  assert.equal((await discover(tx, query)).total, 250);
  assert.deepEqual((await discover(tx, { ...query, offset: 250 })).items, []);
});

test('popularity orders the visible catalog globally before fetching page cards', async () => {
  const make = id => ({ id, kind: 'series', urls: [{ slug_key: id }], genres: [], trailer: null });
  const tx = {
    catalogItem: { findMany: async ({ where, select }) => {
      if (select) {
        assert.equal(where.AND[1].kind, 'series');
        return ['a', 'b', 'c'].map(make);
      }
      assert.deepEqual(where.id.in, ['c', 'a']);
      return ['a', 'c'].map(make);
    } },
    $queryRaw: async strings => {
      const sql = strings.join('?');
      assert.match(sql, /COUNT\(DISTINCT account_id\)/);
      assert.match(sql, /interval '720 hours'/);
      assert.match(sql, /ORDER BY floor\(log\(2, 1 \+ watches \+ downloads\)\) DESC,[\s\S]*reaction = 'like'\) DESC,[\s\S]*watches \+ downloads DESC, item_id ASC/);
      return ['b', 'c', 'a'].map(id => ({ id }));
    },
  };
  const result = await discover(tx, discoveryQuery({ type: 'series', ranking: 'popular', offset: '1' }, false));
  assert.deepEqual(result.items.map(item => item.id), ['c', 'a']);
  assert.equal(result.total, 3);
});

test('watch rejects seeking over most of the title or reporting too early', () => {
  assert.equal(qualifiesWatch(100000, 79990, 80000), false);
  assert.equal(qualifiesWatch(100000, 80000, 79990), false);
  assert.equal(qualifiesWatch(100000, 80000, 80000), true);
  assert.equal(qualifiesWatch(100000, 1000, 100000), false);
  assert.equal(qualifiesWatch(100000, 100000, 1000), false);
  assert.equal(qualifiesWatch(100000, Infinity, 100000), false);
});

test('download acknowledgment persists before transfer and credits once after transfer', async () => {
  const session = { expected: 500n, transferred: false, acknowledged: false, credited: false };
  const writes = [];
  const db = { $transaction: operation => operation({
    $queryRaw: async () => session ? [session] : [],
    $executeRaw: async parts => {
      const sql = parts.join('?');
      writes.push(sql);
      if (sql.includes('SET acknowledged')) session.acknowledged = true;
      if (sql.includes('SET transferred')) session.transferred = true;
      if (sql.includes('SET credited')) session.credited = true;
    },
  }) };
  const send = amount => finishConsumption(db, 'account', { itemId: 'item', releaseId: 'release' }, 'download', 'id', amount);
  await assert.rejects(send(499n), { status: 409 });
  assert.equal(await send(500n), false);
  assert.equal(writes.length, 1);
  await finishTransfer(db, 'account', { itemId: 'item', releaseId: 'release' }, 'id');
  assert.match(writes[2], /COALESCE\(s.series_id, p.catalog_item_id\)/);
  assert.match(writes[2], /ON CONFLICT \(item_id, account_id, kind, day\)/);
  assert.equal(await send(500n), true);
  assert.equal(writes.length, 4);
});

test('qualifying played report requires timed progress overlapping delivered HLS ranges', async () => {
  const media = { itemId: 'item', releaseId: 'release' };
  const session = { evidence: {}, now: 0, credited: false };
  let credits = 0;
  const db = { $transaction: operation => operation({
    $queryRaw: async () => [session],
    $executeRaw: async (parts, value) => {
      const sql = parts.join('?');
      if (sql.includes('SET evidence')) session.evidence = JSON.parse(value);
      if (sql.includes('INSERT INTO')) credits++;
      if (sql.includes('SET credited')) session.credited = true;
    },
  }) };
  const record = event => recordWatch(db, 'account', media, 'id', event);
  const complete = () => finishConsumption(db, 'account', media, 'watch', 'id', 80000n);
  await assert.rejects(complete(), { status: 409 });
  await record({ type: 'master' });
  await record({ type: 'variant', key: '720', duration: 100000 });
  await record({ type: 'segment', key: '720', range: [0, 40000] });
  await record({ type: 'variant', key: '1080', duration: 100000 });
  await record({ type: 'segment', key: '1080', range: [0, 40000] });
  await record({ type: 'progress', position: 0 });
  session.now = 5000;
  await record({ type: 'progress', position: 80000 }); // Seek, no qualifying progress.
  await assert.rejects(complete(), { status: 409 });
  await record({ type: 'segment', key: '1080', range: [40000, 80000] });
  for (let position = 0; position <= 80000; position += 5000) {
    session.now += 5000;
    await record({ type: 'progress', position });
  }
  assert.equal(await complete(), true);
  assert.equal(await complete(), true);
  assert.equal(credits, 1);
});
