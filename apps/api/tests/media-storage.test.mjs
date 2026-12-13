import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { LocalMediaStorage } from '../src/media/storage.ts';

test('private storage returns exact ranges and rejects an existing junction escape', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'cin-storage-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));
  const root = join(scratch, 'private');
  const outside = join(scratch, 'private-other');
  await Promise.all([mkdir(root), mkdir(outside)]);
  await writeFile(join(outside, 'outside.mp4'), 'outside');
  await writeFile(join(root, 'video.mp4'), '12345');
  await symlink(outside, join(root, 'redirect'), 'junction');
  const storage = new LocalMediaStorage(root);
  assert.throws(() => storage.path('../private-other/outside.mp4'));
  assert.throws(() => storage.path('nul.mp4'));
  assert.equal(await storage.openRead('redirect/outside.mp4'), null);
  assert.equal(await storage.openRead('missing.mp4'), null);
  const opened = await storage.openRead('video.mp4');
  assert.ok(opened);
  try {
    assert.equal(opened.size, 5n);
    const chunks = [];
    for await (const chunk of opened.stream({ start: 1, end: 3 })) chunks.push(chunk);
    assert.equal(Buffer.concat(chunks).toString(), '234');
  } finally {
    await opened.close();
  }
  await rm(join(root, 'video.mp4'));
});
