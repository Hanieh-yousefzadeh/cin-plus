import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { createApp } from '../src/app.ts';
import { getDatabase, disconnectDatabase } from '../src/database.ts';
import { startHttpServer } from '../src/server.ts';
import { LocalMediaStorage } from '../src/media/storage.ts';
import { hlsFingerprint, sealOutput } from '../src/media/integrity.ts';
import { outputVersion } from '../src/media/delivery-files.ts';
import { appendManualPeriod } from '../src/subscription-periods/service.ts';
import { createSubscriptionOrder } from '../src/subscription-orders/service.ts';
import { mockPaymentSandbox } from '../src/subscription-payments/gateway.ts';
import { startSubscriptionPayment } from '../src/subscription-payments/service.ts';
import { verifySubscriptionPayment } from '../src/subscription-payments/verification.ts';
import { synchronizeReceiptRefunds } from '../src/finance/refunds.ts';

test('media entitlements and active transfer revocation across API instances', { timeout: 45_000 }, async t => {
  const url = new URL(process.env.TEST_DATABASE_URL);
  assert.equal(url.host + url.pathname, '127.0.0.1:55433/cin_plus_test');
  assert.equal(url.username, 'cin_plus_test');
  assert.ok(!url.search && !url.hash);
  const db = getDatabase(url.href);
  const [identity] = await db.$queryRaw`SELECT current_database() AS db, current_user AS role`;
  assert.deepEqual(identity, { db: 'cin_plus_test', role: 'cin_plus_test' });
  const root = await mkdtemp(join(tmpdir(), 'cin-delivery-'));
  const storage = new LocalMediaStorage(root);
  const sourceItems = [], users = [], servers = [];
  const adminId = randomUUID();
  const seriesId = randomUUID();
  const seasonId = randomUUID();
  const planId = randomUUID();
  t.after(async () => {
    try {
      await Promise.all(servers.map(server => server.shutdown()));
      await db.$transaction(async tx => {
        await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
        const userIds = { in: users };
        const orderIds = { in: (await tx.subscriptionOrder.findMany({ where: { user_id: userIds }, select: { id: true } })).map(row => row.id) };
        await tx.financialSms.deleteMany({ where: { receipt: { order_id: orderIds } } });
        await tx.subscriptionPeriod.deleteMany({ where: { user_id: userIds } });
        await tx.paymentRefund.deleteMany({ where: { receipt: { order_id: orderIds } } });
        await tx.paymentReceipt.deleteMany({ where: { order_id: orderIds } });
        await tx.idempotencyRecord.deleteMany({ where: { scope_key: userIds } });
        await tx.paymentAttempt.deleteMany({ where: { order_id: orderIds } });
        await tx.subscriptionOrder.deleteMany({ where: { id: orderIds } });
        await tx.subscriptionPlan.deleteMany({ where: { id: planId } });
        const items = { in: sourceItems };
        const release = { playable_id: items };
        await tx.downloadAsset.deleteMany({ where: { quality: { release } } });
        await tx.qualityOutput.deleteMany({ where: { release } });
        await tx.hlsPackage.deleteMany({ where: { release } });
        await tx.mediaRelease.deleteMany({ where: release });
        await tx.videoEdition.deleteMany({ where: { playable_id: items } });
        await tx.sourceFile.deleteMany({ where: { playable_id: items } });
        await tx.uploadSession.deleteMany({ where: { playable_id: items } });
        await tx.playableItem.deleteMany({ where: { catalog_item_id: items } });
        await tx.season.deleteMany({ where: { id: seasonId } });
        await tx.seriesDetail.deleteMany({ where: { catalog_item_id: seriesId } });
        await tx.catalogItem.deleteMany({ where: { id: { in: [...sourceItems, seriesId] } } });
        await tx.authSession.deleteMany({ where: { OR: [{ user_id: userIds }, { admin_id: adminId }] } });
        await tx.userAccount.deleteMany({ where: { id: userIds } });
        await tx.adminAccount.deleteMany({ where: { id: adminId } });
      });
    } finally {
      await disconnectDatabase();
      await rm(root, { recursive: true, force: true });
    }
  });

  async function session(owner, domain = 'user') {
    const token = randomBytes(32).toString('base64url');
    const id = randomUUID();
    const now = new Date();
    await db.authSession.create({ data: {
      id, domain, ...(domain === 'user' ? { user_id: owner } : { admin_id: owner }),
      token_digest: createHash('sha256').update(token).digest(), created_at: now, expires_at: new Date(+now + 120_000),
    } });
    return { id, user_id: owner, token };
  }
  async function user() {
    const id = randomUUID();
    users.push(id);
    await db.userAccount.create({ data: {
      id, username_key: id, mobile_key: id, mobile_verified_at: new Date(), registered_email_key: id + '@example.test',
      password_hash: 'fixture', status: 'active',
    } });
    return session(id);
  }
  await db.adminAccount.create({ data: { id: adminId, username_key: 'delivery-admin', password_hash: 'fixture' } });
  const admin = await session(adminId, 'admin');
  await db.catalogItem.create({ data: { id: seriesId, title: 'Series', kind: 'series', published_at: new Date() } });
  await db.seriesDetail.create({ data: { catalog_item_id: seriesId, kind: 'series' } });
  await db.season.create({ data: { id: seasonId, series_id: seriesId, season_number: 1, published_at: new Date() } });

  async function output(kind, access, episodeNumber) {
    const itemId = randomUUID(), editionId = randomUUID(), releaseId = randomUUID();
    const uploadId = randomUUID(), sourceId = randomUUID(), packageId = randomUUID();
    sourceItems.push(itemId);
    await db.catalogItem.create({ data: { id: itemId, kind, title: itemId, published_at: new Date() } });
    await db.playableItem.create({ data: { catalog_item_id: itemId, kind, access_level: access,
      ...(kind === 'episode' && { season_id: seasonId, episode_number: episodeNumber }) } });
    await db.uploadSession.create({ data: { id: uploadId, playable_id: itemId, size_expected: 1, part_bytes: 1,
      edition_kind: 'original', status: 'completed', expires_at: new Date(Date.now() + 1000) } });
    await db.sourceFile.create({ data: { id: sourceId, playable_id: itemId, upload_id: uploadId, size_bytes: 1,
      object_key: 'sources/' + sourceId } });
    await db.videoEdition.create({ data: { id: editionId, playable_id: itemId, edition_kind: 'original' } });
    await db.mediaRelease.create({ data: { id: releaseId, edition_id: editionId, playable_id: itemId, source_id: sourceId, status: 'active' } });
    await db.videoEdition.update({ where: { id: editionId }, data: { active_release_id: releaseId } });
    const prefix = 'outputs/' + releaseId;
    const rendition = randomUUID() + '/480';
    const master = prefix + '/master.m3u8', variant = prefix + '/' + rendition + '/stream.m3u8';
    const segment = prefix + '/' + rendition + '/00000.ts', mp4 = prefix + '/' + rendition + '/video.mp4';
    await storage.prepare(prefix + '/' + rendition);
    await storage.write(master, '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=10000\n' + rendition + '/stream.m3u8\n');
    const variantBody = '#EXTM3U\n#EXT-X-VERSION:6\n#EXT-X-TARGETDURATION:4\n#EXTINF:3,\n00000.ts\n#EXT-X-ENDLIST\n';
    await storage.write(variant, variantBody);
    await writeFile(storage.path(segment), Buffer.alloc(188 * 4096, 0x47));
    const mp4Bytes = access === 'free' ? Buffer.from('0123456789') : Buffer.alloc(1024 * 1024, 0x42);
    await writeFile(storage.path(mp4), mp4Bytes);
    await sealOutput(storage, segment, hlsFingerprint(segment, createHash('sha256').update(variantBody).digest('hex')));
    await sealOutput(storage, mp4);
    await db.hlsPackage.create({ data: { id: packageId, release_id: releaseId, manifest_key: master, health: 'healthy' } });
    await db.qualityOutput.create({ data: {
      id: randomUUID(), release_id: releaseId, resolution: 480, hls_package_id: packageId, hls_playlist_key: variant,
      hls_status: 'ready', download_status: 'ready', download: { create: { object_key: mp4, size_bytes: mp4Bytes.length, duration_ms: 3000 } },
    } });
    const base = `/media/${itemId}/editions/${editionId}/releases/${releaseId}`;
    const quality = base + '/hls/480/' + outputVersion(variant);
    return { itemId, editionId, releaseId, variant, segment, master, mp4,
      masterUrl: base + '/hls/master.m3u8', variantUrl: quality + '/stream.m3u8',
      segmentUrl: quality + '/segments/00000.ts', downloadUrl: base + '/downloads/480/' + outputVersion(mp4) + '/video.mp4' };
  }

  const paid = await output('episode', 'subscription', 1);
  const free = await output('movie', 'free');
  const subscriber = await user(), other = await user(), guestUser = await user();
  await appendManualPeriod(db, subscriber.user_id, { value: 1, unit: 'month' });
  await appendManualPeriod(db, other.user_id, { value: 1, unit: 'month' });
  const openRead = storage.openRead.bind(storage);
  let slow = false;
  let closedStreams = 0;
  storage.openRead = async key => {
    const file = await openRead(key);
    if (!file || !slow || ![paid.mp4, paid.segment].includes(key)) return file;
    return { ...file, async close() { await file.close(); closedStreams++; }, stream(range) {
      const input = file.stream(range);
      async function* pacing() {
        try {
          for await (const chunk of input) {
            for (let start = 0; start < chunk.length; start += 8192) {
              await pause(16);
              yield chunk.subarray(start, start + 8192);
            }
          }
        } finally { input.destroy(); }
      }
      const stream = Readable.from(pacing(), { objectMode: false, highWaterMark: 8192 });
      stream.once('close', () => input.destroy());
      return stream;
    } };
  };
  const app = () => createApp(undefined, undefined, undefined, undefined, storage);
  const writer = await startHttpServer('127.0.0.1', 0, app(), async () => {});
  const reader = await startHttpServer('127.0.0.1', 0, app(), async () => {});
  servers.push(writer, reader);
  const address = api => 'http://127.0.0.1:' + api.server.address().port;
  function request(path, token, options = {}, server = reader) {
    return fetch(address(server) + path, {
      ...options, signal: options.signal ?? AbortSignal.timeout(8000),
      headers: { ...options.headers, ...(token && { Authorization: 'Bearer ' + token }) },
    });
  }
  async function status(path, token, code, options) {
    const response = await request(path, token, options);
    assert.equal(response.status, code, path);
    await response.body?.cancel();
  }
  async function change(userId, operation) {
    const response = await request('/admin/users/' + userId + '/' + operation, admin.token, { method: 'POST' }, writer);
    assert.equal(response.status, 204);
  }

  await t.test('multiple byte ranges return all ten bytes and If-Range preserves single-range semantics', async () => {
    const multiple = await request(free.downloadUrl, undefined, { headers: { Range: 'bytes=0-1,4-5' } });
    const etag = multiple.headers.get('etag');
    assert.match(etag, /^"[A-Za-z0-9_-]{43}"$/);
    assert.equal(multiple.status, 200);
    assert.equal(multiple.headers.get('content-range'), null);
    assert.equal(multiple.headers.get('content-length'), '10');
    assert.equal(multiple.headers.get('accept-ranges'), 'bytes');
    assert.equal(await multiple.text(), '0123456789');

    for (const Range of ['bytes=0-1,,4-5', 'bytes= ,0-1,,, 4-5,']) {
      const result = await request(free.downloadUrl, undefined, { headers: { Range } });
      assert.equal(result.status, 200);
      assert.equal(result.headers.get('content-range'), null);
      assert.equal(result.headers.get('content-length'), '10');
      assert.equal(result.headers.get('etag'), etag);
      assert.equal(await result.text(), '0123456789');
    }

    const single = await request(free.downloadUrl, undefined, { headers: { Range: 'bytes=4-5', 'If-Range': etag } });
    assert.equal(single.status, 206);
    assert.equal(single.headers.get('content-range'), 'bytes 4-5/10');
    assert.equal(single.headers.get('content-length'), '2');
    assert.equal(single.headers.get('etag'), etag);
    assert.equal(await single.text(), '45');

    const invalid = await request(free.downloadUrl, undefined, { headers: { Range: 'bytes=10-' } });
    assert.equal(invalid.status, 416);
    assert.equal(invalid.headers.get('content-range'), 'bytes */10');
    assert.equal(invalid.headers.get('etag'), etag);
    assert.equal(await invalid.text(), '');

    const mismatch = await request(free.downloadUrl, undefined, { headers: { Range: 'bytes=4-5', 'If-Range': '"old"' } });
    assert.equal(mismatch.status, 200);
    assert.equal(mismatch.headers.get('content-range'), null);
    assert.equal(mismatch.headers.get('content-length'), '10');
    assert.equal(mismatch.headers.get('etag'), etag);
    assert.equal(await mismatch.text(), '0123456789');
  });

  await t.test('each endpoint checks publication, membership, account and actual subscription', async t => {
    for (const path of [free.masterUrl, free.variantUrl, free.segmentUrl, free.downloadUrl]) await status(path, undefined, 200);
    for (const path of [paid.masterUrl, paid.variantUrl, paid.segmentUrl, paid.downloadUrl]) {
      await status(path, undefined, 401);
      await status(path, admin.token, 401);
      await status(path, guestUser.token, 403);
      await status(path, subscriber.token, 200);
    }
    await status(paid.segmentUrl.replace(paid.itemId, free.itemId), subscriber.token, 404);
    await status(paid.segmentUrl.replace('/00000.ts', '/00001.ts'), subscriber.token, 404);
    await status('/' + paid.segment, subscriber.token, 404);
    await db.catalogItem.update({ where: { id: seriesId }, data: { published_at: null } });
    await status(paid.segmentUrl, subscriber.token, 404);
    await status(paid.downloadUrl, subscriber.token, 404);
    await db.catalogItem.update({ where: { id: seriesId }, data: { published_at: new Date() } });
    await db.season.update({ where: { id: seasonId }, data: { published_at: null } });
    await status(paid.masterUrl, subscriber.token, 404);
    await db.season.update({ where: { id: seasonId }, data: { published_at: new Date() } });
    await db.catalogItem.update({ where: { id: paid.itemId }, data: { published_at: null } });
    await status(paid.downloadUrl, subscriber.token, 404);
    await db.catalogItem.update({ where: { id: paid.itemId }, data: { published_at: new Date() } });
    await db.playableItem.update({ where: { catalog_item_id: paid.itemId }, data: { republish_required: true } });
    await status(paid.masterUrl, subscriber.token, 404);
    await status(paid.downloadUrl, subscriber.token, 206, { headers: { Range: 'bytes=1-20' } });
    await db.playableItem.update({ where: { catalog_item_id: paid.itemId }, data: { republish_required: false } });
    await storage.remove(free.segment);
    await t.test('denies a file symlink when the OS permits creating one', async linkTest => {
      try {
        await symlink(storage.path(paid.segment), storage.path(free.segment), 'file');
      } catch (error) {
        if (process.platform !== 'win32' || !['EPERM', 'EACCES'].includes(error.code)) throw error;
        linkTest.skip('This Windows account cannot create file symlinks');
        return;
      }
      try { await status(free.segmentUrl, undefined, 404); }
      finally { await storage.remove(free.segment); }
    });
    await status(free.segmentUrl, undefined, 404);
    await writeFile(storage.path(free.segment), Buffer.alloc(188, 0x47));
    // A Windows directory junction must not redirect a protected read.
    await symlink(storage.path('outputs/' + paid.releaseId), storage.path('alias'), 'junction');
    assert.equal(await storage.openRead('alias/master.m3u8'), null);
  });

  for (const [name, path, key] of [['master', paid.masterUrl, paid.master], ['quality', paid.variantUrl, paid.variant]]) {
    await t.test(name + ' playlist rechecks entitlement and active revision after the file read', async () => {
      const beforeRead = storage.openRead;
      async function whileReading(token, change, expected) {
        const entered = Promise.withResolvers();
        const release = Promise.withResolvers();
        storage.openRead = async candidate => {
          const file = await beforeRead(candidate);
          if (!file || candidate !== key) return file;
          const settled = release.promise;
          return { ...file, stream(range) {
            async function* pauseRead() {
              entered.resolve();
              await settled;
              yield* file.stream(range);
            }
            return Readable.from(pauseRead(), { objectMode: false });
          } };
        };
        const result = request(path, token);
        try {
          await Promise.race([entered.promise, result.then(() => assert.fail('playlist returned before the read was released'))]);
          await change();
        } finally {
          release.resolve();
          storage.openRead = beforeRead;
        }
        const response = await result;
        assert.equal(response.status, expected);
        const body = await response.text();
        if (expected === 200) assert.match(body, /^#EXTM3U/);
        else assert.doesNotMatch(body, /#EXTM3U/);
      }
      const viewer = await user();
      const period = await appendManualPeriod(db, viewer.user_id, { value: 1, unit: 'month' });
      assert.equal(period.status, 'appended');
      await db.subscriptionPeriod.update({ where: { id: period.id }, data: { starts_at: new Date(Date.now() - 60_000) } });
      const updateEnd = ends_at => db.subscriptionPeriod.update({ where: { id: period.id }, data: { ends_at } });
      // Start with valid entitlement, then put the end in the past while the file is being read.
      await whileReading(viewer.token, () => updateEnd(new Date(Date.now() - 1_000)), 403);
      await updateEnd(new Date(Date.now() + 60_000));
      await whileReading(viewer.token, () => updateEnd(new Date(Date.now() + 120_000)), 200);
      const revoked = await session(viewer.user_id);
      await whileReading(revoked.token, () => db.authSession.update({
        where: { id: revoked.id }, data: { revoked_at: new Date() },
      }), 401);
      try {
        await whileReading(viewer.token, () => db.videoEdition.update({
          where: { id: paid.editionId }, data: { active_release_id: null },
        }), 404);
      } finally {
        await db.videoEdition.update({ where: { id: paid.editionId }, data: { active_release_id: paid.releaseId } });
      }
    });
  }

  async function startSlow(path, token) {
    const response = await request(path, token);
    assert.equal(response.status, 200);
    const body = response.body.getReader();
    const first = await body.read();
    assert.ok(!first.done && first.value.length > 0);
    return { response, body, bytes: first.value.length };
  }
  async function expectCut({ response, body, bytes }) {
    let terminated = false;
    try {
      for (;;) {
        const chunk = await body.read();
        if (chunk.done) break;
        bytes += chunk.value.length;
      }
    } catch { terminated = true; }
    assert.ok(terminated && bytes < Number(response.headers.get('content-length')));
    await assert.rejects(body.read());
  }

  await t.test('blocking cuts an in-flight MP4, preserves another account, and restores access with a fresh session', async () => {
    slow = true;
    try {
      const [cut, unaffected] = await Promise.all([startSlow(paid.downloadUrl, subscriber.token), startSlow(paid.downloadUrl, other.token)]);
      await change(subscriber.user_id, 'block');
      await expectCut(cut);
      await status(paid.segmentUrl, subscriber.token, 401);
      let total = unaffected.bytes;
      for (;;) {
        const chunk = await unaffected.body.read();
        if (chunk.done) break;
        total += chunk.value.length;
      }
      assert.equal(total, Number(unaffected.response.headers.get('content-length')));
      await change(subscriber.user_id, 'unblock');
      await status(paid.downloadUrl, subscriber.token, 401);
      await status(paid.downloadUrl, (await session(subscriber.user_id)).token, 206, { headers: { Range: 'bytes=0-9' } });
    } finally { slow = false; }
  });

  await t.test('expiration cuts an in-flight HLS segment and a new request cannot reuse the session alone', async () => {
    const expiring = await user();
    const period = await appendManualPeriod(db, expiring.user_id, { value: 1, unit: 'month' });
    assert.equal(period.status, 'appended');
    await db.$executeRaw`UPDATE "SubscriptionPeriod" SET ends_at = clock_timestamp() + interval '650 milliseconds'
      WHERE id = ${period.id}::uuid`;
    slow = true;
    try {
      await expectCut(await startSlow(paid.segmentUrl, expiring.token));
      await status(paid.segmentUrl, expiring.token, 403);
    } finally { slow = false; }
  });

  await t.test('session logout cuts a transfer and client disconnect closes the file', async () => {
    const fresh = await session(other.user_id);
    slow = true;
    try {
      const active = await startSlow(paid.segmentUrl, fresh.token);
      const logout = await request('/auth/logout', fresh.token, { method: 'POST' }, writer);
      assert.equal(logout.status, 204);
      await expectCut(active);
      await status(paid.masterUrl, fresh.token, 401);
      const before = closedStreams;
      const client = await startSlow(paid.downloadUrl, other.token);
      await client.body.cancel();
      const until = performance.now() + 2000;
      while (closedStreams === before && performance.now() < until) await pause(20);
      assert.ok(closedStreams > before);
    } finally { slow = false; }
  });

  await t.test('an independently confirmed refund revokes an already open HLS segment', async () => {
    const buyer = await user();
    await db.subscriptionPlan.create({ data: { id: planId, name: 'Delivery plan', term: 'one_month', price_toman: 100, is_active: true } });
    const { order } = await createSubscriptionOrder(db, buyer, { planId, key: randomUUID() });
    const sandbox = mockPaymentSandbox({ NODE_ENV: 'test', SUBSCRIPTION_PAYMENT_GATEWAY: 'mock' });
    const { attempt } = await startSubscriptionPayment(db, buyer, { orderId: order.id, key: randomUUID() }, sandbox.gateway);
    await sandbox.settle(attempt.id, 'paid');
    assert.equal(await verifySubscriptionPayment(db, {
      attemptId: attempt.id, orderId: order.id, userId: buyer.user_id,
    }, sandbox.gateway), 'delivered');
    const receipt = await db.paymentReceipt.findFirstOrThrow({ where: { order_id: order.id } });
    slow = true;
    try {
      const active = await startSlow(paid.segmentUrl, buyer.token);
      await synchronizeReceiptRefunds(db, receipt.id, {
        provider: receipt.provider, merchantScope: receipt.merchant_scope,
        async verifyRefunds() {
          return { kind: 'confirmed', refunds: [{
            provider: receipt.provider, merchantScope: receipt.merchant_scope, receiptReference: receipt.receipt_ref,
            refundReference: randomUUID(), amount: receipt.amount, unit: receipt.unit, refundedAt: new Date(),
          }] };
        },
      });
      await expectCut(active);
      await status(paid.segmentUrl, buyer.token, 403);
    } finally { slow = false; }
  });
});
