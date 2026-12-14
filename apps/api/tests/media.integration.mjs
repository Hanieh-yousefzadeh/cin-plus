import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { replaceMediaProcess } from './fixtures/media-process.mjs';
import { createApp } from '../src/app.ts';
import { disconnectDatabase, getDatabase } from '../src/database.ts';
import { claimJob, finishJob, releaseCancelledLease } from '../src/media/jobs.ts';
import { playbackReady, refreshMedia } from '../src/media/outputs.ts';
import { maintainMedia, processNext } from '../src/media/worker.ts';
import { cleanupTemporary } from '../src/media/operations.ts';
import { LocalMediaStorage } from '../src/media/storage.ts';
import { startHttpServer } from '../src/server.ts';

test('Media API on isolated PostgreSQL', { timeout: 60000 }, async t => {
  const url = new URL(process.env.TEST_DATABASE_URL);
  assert.equal(`${url.hostname}:${url.port}${url.pathname}`, '127.0.0.1:55433/cin_plus_test');
  assert.equal(url.username, 'cin_plus_test');
  assert.equal(url.search, '');
  const db = getDatabase(url.href);
  const [identity] = await db.$queryRaw`SELECT current_database() AS db, current_user AS role`;
  assert.deepEqual(identity, { db: 'cin_plus_test', role: 'cin_plus_test' });
  const root = await mkdtemp(join(tmpdir(), 'cin-media-'));
  const storage = new LocalMediaStorage(root);
  const adminId = randomUUID();
  const userId = randomUUID();
  const apiToken = randomBytes(32).toString('base64url');
  const items = [];
  let shutdown;
  t.after(async () => {
    try {
      await db.adminNotification.deleteMany({ where: { admin_id: adminId } });
      await db.videoEdition.updateMany({ where: { playable_id: { in: items } }, data: { active_release_id: null } });
      const releases = await db.mediaRelease.findMany({ where: { playable_id: { in: items } }, select: { id: true } });
      const releaseIds = releases.map(row => row.id);
      const jobs = await db.processingJob.findMany({ where: { release_id: { in: releaseIds } }, orderBy: { queue_number: 'desc' } });
      for (const job of jobs) await db.processingJob.delete({ where: { id: job.id } });
      await db.downloadAsset.deleteMany({ where: { quality: { release_id: { in: releaseIds } } } });
      await db.qualityOutput.deleteMany({ where: { release_id: { in: releaseIds } } });
      await db.hlsPackage.deleteMany({ where: { release_id: { in: releaseIds } } });
      await db.mediaRelease.deleteMany({ where: { id: { in: releaseIds } } });
      await db.videoEdition.deleteMany({ where: { playable_id: { in: items } } });
      await db.uploadSession.updateMany({ where: { playable_id: { in: items }, subtitle_source_id: { not: null } },
        data: { subtitle_source_id: null, edition_kind: 'original' } });
      await db.sourceFile.deleteMany({ where: { playable_id: { in: items } } });
      await db.uploadPart.deleteMany({ where: { upload: { playable_id: { in: items } } } });
      await db.uploadSession.deleteMany({ where: { playable_id: { in: items } } });
      await db.urlRecord.deleteMany({ where: { catalog_item_id: { in: items } } });
      await db.playableItem.deleteMany({ where: { catalog_item_id: { in: items } } });
      await db.catalogItem.deleteMany({ where: { id: { in: items } } });
      await db.authSession.deleteMany({ where: { admin_id: adminId } });
      await db.authSession.deleteMany({ where: { user_id: userId } });
      await db.userAccount.deleteMany({ where: { id: userId } });
      await db.adminAccount.deleteMany({ where: { id: adminId } });
    } finally {
      await rm(root, { recursive: true, force: true });
      if (shutdown) await shutdown();
      else await disconnectDatabase();
    }
  });
  await db.adminAccount.create({ data: { id: adminId, username_key: 'media-test', password_hash: 'fixture' } });
  await db.authSession.create({ data: { id: randomUUID(), admin_id: adminId, domain: 'admin',
    token_digest: createHash('sha256').update(apiToken).digest(), created_at: new Date(), expires_at: new Date(Date.now() + 120000) } });
  const api = await startHttpServer('127.0.0.1', 0, createApp(undefined, undefined, undefined, storage), disconnectDatabase);
  shutdown = api.shutdown;
  const origin = 'http://127.0.0.1:' + api.server.address().port;
  async function call(path, method, body, token = apiToken) {
    const binary = Buffer.isBuffer(body);
    const response = await fetch(origin + path, { method, signal: AbortSignal.timeout(10000), headers: {
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(body ? { 'Content-Type': binary ? 'application/octet-stream' : 'application/json' } : {}),
    }, body: binary ? body : body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: response.headers.get('content-type')?.includes('json') ? await response.json() : null };
  }

  async function createMovie() {
    const result = await call('/admin/catalog/movies', 'POST', { title: 'Media fixture', slug: randomUUID(), access: 'free' });
    assert.equal(result.status, 201);
    items.push(result.data.id);
    return result.data.id;
  }
  const movie = await createMovie();
  const uploads = `/admin/media/items/${movie}/uploads`;
  const previous = process.env.MEDIA_PART_BYTES;
  process.env.MEDIA_PART_BYTES = '4';
  t.after(() => { if (previous === undefined) delete process.env.MEDIA_PART_BYTES; else process.env.MEDIA_PART_BYTES = previous; });

  let initialJobs;
  await t.test('resumes independent chunks, rejects conflicts and completes once', async () => {
    assert.equal((await call(uploads, 'POST', { sizeBytes: '7', edition: 'original' }, null)).status, 401);
    const newUpload = await call(uploads, 'POST', { sizeBytes: '7', edition: 'original' });
    assert.equal(newUpload.status, 201);
    const path = uploads + '/' + newUpload.data.id;
    assert.equal((await call(path + '/parts/2', 'PUT', Buffer.from('xyz'))).status, 204);
    const progress = await call(path);
    assert.deepEqual(progress.data.acceptedParts, [2]);
    assert.equal(progress.data.receivedBytes, '3');
    assert.equal((await call(path + '/complete', 'POST')).status, 409);
    assert.equal((await call(path + '/parts/2', 'PUT', Buffer.from('xyz'))).status, 204);
    const registeredFiles = await storage.list('uploads/' + newUpload.data.id);
    assert.equal((await call(path + '/parts/2', 'PUT', Buffer.from('abc'))).status, 409);
    assert.deepEqual(await storage.list('uploads/' + newUpload.data.id), registeredFiles);
    const differentMovie = await createMovie();
    assert.equal((await call(path.replace(movie, differentMovie))).status, 404);
    const contenders = await Promise.all(['abcd', 'ABCD'].map(part => call(path + '/parts/1', 'PUT', Buffer.from(part))));
    assert.deepEqual(contenders.map(entry => entry.status).sort(), [204, 409]);
    assert.equal((await storage.list('uploads/' + newUpload.data.id)).length, 2);
    const [one, two] = await Promise.all([call(path + '/complete', 'POST'), call(path + '/complete', 'POST')]);
    assert.equal(one.status, 200);
    assert.equal(two.status, 200);
    assert.deepEqual(one.data, two.data);
    assert.equal(one.data.jobIds.length, 2);
    const jobs = await db.processingJob.findMany({ where: { id: { in: one.data.jobIds } }, orderBy: { queue_number: 'asc' } });
    initialJobs = jobs.map(job => job.id);
    const source = await db.sourceFile.findUniqueOrThrow({ where: { id: one.data.sourceId } });
    assert.match(await readFile(storage.path(source.object_key), 'utf8'), /^(abcd|ABCD)xyz$/);
    assert.equal(await db.processingJob.count({ where: { source_id: source.id } }), 2);
    const foreignUpload = await call(uploads, 'POST', { sizeBytes: '1', edition: 'original' });
    assert.equal(foreignUpload.status, 201);
    await assert.rejects(db.sourceFile.create({ data: { id: randomUUID(), playable_id: differentMovie,
      upload_id: foreignUpload.data.id, object_key: 'wrong', size_bytes: 1n } }), { code: 'P2003' });
    await assert.rejects(db.$executeRaw`INSERT INTO "UploadPart"
      (upload_id,part_number,size_bytes,storage_part_ref,checksum)
      VALUES (${foreignUpload.data.id}::uuid,0,1,'invalid-part','invalid')`, /MediaUploadPart_shape/);
  });
  await t.test('claims in FIFO order, rejects late results and retries at the tail', async () => {
    const [left, right] = await Promise.all([claimJob(db, 2, 30000), claimJob(db, 2, 30000)]);
    assert.deepEqual(new Set([left.id, right.id]), new Set(initialJobs));
    const started = await db.processingJob.findMany({ where: { id: { in: initialJobs } },
      orderBy: [{ started_at: 'asc' }, { queue_number: 'asc' }] });
    assert.deepEqual(started.map(job => job.id), initialJobs);
    assert.equal(await claimJob(db, 2, 30000), null);
    const editionsPath = `/admin/media/items/${movie}/editions`;
    assert.deepEqual((await call(editionsPath)).data[0].cancelJobIds, initialJobs);
    const path = id => `/admin/media/items/${movie}/jobs/${id}`;
    assert.equal((await call(path(left.id) + '/cancel', 'POST')).status, 204);
    assert.equal(await finishJob(db, left, () => assert.fail('Cancelled attempt wrote a result')), false);
    assert.ok((await db.processingJob.findUniqueOrThrow({ where: { id: left.id } })).lease_until);
    await releaseCancelledLease(db, left);
    await db.processingJob.update({ where: { id: right.id }, data: { lease_until: new Date(0) } });
    assert.equal(await claimJob(db, 2, 30000), null);
    assert.equal(await finishJob(db, right, () => assert.fail('Expired attempt wrote a result')), false);
    assert.equal(await db.adminNotification.count({ where: { job_id: right.id, kind: 'processing_failed' } }), 1);
    const available = (await call(editionsPath)).data[0];
    assert.deepEqual(available.cancelJobIds, []);
    assert.deepEqual(available.retryJobIds, initialJobs);
    const waiting = await call(uploads, 'POST', { sizeBytes: '4', edition: 'persian_dubbed' });
    assert.equal(waiting.status, 201);
    const waitingPath = uploads + '/' + waiting.data.id;
    assert.equal((await call(waitingPath + '/parts/1', 'PUT', Buffer.from('test'))).status, 204);
    const queued = await call(waitingPath + '/complete', 'POST');
    assert.equal(queued.status, 200);
    const lastBeforeRetry = await db.processingJob.findFirstOrThrow({ orderBy: { queue_number: 'desc' } });
    for (const job of [left, right]) {
      const [one, two] = await Promise.all([call(path(job.id) + '/retry', 'POST'), call(path(job.id) + '/retry', 'POST')]);
      assert.equal(one.status, 202);
      assert.deepEqual(one, two);
      const attempt = await db.processingJob.findUniqueOrThrow({ where: { id: one.data.id } });
      assert.equal(attempt.predecessor_id, job.id);
      assert.ok(attempt.queue_number > lastBeforeRetry.queue_number);
    }
    for (const id of queued.data.jobIds) assert.equal((await call(path(id) + '/cancel', 'POST')).status, 204);
  });
  await t.test('generates real FFmpeg outputs, validates replacements and enforces manual media recovery', async t => {
    const fixture = join(root, 'test.mp4');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=1280x720:d=1',
      '-threads', '2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', fixture]);
    const video = await readFile(fixture);
    process.env.MEDIA_PART_BYTES = String(1024 * 1024);
    async function upload(data, edition, subtitleSourceId) {
      const created = await call(uploads, 'POST', { sizeBytes: String(data.length), edition, subtitleSourceId });
      assert.equal(created.status, 201);
      const path = uploads + '/' + created.data.id;
      assert.equal((await call(path + '/parts/1', 'PUT', data)).status, 204);
      const completed = await call(path + '/complete', 'POST');
      assert.equal(completed.status, 200);
      return completed.data;
    }
    async function active(edition = 'original') {
      const result = await db.videoEdition.findUniqueOrThrow({
        where: { playable_id_edition_kind: { playable_id: movie, edition_kind: edition } },
        include: { active: { include: { hls: true, qualities: { orderBy: { resolution: 'asc' }, include: { download: true } } } } },
      });
      return result.active;
    }
    const step = () => processNext(db, storage, 1, 10000);
    await step();
    await step();
    const publish = () => call('/admin/catalog/items/' + movie + '/publish', 'POST');
    assert.equal((await publish()).status, 204);
    const recoveryPath = '/admin/media/items/' + movie + '/confirm-recovery';
    const recover = () => call(recoveryPath + '?confirm=true', 'POST');
    assert.equal((await fetch(origin + '/media/' + movie)).status, 404);
    const first = await upload(video, 'original');
    for (let attempt = 0; attempt < 3; attempt++) assert.equal(await step(), true);
    const initial = await active();
    assert.equal(initial.source_id, first.sourceId);
    assert.deepEqual(initial.qualities.map(row => row.resolution), [480, 720]);
    const firstManifest = await readFile(storage.path(initial.hls.manifest_key), 'utf8');
    assert.match(firstManifest, /480\/stream\.m3u8/);
    assert.doesNotMatch(firstManifest, /720\/stream\.m3u8/);
    assert.deepEqual(initial.qualities.map(row => row.hls_status), ['ready', 'pending']);
    assert.ok(initial.qualities.every(row => !row.download));
    assert.equal(await playbackReady(db, storage, movie), true);
    const hlsPath = `/media/${movie}/editions/${initial.edition_id}/releases/${initial.id}/hls/master.m3u8`;
    const master = await fetch(origin + hlsPath);
    assert.equal(master.status, 200);
    assert.equal(master.headers.get('cache-control'), 'private, no-store');
    const masterText = await master.text();
    const variantPath = masterText.split('\n').find(line => line.startsWith('/media/'));
    assert.ok(variantPath);
    assert.doesNotMatch(masterText, /outputs\/|file:|https?:/);
    const playlist = await fetch(origin + variantPath);
    assert.equal(playlist.status, 200);
    const segmentPath = (await playlist.text()).split('\n').find(line => line.startsWith('/media/'));
    assert.ok(segmentPath);
    const segment = await fetch(origin + segmentPath);
    assert.equal(segment.status, 200);
    assert.equal(segment.headers.get('content-type'), 'video/mp2t');
    assert.deepEqual(Buffer.from(await segment.arrayBuffer()),
      await readFile(storage.path(initial.qualities[0].hls_playlist_key.replace(/stream\.m3u8$/, '00000.ts'))));
    const segmentKey = initial.qualities[0].hls_playlist_key.replace(/stream\.m3u8$/, '00000.ts');
    const validSegment = await readFile(storage.path(segmentKey));
    const damagedSegment = Buffer.from(validSegment);
    damagedSegment[40] ^= 1;
    await writeFile(storage.path(segmentKey), damagedSegment);
    assert.equal((await fetch(origin + segmentPath)).status, 404);
    await writeFile(storage.path(segmentKey), validSegment);
    await storage.remove(segmentKey + '.sha256-blocks-v2');
    assert.equal((await fetch(origin + segmentPath)).status, 404);
    // Previously sealed variants rebuild missing segment checksums from the original verified seal.
    assert.equal(await refreshMedia(db, storage, movie), true);
    const rebuilt = await fetch(origin + segmentPath);
    assert.equal(rebuilt.status, 200);
    assert.deepEqual(Buffer.from(await rebuilt.arrayBuffer()), validSegment);
    assert.equal((await fetch(origin + segmentPath.replace(/00000\.ts$/, '99999.ts'))).status, 404);
    assert.equal((await fetch(origin + segmentPath.replace('/480/', '/720/'))).status, 404);
    assert.equal((await fetch(origin + segmentPath.replace(initial.id, randomUUID()))).status, 404);
    await db.playableItem.update({ where: { catalog_item_id: movie }, data: { access_level: 'subscription' } });
    assert.equal((await fetch(origin + segmentPath)).status, 401);
    assert.equal((await fetch(origin + variantPath)).status, 401);
    assert.equal((await fetch(origin + hlsPath)).status, 401);
    await db.playableItem.update({ where: { catalog_item_id: movie }, data: { access_level: 'free' } });
    for (let attempt = 0; attempt < 3; attempt++) assert.equal(await step(), true);
    const firstDownloads = await active();
    assert.ok(firstDownloads.qualities.every(row => row.download?.size_bytes > 0n));
    async function downloadUrl() {
      const result = await fetch(origin + '/media/' + movie);
      assert.equal(result.status, 200);
      return (await result.json()).editions.find(edition => edition.edition === 'original').downloads[0].url;
    }
    const originalDownload = await downloadUrl();
    const originalBytes = await readFile(storage.path(firstDownloads.qualities[0].download.object_key));
    const full = await fetch(origin + originalDownload);
    const etag = full.headers.get('etag');
    assert.equal(full.status, 200);
    assert.equal(full.headers.get('content-length'), String(originalBytes.length));
    assert.equal(full.headers.get('accept-ranges'), 'bytes');
    assert.deepEqual(Buffer.from(await full.arrayBuffer()), originalBytes);
    const mp4Key = firstDownloads.qualities[0].download.object_key;
    const damagedMp4 = Buffer.from(originalBytes);
    damagedMp4[2] ^= 1;
    await writeFile(storage.path(mp4Key), damagedMp4);
    assert.equal((await fetch(origin + originalDownload, { headers: { Range: 'bytes=0-7' } })).status, 404);
    await writeFile(storage.path(mp4Key), originalBytes);
    await Promise.all([
      ['bytes=0-7', 0, 7], ['bytes=-11', originalBytes.length - 11, originalBytes.length - 1],
      ['bytes=8-', 8, originalBytes.length - 1],
    ].map(async ([range, start, end]) => {
      const result = await fetch(origin + originalDownload, { headers: { Range: range, 'If-Range': etag } });
      assert.equal(result.status, 206);
      assert.equal(result.headers.get('content-range'), `bytes ${start}-${end}/${originalBytes.length}`);
      assert.equal(result.headers.get('content-length'), String(end - start + 1));
      assert.deepEqual(Buffer.from(await result.arrayBuffer()), originalBytes.subarray(start, end + 1));
    }));
    for (const range of ['bytes=bogus', 'bytes=0-2,nonsense', `bytes=${originalBytes.length}-`]) {
      const result = await fetch(origin + originalDownload, { headers: { Range: range } });
      assert.equal(result.status, 416);
      assert.equal(result.headers.get('content-range'), 'bytes */' + originalBytes.length);
    }

    const replacement = await upload(video, 'original');
    for (let attempt = 0; attempt < 5; attempt++) {
      assert.equal(await step(), true);
      assert.equal((await active()).source_id, first.sourceId);
    }
    const staged = await db.mediaRelease.findFirstOrThrow({ where: { source_id: replacement.sourceId },
      include: { qualities: { where: { resolution: 480 }, include: { download: true } } } });
    const broken = staged.qualities[0];
    await storage.remove(broken.hls_playlist_key.replace(/stream\.m3u8$/, '00000.ts'));
    await storage.remove(broken.download.object_key);
    assert.equal(await step(), true);
    assert.equal((await active()).source_id, first.sourceId);
    const repairs = await db.processingJob.findMany({ where: { release_id: staged.id, status: 'queued' },
      orderBy: { queue_number: 'asc' } });
    assert.deepEqual(repairs.map(job => [job.scope, job.resolution]), [['hls', 480], ['download', 480]]);
    const retained = await db.sourceFile.findUniqueOrThrow({ where: { id: replacement.sourceId } });
    const bytes = await readFile(storage.path(retained.object_key));
    await storage.remove(retained.object_key);
    assert.equal(await step(), true);
    assert.equal((await db.processingJob.findUniqueOrThrow({ where: { id: repairs[0].id } })).status, 'failed');
    assert.equal((await active()).source_id, first.sourceId);
    await writeFile(storage.path(retained.object_key), bytes);
    assert.equal((await call(`/admin/media/items/${movie}/jobs/${repairs[0].id}/retry`, 'POST')).status, 202);
    assert.equal(await step(), true);
    assert.equal((await active()).source_id, first.sourceId);
    assert.equal(await step(), true);
    const current = await active();
    assert.equal(current.source_id, replacement.sourceId);
    assert.equal((await fetch(origin + originalDownload)).status, 404);
    assert.equal((await fetch(origin + hlsPath)).status, 404);
    const replacedDownload = await downloadUrl();
    const restarted = await fetch(origin + replacedDownload, { headers: { Range: 'bytes=0-7', 'If-Range': etag } });
    assert.equal(restarted.status, 200);
    assert.notEqual(restarted.headers.get('etag'), etag);
    assert.deepEqual(Buffer.from(await restarted.arrayBuffer()), await readFile(storage.path(current.qualities[0].download.object_key)));
    assert.ok(await readFile(storage.path((await db.sourceFile.findUniqueOrThrow({ where: { id: first.sourceId } })).object_key)));

    const segments = [];
    for (const row of current.qualities) {
      const path = row.hls_playlist_key.replace(/stream\.m3u8$/, '00000.ts');
      segments.push({ path, bytes: await readFile(storage.path(path)) });
      await storage.remove(path);
      if (segments.length === 1) {
        const [publication, refreshed] = await Promise.all([publish(), refreshMedia(db, storage, movie)]);
        assert.equal(publication.status, 204);
        assert.equal(refreshed, true);
        const surviving = await active();
        const manifest = await readFile(storage.path(surviving.hls.manifest_key), 'utf8');
        assert.doesNotMatch(manifest, /480\/stream\.m3u8/);
        assert.match(manifest, /720\/stream\.m3u8/);
        assert.equal(await playbackReady(db, storage, movie), true);
      }
    }
    assert.equal(await playbackReady(db, storage, movie), false);
    assert.equal((await recover()).status, 409);
    assert.equal((await publish()).status, 204);
    for (const query of ['', '?confirm=false', '?confirm=TRUE', '?confirm=true&confirm=true',
      '?confirm=true&confirm=false', '?confirm=true&extra=true']) {
      assert.equal((await call(recoveryPath + query, 'POST')).status, 400, query);
    }
    assert.equal((await fetch(origin + recoveryPath + '?confirm=true', { method: 'POST' })).status, 401);
    await db.userAccount.create({ data: {
      id: userId, username_key: userId, mobile_key: userId, registered_email_key: userId + '@example.test',
      mobile_verified_at: new Date(), password_hash: 'fixture', status: 'active',
    } });
    const now = Date.now();
    const userToken = randomBytes(32).toString('base64url');
    const expiredToken = randomBytes(32).toString('base64url');
    await db.authSession.createMany({ data: [
      { id: randomUUID(), domain: 'user', user_id: userId, token_digest: createHash('sha256').update(userToken).digest(),
        created_at: new Date(now - 60_000), expires_at: new Date(now + 60_000) },
      { id: randomUUID(), domain: 'admin', admin_id: adminId, token_digest: createHash('sha256').update(expiredToken).digest(),
        created_at: new Date(now - 60_000), expires_at: new Date(now - 1000) },
    ] });
    for (const token of [userToken, expiredToken]) {
      assert.equal((await call(recoveryPath + '?confirm=true', 'POST', undefined, token)).status, 401);
    }
    const state = await db.playableItem.findUniqueOrThrow({ where: { catalog_item_id: movie }, include: { item: true } });
    assert.equal(state.republish_required, true);
    assert.ok(state.item.published_at);
    assert.equal((await fetch(origin + replacedDownload, { headers: { Range: 'bytes=0-7' } })).status, 206);
    for (const segment of segments) await writeFile(storage.path(segment.path), segment.bytes);
    assert.equal(await refreshMedia(db, storage, movie), true);
    assert.equal(await playbackReady(db, storage, movie), false);
    assert.equal((await call('/admin/catalog/items/' + movie + '/unpublish', 'POST')).status, 204);
    assert.equal((await recover()).status, 204);
    const afterRecovery = await db.catalogItem.findUniqueOrThrow({ where: { id: movie } });
    assert.equal(afterRecovery.published_at, null);
    assert.equal((await fetch(origin + '/media/' + movie)).status, 404);
    assert.equal((await publish()).status, 204);
    assert.equal(await playbackReady(db, storage, movie), true);

    for (const invalidMaster of [false, true]) {
      const before = await active();
      if (invalidMaster) await writeFile(storage.path(before.hls.manifest_key), '#EXTM3U\ninvalid\n');
      else await storage.remove(before.hls.manifest_key);
      const writeFailure = Object.create(storage);
      writeFailure.write = async () => { throw new Error('Controlled manifest write failure'); };
      await assert.rejects(refreshMedia(db, writeFailure, movie), /Controlled manifest write failure/);
      assert.equal((await active()).hls.manifest_key, before.hls.manifest_key);
      assert.equal((await db.playableItem.findUniqueOrThrow({ where: { catalog_item_id: movie } })).republish_required, false);
      assert.equal(await refreshMedia(db, storage, movie), true);
      assert.equal(await playbackReady(db, storage, movie), false);
      assert.equal((await recover()).status, 204);
      assert.equal(await playbackReady(db, storage, movie), true);
    }

    const beforeRepair = await active();
    const failedQuality = beforeRepair.qualities[0];
    const oldKey = failedQuality.hls_playlist_key;
    const oldSegment = oldKey.replace(/stream\.m3u8$/, '00000.ts');
    const oldRecord = oldSegment + '.sha256-blocks-v2';
    const record = await readFile(storage.path(oldRecord), 'utf8');
    await writeFile(storage.path(oldRecord), record.slice(0, -1) + (record.endsWith('a') ? 'b' : 'a'));
    await maintainMedia(db, storage, new AbortController().signal);
    const damaged = await active();
    assert.equal(damaged.qualities[0].hls_status, 'unhealthy');
    assert.equal(damaged.qualities[1].hls_status, 'ready');
    assert.doesNotMatch(await readFile(storage.path(damaged.hls.manifest_key), 'utf8'), /480\/stream\.m3u8/);

    const repairPath = `/admin/media/items/${movie}/editions/${beforeRepair.edition_id}/qualities/480/regenerate`;
    assert.equal((await call(repairPath, 'POST')).status, 202);
    assert.equal(await step(), true);
    assert.equal(await step(), true);
    const repaired = await active();
    assert.equal(repaired.qualities[0].hls_status, 'ready');
    assert.notEqual(repaired.qualities[0].hls_playlist_key, oldKey);
    const repairedMaster = await fetch(origin + `/media/${movie}/editions/${repaired.edition_id}/releases/${repaired.id}/hls/master.m3u8`);
    assert.equal(repairedMaster.status, 200);
    const repairedVariant = (await repairedMaster.text()).split('\n').find(line => line.includes('/hls/480/'));
    assert.ok(repairedVariant);
    const repairedPlaylist = await fetch(origin + repairedVariant);
    assert.equal(repairedPlaylist.status, 200);
    const repairedSegment = (await repairedPlaylist.text()).split('\n').find(line => line.startsWith('/media/'));
    const repairedBody = await fetch(origin + repairedSegment);
    assert.equal(repairedBody.status, 200);
    assert.equal((await repairedBody.arrayBuffer()).byteLength > 0, true);

    const subtitles = await upload(Buffer.from('1\n00:00:00,000 --> 00:00:00,900\nسلام فارسی\n'), 'subtitle');
    assert.deepEqual(subtitles.jobIds, []);
    await upload(video, 'original_fa_burned', subtitles.sourceId);
    for (let attempt = 0; attempt < 6; attempt++) assert.equal(await step(), true);
    const burned = await active('original_fa_burned');
    assert.ok(burned.qualities.every(row => row.download?.size_bytes > 0n));
    const frame = key => execFileSync('ffmpeg', ['-v', 'error', '-ss', '0.4', '-i', storage.path(key),
      '-frames:v', '1', '-f', 'md5', '-']).toString();
    assert.notEqual(frame(current.qualities[0].download.object_key), frame(burned.qualities[0].download.object_key));

    await t.test('confirms recovery with one healthy edition and keeps stale and damaged releases unavailable', async () => {
      const removed = await Promise.all([repaired, burned].map(async release =>
        Promise.all(release.qualities.map(async quality => {
          const key = quality.hls_playlist_key.replace(/stream\.m3u8$/, '00000.ts');
          const bytes = await readFile(storage.path(key));
          await storage.remove(key);
          return { key, bytes };
        }))));
      const masterUrl = release => `/media/${movie}/editions/${release.edition_id}/releases/${release.id}/hls/master.m3u8`;
      try {
        assert.equal(await refreshMedia(db, storage, movie), false);
        for (const { key, bytes } of removed[0]) await writeFile(storage.path(key), bytes);
        assert.equal((await fetch(origin + masterUrl(repaired))).status, 404);
        assert.equal((await recover()).status, 204);
        assert.equal((await fetch(origin + masterUrl(repaired))).status, 200);
        assert.equal((await fetch(origin + masterUrl(burned))).status, 404);
        assert.equal((await fetch(origin + hlsPath)).status, 404);
        assert.equal((await fetch(origin + originalDownload)).status, 404);
      } finally {
        for (const { key, bytes } of removed.flat()) await writeFile(storage.path(key), bytes);
        await refreshMedia(db, storage, movie);
      }
    });
  });
  await t.test('manages isolated qualities, cleans unreferenced files and retains sources', async () => {
    const edition = await db.videoEdition.findUniqueOrThrow({
      where: { playable_id_edition_kind: { playable_id: movie, edition_kind: 'original' } },
      include: { active: { include: { hls: true, source: true, qualities: { include: { download: true } } } } },
    });
    const current = edition.active;
    const path = `/admin/media/items/${movie}/editions/${edition.id}/qualities/480`;
    const quality = current.qualities.find(row => row.resolution === 480);
    assert.equal((await call(path + '/delete?confirm=true', 'POST')).status, 409);
    assert.equal((await call(path + '/disable', 'POST')).status, 204);
    assert.equal((await call(path + '/delete', 'POST')).status, 400);
    assert.equal((await call(path + '/delete?confirm=true', 'POST')).status, 204);
    await cleanupTemporary(db, storage, 0);
    assert.equal(await storage.inspect(quality.hls_playlist_key), null);
    assert.equal(await storage.inspect(quality.download.object_key), null);
    assert.ok(await storage.inspect(current.source.object_key));
    assert.equal(await playbackReady(db, storage, movie), true);
    assert.equal((await call(path + '/regenerate', 'POST')).status, 202);
    assert.equal(await processNext(db, storage, 1, 10000), true);
    assert.equal(await processNext(db, storage, 1, 10000), true);
    assert.equal((await call(path + '/enable', 'POST')).status, 204);
    const total = await call('/admin/media/storage');
    const item = await call('/admin/media/items/' + movie + '/storage');
    assert.ok(BigInt(total.data.bytes) >= BigInt(item.data.bytes));
    assert.ok(BigInt(item.data.bytes) > 0n);

    const assemblyDir = current.source.object_key.replace(/\/source$/, '');
    const stale = assemblyDir + '/source.1.' + randomUUID();
    const active = assemblyDir + '/source.' + (Date.now() + 60_000) + '.' + randomUUID();
    for (const key of [stale, active]) {
      await storage.write(key, 'partial assembly');
      await utimes(storage.path(key), new Date(0), new Date(0));
    }
    await cleanupTemporary(db, storage, 0);
    assert.equal(await storage.inspect(stale), null);
    assert.ok(await storage.inspect(active));
    assert.ok(await storage.inspect(current.source.object_key));

    const created = await call(uploads, 'POST', { sizeBytes: '4', edition: 'original' });
    const uploadPath = uploads + '/' + created.data.id;
    assert.equal((await call(uploadPath + '/parts/1', 'PUT', Buffer.from('junk'))).status, 204);
    await db.uploadSession.update({ where: { id: created.data.id }, data: { expires_at: new Date(0) } });
    await cleanupTemporary(db, storage, 0);
    assert.equal((await call(uploadPath)).data.status, 'expired');
    assert.equal(await storage.inspect('uploads/' + created.data.id), null);
  });

  await t.test('cleanup errors do not interrupt other removals or health persistence', async () => {
    const pending = [];
    for (const text of ['keep', 'drop']) {
      const created = await call(uploads, 'POST', { sizeBytes: '4', edition: 'original' });
      assert.equal((await call(uploads + '/' + created.data.id + '/parts/1', 'PUT', Buffer.from(text))).status, 204);
      const id = created.data.id;
      const part = await db.uploadPart.findFirstOrThrow({ where: { upload_id: id } });
      pending.push(part.storage_part_ref);
      await db.uploadSession.update({ where: { id }, data: { expires_at: new Date(0) } });
    }
    const releases = await db.mediaRelease.findMany({ where: { playable_id: movie, active_for: { isNot: null } }, include: { hls: true } });
    for (const release of releases) if (release.hls) await storage.remove(release.hls.manifest_key);
    const failing = Object.create(storage);
    failing.remove = async key => {
      if (key === pending[0]) throw new Error('Controlled cleanup failure');
      await storage.remove(key);
    };
    await maintainMedia(db, failing, new AbortController().signal, 0);
    assert.ok(await storage.inspect(pending[0]));
    assert.equal(await storage.inspect(pending[1]), null);
    assert.equal((await db.playableItem.findUniqueOrThrow({ where: { catalog_item_id: movie } })).republish_required, true);
  });

  await t.test('admin notifications can be read or deleted independently of Jobs', async () => {
    assert.equal((await call('/admin/notifications', 'GET', undefined, null)).status, 401);
    const result = await call('/admin/notifications');
    assert.ok(result.data.some(row => row.kind === 'processing_succeeded'));
    assert.ok(result.data.some(row => row.kind === 'processing_failed'));
    const note = result.data[0];
    assert.equal((await call('/admin/notifications/' + note.id + '/read', 'POST')).status, 204);
    assert.ok((await call('/admin/notifications')).data.find(row => row.id === note.id).read_at);
    assert.equal((await call('/admin/notifications/' + note.id, 'DELETE')).status, 204);
    assert.equal((await call('/admin/notifications', 'DELETE')).status, 400);
    assert.equal((await call('/admin/notifications?confirm=true', 'DELETE')).status, 204);
    assert.deepEqual((await call('/admin/notifications')).data, []);
    assert.ok(await db.processingJob.findUnique({ where: { id: note.job_id } }));
  });
  await t.test('a second worker cannot claim a slot until the cancelled child stops', async () => {
    const created = await call(uploads, 'POST', { sizeBytes: '4', edition: 'persian_dubbed' });
    assert.equal(created.status, 201);
    const upload = uploads + '/' + created.data.id;
    assert.equal((await call(upload + '/parts/1', 'PUT', Buffer.from('fake'))).status, 204);
    const complete = await call(upload + '/complete', 'POST');
    assert.equal(complete.status, 200);
    const [cancelled, next] = complete.data.jobIds;
    const bin = join(root, 'process-fixture');
    const ready = join(bin, 'ready');
    await mkdir(bin);
    const restoreProbe = replaceMediaProcess('ffprobe', [process.execPath, '-e',
      `require('node:fs').writeFileSync(${JSON.stringify(ready)}, String(process.pid)); setInterval(() => {}, 1000);`]);
    const stop = new AbortController();
    const worker = processNext(db, storage, 1, 9000, stop.signal);
    try {
      let pid;
      for (let i = 0; i < 300 && !pid; i++) {
        pid = await readFile(ready, 'utf8').then(Number, error => {
          if (error.code === 'ENOENT') return undefined;
          throw error;
        });
        if (!pid) await new Promise(resolve => setTimeout(resolve, 10));
      }
      assert.ok(pid, 'Expected the controlled subprocess to start.');
      const running = await db.processingJob.findUniqueOrThrow({ where: { id: cancelled } });
      assert.equal((await call(`/admin/media/items/${movie}/jobs/${cancelled}/cancel`, 'POST')).status, 204);
      process.kill(pid, 0);
      assert.equal(await claimJob(db, 1, 9000), null);
      await worker;
      assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
      assert.equal((await claimJob(db, 1, 9000)).id, next);
      const lease = { id: cancelled, lease_token: running.lease_token };
      assert.equal(await finishJob(db, lease, () => assert.fail('Stale result accepted')), false);
    } finally {
      stop.abort();
      restoreProbe();
      await worker;
    }
  });
});
