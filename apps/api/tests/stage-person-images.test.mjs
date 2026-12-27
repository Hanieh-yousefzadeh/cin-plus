import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { stagePersonImages } from '../scripts/stage-person-images.ts';

const personId = '95c16e8d-7f27-4685-b8e4-48781b0c5740';
const entry = { personId, file: 'portrait.png', source: 'Test fixture', permission: 'Test fixture' };

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'cin-person-images-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const root = join(dir, 'media');
  await mkdir(root);
  const manifest = join(dir, 'manifest.json');
  await writeFile(manifest, JSON.stringify([entry]));
  return { dir, root, manifest };
}

test('rejects duplicate IDs, external image paths, and unavailable media roots', async t => {
  const { dir, root, manifest } = await fixture(t);
  await assert.rejects(stagePersonImages(manifest, join(dir, 'missing')), { code: 'ENOENT' });
  await writeFile(manifest, JSON.stringify([entry, entry]));
  await assert.rejects(stagePersonImages(manifest, root, true), /Duplicate Person IDs/);
  await writeFile(manifest, JSON.stringify([{ ...entry, file: 'https://example.test/portrait.png' }]));
  await assert.rejects(stagePersonImages(manifest, root, true), /local file/);
  assert.deepEqual(await readdir(root), []);
});

test('reports missing and invalid files without creating stored assets', async t => {
  const { dir, root, manifest } = await fixture(t);
  assert.equal((await stagePersonImages(manifest, root, true))[0].reason, 'ENOENT');
  await writeFile(join(dir, entry.file), 'not an image');
  assert.equal((await stagePersonImages(manifest, root, true))[0].status, 'failed');
  assert.deepEqual(await readdir(root), []);
});

const ffmpeg = spawnSync('ffmpeg', ['-version'], { windowsHide: true }).status === 0;
test('previews, stages one image, reuses it on retry, and refuses replacement', { skip: !ffmpeg }, async t => {
  const { dir, root, manifest } = await fixture(t);
  const portrait = join(dir, entry.file);
  function makeImage(color) {
    const result = spawnSync('ffmpeg', [
      '-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${color}:s=16x16`,
      '-frames:v', '1', '-threads', '1', '-update', '1', portrait,
    ], { windowsHide: true });
    assert.equal(result.status, 0, String(result.stderr));
  }
  makeImage('red');
  const [preview] = await stagePersonImages(manifest, root);
  assert.equal(preview.status, 'ready');
  assert.equal(preview.image_key, null);
  assert.deepEqual(await readdir(root), []);
  const [stored] = await stagePersonImages(manifest, root, true);
  assert.equal(stored.status, 'staged');
  assert.match(stored.image_key, new RegExp(`^assets/people/${personId}/[0-9a-f-]+\\.png$`));
  const [retry] = await stagePersonImages(manifest, root, true);
  assert.equal(retry.status, 'reused');
  assert.equal(retry.image_key, stored.image_key);
  makeImage('blue');
  const [conflict] = await stagePersonImages(manifest, root, true);
  assert.equal(conflict.status, 'failed');
  assert.match(conflict.reason, /differs/);
  assert.equal((await readdir(join(root, 'assets', 'people', personId))).length, 1);
});
