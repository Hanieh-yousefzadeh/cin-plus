import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createItem } from '../src/catalog/service.ts';
import { LocalMediaStorage } from '../src/media/storage.ts';
import { siteFixture } from './fixtures/site-content.mjs';

test('managed catalog assets and private profile images on isolated PostgreSQL', { timeout: 35000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'cin-asset-http-'));
  const storage = new LocalMediaStorage(root);
  const items = [];
  const seasons = [];
  let userId;
  let personId;
  const fixture = await siteFixture(t, async db => {
    try {
      await db.userProfile.deleteMany({ where: { account_id: userId } });
      await db.trailer.deleteMany({ where: { catalog_item_id: { in: items } } });
      await db.urlRecord.deleteMany({ where: { OR: [{ catalog_item_id: { in: items } }, { season_id: { in: seasons } }] } });
      await db.playableItem.deleteMany({ where: { catalog_item_id: { in: items } } });
      if (seasons.length) await db.season.deleteMany({ where: { id: { in: seasons } } });
      await db.seriesDetail.deleteMany({ where: { catalog_item_id: { in: items } } });
      await db.catalogItem.deleteMany({ where: { id: { in: items } } });
      if (personId) await db.person.delete({ where: { id: personId } });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, storage);
  const { origin, db, admin, user, expired } = fixture;
  userId = fixture.userId;

  async function request(path, { token, method = 'GET', body, type = 'image/png', headers } = {}) {
    const result = await fetch(origin + path, {
      method, signal: AbortSignal.timeout(10_000), body,
      headers: { ...headers, ...(token && { Authorization: 'Bearer ' + token }),
        ...(body !== undefined && { 'Content-Type': type }) },
    });
    const bytes = Buffer.from(await result.arrayBuffer());
    assert.equal(result.headers.get('cache-control'), 'no-store');
    return { status: result.status, bytes, headers: result.headers };
  }

  const png = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi',
    '-i', 'color=black:s=16x16', '-frames:v', '1', '-threads', '1', '-f', 'image2pipe', '-vcodec', 'png', '-']);
  const trailerPath = join(root, 'test-trailer.mp4');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=black:s=16x16',
    '-frames:v', '2', '-threads', '1', '-c:v', 'libx264', '-movflags', '+faststart', trailerPath]);
  const mp4 = await readFile(trailerPath);
  const avatar = '/me/profile/image';
  const upload = (path, token, body, type) => request(path, { method: 'PUT', token, body, type });

  await t.test('avatar rejects invalid and unprivileged uploads and only exposes the owner image', async () => {
    for (const token of [undefined, admin]) assert.equal((await upload(avatar, token, png)).status, 401);
    assert.equal((await request(avatar, { token: user })).status, 404);
    assert.equal((await upload(avatar, user, Buffer.from('<svg/>'))).status, 400);
    assert.equal((await upload(avatar, user, Buffer.from('<svg/>'), 'image/svg+xml')).status, 415);
    assert.equal((await upload(avatar, user, Buffer.alloc(5_000_001))).status, 413);
    assert.equal((await upload(avatar, user, png)).status, 204);
    const response = await request(avatar, { token: user });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'image/png');
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.deepEqual(response.bytes, png);
    assert.equal((await request(avatar + '?accountId=' + randomUUID(), { token: user })).status, 400);
    const saved = await db.userProfile.findUniqueOrThrow({ where: { account_id: userId } });
    assert.ok(saved.image_key.startsWith('assets/avatars/' + userId + '/'));
    assert.ok(!JSON.stringify((await fixture.call('/me/profile', { token: user })).data).includes(saved.image_key));
    assert.deepEqual(await storage.list('uploads/assets'), []);
  });

  async function item(kind) {
    const slug = randomUUID();
    const row = await db.$transaction(tx => createItem(tx, kind, { data: { title: slug }, slug, access: 'subscription' }));
    items.push(row.id);
    return row.id;
  }
  const movie = await item('movie');
  const series = await item('series');
  const movieRoute = '/catalog/items/' + movie;
  const seriesRoute = '/catalog/items/' + series;

  await t.test('season artwork requires admin upload and a visible season and series', async t => {
    const [{ ready }] = await db.$queryRaw`
      SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'Season' AND column_name = 'image_key'
      ) AS ready
    `;
    if (!ready) return t.skip('Requires the season artwork migration on the isolated test database');
    const seriesId = await item('series');
    const parent = await db.catalogItem.findUniqueOrThrow({ where: { id: seriesId }, include: { urls: true } });
    const created = await fixture.call('/admin/catalog/series/' + seriesId + '/seasons', {
      method: 'POST', token: admin, body: { seasonNumber: 1, slug: 'season-1' },
    });
    assert.equal(created.status, 201);
    const seasonId = created.data.id;
    seasons.push(seasonId);
    const path = '/catalog/seasons/' + seasonId + '/image';
    assert.equal((await upload('/admin' + path, user, png)).status, 401);
    assert.equal((await upload('/admin' + path, admin, Buffer.from('invalid png'))).status, 400);
    assert.equal((await upload('/admin' + path, admin, png)).status, 204);
    assert.equal((await request(path)).status, 404);
    await db.season.update({ where: { id: seasonId }, data: { published_at: new Date() } });
    assert.equal((await request(path)).status, 404);
    await db.catalogItem.update({ where: { id: seriesId }, data: { published_at: new Date() } });
    const image = await request(path);
    assert.equal(image.status, 200);
    assert.equal(image.headers.get('content-type'), 'image/png');
    assert.deepEqual(image.bytes, png);
    const seriesPath = '/catalog/series/' + parent.urls[0].slug_key;
    const list = await fixture.call(seriesPath);
    const key = list.data.seasons[0].imageKey;
    assert.ok(key.startsWith('assets/seasons/' + seasonId + '/'));
    assert.equal((await fixture.call(seriesPath + '/seasons/season-1')).data.imageKey, key);
    await db.season.update({ where: { id: seasonId }, data: { deleted_at: new Date() } });
    assert.equal((await request(path)).status, 404);
    assert.equal((await upload('/admin' + path, admin, png)).status, 409);
  });

  await t.test('catalog enforces admin upload, ownership and visibility; guests can view a subscription title trailer', async () => {
    for (const token of [undefined, user, expired]) {
      assert.equal((await upload('/admin' + movieRoute + '/image', token, png)).status, 401);
    }
    assert.equal((await upload('/admin' + movieRoute + '/image', admin, png)).status, 204);
    const trailer = '/admin' + movieRoute + '/trailer-file';
    assert.equal((await upload(trailer, admin, png, 'video/mp4')).status, 400);
    assert.equal((await upload(trailer, admin, mp4, 'video/mp4')).status, 204);
    const cover = join(root, 'cover.png');
    const audio = join(root, 'audio-with-cover.mp4');
    await writeFile(cover, png);
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi',
      '-i', 'sine=frequency=440:duration=0.2', '-i', cover, '-map', '0:a', '-map', '1:v',
      '-c:a', 'aac', '-c:v', 'png', '-disposition:v', 'attached_pic', audio]);
    assert.equal((await upload(trailer, admin, await readFile(audio), 'video/mp4')).status, 400);
    assert.equal((await request(movieRoute + '/image')).status, 404);
    assert.equal((await request(movieRoute + '/trailer')).status, 404);
    await db.catalogItem.updateMany({ where: { id: { in: [movie, series] } }, data: { published_at: new Date() } });
    assert.deepEqual((await request(movieRoute + '/image')).bytes, png);
    assert.deepEqual((await request(movieRoute + '/trailer')).bytes, mp4);
    const partial = await request(movieRoute + '/trailer', { headers: { Range: 'bytes=0-15' } });
    assert.equal(partial.status, 206);
    assert.equal(partial.headers.get('content-range'), 'bytes 0-15/' + mp4.length);
    assert.deepEqual(partial.bytes, mp4.subarray(0, 16));

    const foreign = await db.userProfile.findUniqueOrThrow({ where: { account_id: userId } });
    const movieWithImage = await db.catalogItem.findUniqueOrThrow({ where: { id: movie } });
    for (const key of [foreign.image_key, movieWithImage.image_key]) {
      await db.catalogItem.update({ where: { id: series }, data: { image_key: key } });
      assert.equal((await request(seriesRoute + '/image')).status, 404);
    }
    const openRead = storage.openRead.bind(storage);
    storage.openRead = async key => {
      const file = await openRead(key);
      await db.catalogItem.update({ where: { id: movie }, data: { deleted_at: new Date() } });
      return file;
    };
    try {
      const hidden = await request(movieRoute + '/trailer');
      assert.equal(hidden.status, 404);
      assert.ok(!hidden.bytes.equals(mp4));
    } finally {
      storage.openRead = openRead;
    }
    assert.equal((await request(movieRoute + '/trailer')).status, 404);
    assert.equal((await request(movieRoute + '/image')).status, 404);

    personId = randomUUID();
    await db.person.create({ data: { id: personId, first_name: 'نام', last_name: 'آزمایش', image_key: 'legacy-key' } });
    const person = '/catalog/people/' + personId + '/image';
    assert.equal((await request(person)).status, 404);
    assert.equal((await upload('/admin' + person, admin, png)).status, 204);
    assert.deepEqual((await request(person)).bytes, png);
  });

  await t.test('avatar reset preserves profile data and revocation during file open stops the response', async () => {
    await db.userProfile.update({ where: { account_id: userId }, data: { first_name: 'نام' } });
    const current = await db.userProfile.findUniqueOrThrow({ where: { account_id: userId } });
    assert.equal((await request(avatar, { token: user, method: 'DELETE' })).status, 204);
    assert.equal((await request(avatar, { token: user, method: 'DELETE' })).status, 204);
    assert.equal((await request(avatar, { token: user })).status, 404);
    assert.equal(await storage.inspect(current.image_key), null);
    assert.equal((await db.userProfile.findUniqueOrThrow({ where: { account_id: userId } })).first_name, 'نام');
    assert.equal((await upload(avatar, user, png)).status, 204);
    const openRead = storage.openRead.bind(storage);
    storage.openRead = async key => {
      const file = await openRead(key);
      await db.authSession.updateMany({ where: { user_id: userId }, data: { revoked_at: new Date() } });
      return file;
    };
    try {
      const revoked = await request(avatar, { token: user });
      assert.equal(revoked.status, 401);
      assert.ok(!revoked.bytes.equals(png));
    } finally {
      storage.openRead = openRead;
    }
  });
});
