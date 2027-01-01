import assert from 'node:assert/strict';
import { test } from 'node:test';
import { siteFixture } from './fixtures/site-content.mjs';

test('playback defaults are public, validated, and saved independently by admins', { timeout: 30000 }, async t => {
  let original;
  const { db, admin, user, expired, call, origin } = await siteFixture(t, async database => {
    if (!original) return;
    await database.$transaction(async tx => {
      await tx.playbackQualitySetting.deleteMany();
      if (original.length) await tx.playbackQualitySetting.createMany({ data: original });
    });
  });
  original = await db.playbackQualitySetting.findMany();
  const read = () => call('/playback-settings');
  const save = (body, token = admin) => call('/admin/playback-settings', { method: 'PUT', token, body });
  for (const token of [null, user, expired]) {
    assert.equal((await save({ kind: 'movies', quality: 1080 }, token)).status, 401);
  }
  for (const body of [{ kind: 'movies', quality: 2160 }, { kind: 'series', quality: '720' },
    { kind: 'episode', quality: 480 }, { kind: 'movies', quality: 720, extra: true }]) {
    assert.equal((await save(body)).status, 400);
  }
  assert.equal((await fetch(origin + '/playback-settings', { method: 'PUT' })).status, 404);
  assert.equal((await save({ kind: 'movies', quality: 1080 })).status, 204);
  assert.equal((await save({ kind: 'series', quality: 480 })).status, 204);
  assert.equal((await save({ kind: 'movies', quality: 720 })).status, 204);
  assert.deepEqual(await read(), { status: 200, data: { movies: 720, series: 480 } });
  assert.deepEqual(await db.playbackQualitySetting.findMany({ orderBy: { kind: 'asc' } }), [
    { kind: 'movies', quality: 720 }, { kind: 'series', quality: 480 },
  ]);
});
