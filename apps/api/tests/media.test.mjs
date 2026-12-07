import assert from 'node:assert/strict';
import { test } from 'node:test';
import { uploadInput } from '../dist/media/uploads.js';
import { openApiDocument } from '../dist/openapi.js';

test('media upload validates byte counts and subtitle ownership references', () => {
  const id = '00000000-0000-0000-0000-000000000001';
  assert.deepEqual(uploadInput({ sizeBytes: '123', edition: 'original_fa_burned', subtitleSourceId: id }),
    { size: 123n, edition: 'original_fa_burned', subtitle: id });
  for (const body of [
    { sizeBytes: 123, edition: 'original' },
    { sizeBytes: '9223372036854775808', edition: 'original' },
    { sizeBytes: '4', edition: 'original_fa_burned' },
    { sizeBytes: '4', edition: 'persian_dubbed', subtitleSourceId: id },
  ]) assert.throws(() => uploadInput(body), { status: 400 });
});

test('media OpenAPI documents resumable chunks and scoped cancel and retry', () => {
  const paths = openApiDocument.paths;
  const part = paths['/admin/media/items/{item}/uploads/{upload}/parts/{part}'].put;
  assert.deepEqual(part.security, [{ adminBearer: [] }]);
  assert.equal(part.requestBody.content['application/octet-stream'].schema.format, 'binary');
  for (const [action, code] of [['cancel', 204], ['retry', 202]]) {
    const operation = paths['/admin/media/items/{item}/jobs/{job}/' + action].post;
    assert.deepEqual(operation.security, [{ adminBearer: [] }]);
    assert.ok(operation.responses[code]);
  }
});

test('generated MPEG-TS must contain complete aligned transport packets and readable video', async () => {
  const { execFileSync } = await import('node:child_process');
  const { mkdtemp, readFile, rm, writeFile } = await import('node:fs/promises');
  const { join } = await import('node:path');
  const { LocalMediaStorage } = await import('../dist/media/storage.js');
  const { inspectDownload, inspectVariant, render } = await import('../dist/media/ffmpeg.js');
  const root = await mkdtemp('/tmp/cin-media-ts-test-');
  try {
    const storage = new LocalMediaStorage(root);
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=854x480:d=0.5',
      '-threads', '2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(root, 'source.mp4')]);
    const [output] = await render(storage, 'source.mp4', undefined, 'generated', 'hls', 480);
    assert.ok(await inspectVariant(storage, output.key));
    const key = 'generated/480/00000.ts';
    const original = await readFile(storage.path(key));
    const misaligned = Buffer.from(original);
    misaligned[188] = 0x00;
    const badHeader = Buffer.from(original);
    badHeader[3] &= 0xcf;
    for (const broken of [Buffer.from([0x47]), original.subarray(0, -1), original.subarray(0, -188),
      misaligned, badHeader, Buffer.alloc(188 * 3, 0x47)]) {
      await writeFile(storage.path(key), broken);
      await assert.rejects(inspectVariant(storage, output.key), /Invalid MPEG-TS|HLS segment integrity/);
    }
    await writeFile(storage.path(key), original);
    assert.ok(await inspectVariant(storage, output.key));
    const [download] = await render(storage, 'source.mp4', undefined, 'generated-download', 'download', 480);
    await inspectDownload(storage, download.key, download.size);
    await writeFile(storage.path(download.key), Buffer.alloc(Number(download.size)));
    await assert.rejects(inspectDownload(storage, download.key, download.size), /Invalid MP4/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
