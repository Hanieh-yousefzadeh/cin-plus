import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../dist/app.js';
import { disconnectDatabase, getDatabase } from '../dist/database.js';
import { claimJob, finishJob } from '../dist/media/jobs.js';
import { mediaReadiness, playbackReady } from '../dist/media/outputs.js';
import { processNext } from '../dist/media/worker.js';
import { LocalMediaStorage } from '../dist/media/storage.js';
import { startHttpServer } from '../dist/server.js';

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
  const api = await startHttpServer('127.0.0.1', 0, createApp(undefined, undefined, undefined, mediaReadiness(storage), storage), disconnectDatabase);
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
    assert.equal((await call(path + '/parts/2', 'PUT', Buffer.from('abc'))).status, 409);
    const differentMovie = await createMovie();
    assert.equal((await call(path.replace(movie, differentMovie))).status, 404);
    assert.equal((await call(path + '/parts/1', 'PUT', Buffer.from('abcd'))).status, 204);
    const [one, two] = await Promise.all([call(path + '/complete', 'POST'), call(path + '/complete', 'POST')]);
    assert.equal(one.status, 200);
    assert.equal(two.status, 200);
    assert.deepEqual(one.data, two.data);
    assert.equal(one.data.jobIds.length, 2);
    const jobs = await db.processingJob.findMany({ where: { id: { in: one.data.jobIds } }, orderBy: { queue_number: 'asc' } });
    initialJobs = jobs.map(job => job.id);
    const source = await db.sourceFile.findUniqueOrThrow({ where: { id: one.data.sourceId } });
    assert.equal(await readFile(storage.path(source.object_key), 'utf8'), 'abcdxyz');
    assert.equal(await db.processingJob.count({ where: { source_id: source.id } }), 2);
    await assert.rejects(db.sourceFile.create({ data: { id: randomUUID(), playable_id: differentMovie,
      upload_id: source.upload_id, object_key: 'wrong', size_bytes: 1n } }), /constraint|Unique/);
  });
  await t.test('claims in FIFO order, rejects late results and retries at the tail', async () => {
    const [left, right] = await Promise.all([claimJob(db, 2, 30000), claimJob(db, 2, 30000)]);
    assert.deepEqual(new Set([left.id, right.id]), new Set(initialJobs));
    const started = await db.processingJob.findMany({ where: { id: { in: initialJobs } },
      orderBy: [{ started_at: 'asc' }, { queue_number: 'asc' }] });
    assert.deepEqual(started.map(job => job.id), initialJobs);
    assert.equal(await claimJob(db, 2, 30000), null);
    const path = id => `/admin/media/items/${movie}/jobs/${id}`;
    assert.equal((await call(path(left.id) + '/cancel', 'POST')).status, 204);
    assert.equal(await finishJob(db, left, () => assert.fail('Cancelled attempt wrote a result')), false);
    await db.processingJob.update({ where: { id: right.id }, data: { lease_until: new Date(0) } });
    assert.equal(await claimJob(db, 2, 30000), null);
    assert.equal(await finishJob(db, right, () => assert.fail('Expired attempt wrote a result')), false);
    assert.equal(await db.adminNotification.count({ where: { job_id: right.id, kind: 'processing_failed' } }), 1);
    for (const job of [left, right]) {
      const [one, two] = await Promise.all([call(path(job.id) + '/retry', 'POST'), call(path(job.id) + '/retry', 'POST')]);
      assert.equal(one.status, 202);
      assert.deepEqual(one, two);
      const attempt = await db.processingJob.findUniqueOrThrow({ where: { id: one.data.id } });
      assert.equal(attempt.predecessor_id, job.id);
      assert.ok(attempt.queue_number > started[1].queue_number);
    }
  });
  await t.test('generates real FFmpeg outputs, validates replacements and enforces manual republication', async () => {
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
    assert.equal((await publish()).status, 409);
    const first = await upload(video, 'original');
    assert.equal(await step(), true);
    const initial = await active();
    assert.equal(initial.source_id, first.sourceId);
    assert.deepEqual(initial.qualities.map(row => row.resolution), [480, 720]);
    assert.match(await readFile(storage.path(initial.hls.manifest_key), 'utf8'), /480\/stream\.m3u8[\s\S]*720\/stream\.m3u8/);
    assert.ok(initial.qualities.every(row => row.hls_status === 'ready' && !row.download));
    assert.equal((await publish()).status, 204);
    assert.equal(await playbackReady(db, storage, movie), true);
    assert.equal(await step(), true);
    assert.ok((await active()).qualities.every(row => row.download?.size_bytes > 0n));

    const replacement = await upload(video, 'original');
    assert.equal(await step(), true);
    assert.equal((await active()).source_id, first.sourceId);
    assert.equal(await step(), true);
    const current = await active();
    assert.equal(current.source_id, replacement.sourceId);
    assert.ok(await readFile(storage.path((await db.sourceFile.findUniqueOrThrow({ where: { id: first.sourceId } })).object_key)));

    const segments = [];
    for (const row of current.qualities) {
      const path = row.hls_playlist_key.replace(/stream\.m3u8$/, '00000.ts');
      segments.push({ path, bytes: await readFile(storage.path(path)) });
      await storage.remove(path);
      if (segments.length === 1) assert.equal(await playbackReady(db, storage, movie), true);
    }
    assert.equal(await playbackReady(db, storage, movie), false);
    const state = await db.playableItem.findUniqueOrThrow({ where: { catalog_item_id: movie }, include: { item: true } });
    assert.equal(state.republish_required, true);
    assert.ok(state.item.published_at);
    const { writeFile } = await import('node:fs/promises');
    for (const segment of segments) await writeFile(storage.path(segment.path), segment.bytes);
    const { refreshMedia } = await import('../dist/media/outputs.js');
    assert.equal(await refreshMedia(db, storage, movie), true);
    assert.equal(await playbackReady(db, storage, movie), false);
    assert.equal((await publish()).status, 204);
    assert.equal(await playbackReady(db, storage, movie), true);

    const subtitles = await upload(Buffer.from('1\n00:00:00,000 --> 00:00:00,900\nسلام فارسی\n'), 'subtitle');
    assert.deepEqual(subtitles.jobIds, []);
    await upload(video, 'original_fa_burned', subtitles.sourceId);
    assert.equal(await step(), true);
    assert.equal(await step(), true);
    const burned = await active('original_fa_burned');
    assert.ok(burned.qualities.every(row => row.download?.size_bytes > 0n));
    const frame = key => execFileSync('ffmpeg', ['-v', 'error', '-ss', '0.4', '-i', storage.path(key),
      '-frames:v', '1', '-f', 'md5', '-']).toString();
    assert.notEqual(frame(current.qualities[0].download.object_key), frame(burned.qualities[0].download.object_key));
  });
});
