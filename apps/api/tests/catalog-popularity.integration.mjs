import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { getDatabase, disconnectDatabase } from '../src/database.ts';
import { discover, discoveryQuery } from '../src/catalog/discovery.ts';
import { beginConsumption, finishConsumption, finishTransfer } from '../src/media/consumption.ts';

test('popularity SQL and receipt ordering on isolated PostgreSQL temporary tables', async () => {
  const url = URL.parse(process.env.TEST_DATABASE_URL ?? '');
  assert.ok(url && ['postgres:', 'postgresql:'].includes(url.protocol) && url.hostname === '127.0.0.1'
    && url.port === '55433' && url.username === 'cin_plus_test' && url.pathname === '/cin_plus_test'
    && !url.search && !url.hash, 'Requires the isolated Compose test database');
  const db = getDatabase(url.href);
  try {
    await db.$transaction(async tx => {
      const [target] = await tx.$queryRaw`SELECT current_database() AS db, current_user AS role`;
      assert.deepEqual(target, { db: 'cin_plus_test', role: 'cin_plus_test' });
      await tx.$executeRaw`CREATE TEMP TABLE "CatalogConsumption" (
        item_id uuid, account_id uuid, kind text, day date, completed_at timestamptz DEFAULT now(),
        PRIMARY KEY (item_id, account_id, kind, day)) ON COMMIT DROP`;
      await tx.$executeRaw`CREATE TEMP TABLE "ConsumptionSession" (
        id uuid PRIMARY KEY, account_id uuid, item_id uuid, release_id uuid, kind text, expected bigint,
        started_at timestamptz DEFAULT now(), transferred boolean DEFAULT false, acknowledged boolean DEFAULT false,
        credited boolean DEFAULT false, evidence jsonb DEFAULT '{}') ON COMMIT DROP`;
      await tx.$executeRaw`CREATE TEMP TABLE "PlayableItem" (catalog_item_id uuid PRIMARY KEY, season_id uuid) ON COMMIT DROP`;
      await tx.$executeRaw`CREATE TEMP TABLE "Season" (id uuid PRIMARY KEY, series_id uuid) ON COMMIT DROP`;
      await tx.$executeRaw`CREATE TEMP TABLE "ContentLike" (catalog_item_id uuid, reaction text) ON COMMIT DROP`;
      const [preferred, higher, expired, hidden, series, episode, season, release, watcher] = Array.from({ length: 9 }, randomUUID);
      const media = { itemId: episode, releaseId: release };
      const receiptDb = {
        $transaction: operation => operation(tx),
        $executeRaw: tx.$executeRaw.bind(tx),
      };
      await tx.$executeRaw`INSERT INTO "Season" VALUES (${season}::uuid, ${series}::uuid)`;
      await tx.$executeRaw`INSERT INTO "PlayableItem" VALUES (${episode}::uuid, ${season}::uuid)`;
      const receipt = await beginConsumption(receiptDb, watcher, media, 'download', 100n);
      await assert.rejects(finishConsumption(receiptDb, randomUUID(), media, 'download', receipt, 100n), { status: 409 });
      assert.equal(await finishConsumption(receiptDb, watcher, media, 'download', receipt, 100n), false);
      assert.equal((await tx.$queryRaw`SELECT count(*)::int AS n FROM "CatalogConsumption"`)[0].n, 0);
      await finishTransfer(receiptDb, watcher, media, receipt);
      await finishTransfer(receiptDb, watcher, media, receipt);
      assert.equal(await finishConsumption(receiptDb, watcher, media, 'download', receipt, 100n), true);
      const second = await beginConsumption(receiptDb, watcher, media, 'download', 100n);
      await finishTransfer(receiptDb, watcher, media, second);
      assert.equal(await finishConsumption(receiptDb, watcher, media, 'download', second, 100n), true);
      assert.deepEqual(await tx.$queryRaw`SELECT item_id, count(*)::int AS n,
        bool_and(day = (now() AT TIME ZONE 'UTC')::date) AS utc FROM "CatalogConsumption" GROUP BY item_id`,
      [{ item_id: series, n: 1, utc: true }]);
      const old = await beginConsumption(receiptDb, watcher, media, 'download', 100n);
      await tx.$executeRaw`UPDATE "ConsumptionSession" SET started_at = now() - interval '25 hours' WHERE id = ${old}::uuid`;
      await assert.rejects(finishConsumption(receiptDb, watcher, media, 'download', old, 100n), { status: 409 });
      for (const [id, accounts, age] of [[preferred, 3, '720 hours'], [higher, 6, '0 hours'],
        [expired, 8, '720 hours 1 microsecond'], [hidden, 8, '0 hours']]) {
        for (let i = 0; i < accounts; i++) {
          await tx.$executeRaw`INSERT INTO "CatalogConsumption" VALUES
            (${id}::uuid, ${randomUUID()}::uuid, 'watch', (now() AT TIME ZONE 'UTC')::date, now() - ${age}::interval)`;
        }
      }
      await tx.$executeRaw`INSERT INTO "ContentLike" VALUES (${preferred}::uuid, 'like')`;
      // Use fixture catalog candidates to isolate the actual production ranking SQL from existing catalog data.
      const make = id => ({ id, kind: id === series ? 'series' : 'movie', urls: [{ slug_key: id }], trailer: null, genres: [] });
      const discovery = {
        $queryRaw: tx.$queryRaw.bind(tx),
        catalogItem: { findMany: async ({ where, select }) => select
          ? (where.AND[1].kind === 'series' ? [series] : [preferred, higher, expired]).map(make)
          : where.id.in.map(make) },
      };
      const movies = discoveryQuery({ type: 'movie', ranking: 'popular', limit: '1' }, false);
      const first = await discover(discovery, movies);
      assert.deepEqual([first.total, first.items[0].id], [2, preferred]);
      assert.equal((await discover(discovery, { ...movies, offset: 1 })).items[0].id, higher);
      assert.equal((await discover(discovery, discoveryQuery({ type: 'series', ranking: 'popular' }, false))).items[0].id, series);
    });
  } finally { await disconnectDatabase(); }
});
