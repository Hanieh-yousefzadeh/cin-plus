import assert from 'node:assert/strict';
import { test } from 'node:test';
import { uploadInput } from '../src/media/uploads.ts';
import { openApiDocument } from '../src/openapi.ts';

test('media upload validates byte counts, subtitle ownership references, and requested resolutions', () => {
  const id = '00000000-0000-0000-0000-000000000001';
  assert.deepEqual(uploadInput({ sizeBytes: '123', edition: 'original_fa_burned', subtitleSourceId: id }),
    { size: 123n, edition: 'original_fa_burned', subtitle: id, resolutions: [] });
  assert.deepEqual(uploadInput({ sizeBytes: '123', edition: 'persian_dubbed', resolutions: [1080, 480] }),
    { size: 123n, edition: 'persian_dubbed', subtitle: null, resolutions: [1080, 480] });
  for (const body of [
    { sizeBytes: 123, edition: 'original' },
    { sizeBytes: '9223372036854775808', edition: 'original' },
    { sizeBytes: '4', edition: 'original_fa_burned' },
    { sizeBytes: '4', edition: 'persian_dubbed', subtitleSourceId: id },
    { sizeBytes: '4', edition: 'persian_dubbed', resolutions: [] },
    { sizeBytes: '4', edition: 'persian_dubbed', resolutions: [720, 720] },
    { sizeBytes: '4', edition: 'persian_dubbed', resolutions: [2160] },
    { sizeBytes: '4', edition: 'subtitle', resolutions: [480] },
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
  const { createHash } = await import('node:crypto');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const { LocalMediaStorage } = await import('../src/media/storage.ts');
  const { hlsFingerprint } = await import('../src/media/integrity.ts');
  const { inspectDownload, inspectVariant, render } = await import('../src/media/ffmpeg.ts');
  const root = await mkdtemp(join(tmpdir(), 'cin media آزمون '));
  try {
    const storage = new LocalMediaStorage(root);
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=854x480:r=12:d=4.5',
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
      await assert.rejects(inspectVariant(storage, output.key), /Invalid MPEG-TS|HLS segment integrity|Media is unavailable/);
    }
    await writeFile(storage.path(key), original);
    assert.ok(await inspectVariant(storage, output.key));
    const variant = await readFile(storage.path(output.key), 'utf8');
    const second = 'generated/480/00001.ts';
    const fingerprint = second + '.sha256-blocks-v2';
    const saved = await readFile(storage.path(fingerprint), 'utf8');
    const seal = 'generated/480/hls.sha256';
    const legacy = createHash('sha256').update(variant);
    for (const segment of [key, second]) {
      legacy.update(createHash('sha256').update(await readFile(storage.path(segment))).digest('hex'));
    }
    const legacyDigest = legacy.digest('hex');

    const otherRevision = hlsFingerprint('different/480/00001.ts', createHash('sha256').update(variant).digest('hex'));
    for (const invalid of [
      saved.replace('sha256', 'sha512'),
      saved.slice(0, -64),
      otherRevision.header + saved.split('\n')[1],
      (await readFile(storage.path(key + '.sha256-blocks-v2'), 'utf8')).split('\n')[0] + '\n' + saved.split('\n')[1],
      saved.slice(0, -1) + (saved.endsWith('a') ? 'b' : 'a'),
    ]) {
      await writeFile(storage.path(fingerprint), invalid);
      await assert.rejects(inspectVariant(storage, output.key), { status: 404 });
    }
    await writeFile(storage.path(fingerprint), saved);
    const swapped = variant.replace('00000.ts', 'swap.ts').replace('00001.ts', '00000.ts').replace('swap.ts', '00001.ts');
    await writeFile(storage.path(output.key), swapped);
    await assert.rejects(inspectVariant(storage, output.key), { status: 404 });
    await writeFile(storage.path(output.key), variant);

    await storage.remove(fingerprint);
    await storage.remove(seal);
    await assert.rejects(inspectVariant(storage, output.key), { status: 404 });
    assert.equal(await storage.inspect(fingerprint), null);
    await writeFile(storage.path(seal), 'a'.repeat(64));
    await assert.rejects(inspectVariant(storage, output.key), /HLS segment integrity/);
    assert.equal(await storage.inspect(fingerprint), null);
    await writeFile(storage.path(seal), legacyDigest);
    assert.ok(await inspectVariant(storage, output.key));
    assert.equal(await readFile(storage.path(fingerprint), 'utf8'), saved);

    const [download] = await render(storage, 'source.mp4', undefined, 'generated-download', 'download', 480);
    await inspectDownload(storage, download.key, download.size);
    await storage.write('subtitle.srt', '1\r\n00:00:00,000 --> 00:00:02,000\r\nزیرنویس فارسی\r\n');
    const [subtitled] = await render(storage, 'source.mp4', 'subtitle.srt', 'generated-subtitles', 'download', 480);
    await inspectDownload(storage, subtitled.key, subtitled.size);
    const frame = key => execFileSync('ffmpeg', ['-v', 'error', '-ss', '0.5', '-i', storage.path(key),
      '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1']);
    assert.ok(frame(subtitled.key).some(pixel => pixel > 100), 'Expected visible subtitle pixels on black');
    assert.ok(frame(download.key).every(pixel => pixel < 20));
    await writeFile(storage.path(download.key), Buffer.alloc(Number(download.size)));
    await assert.rejects(inspectDownload(storage, download.key, download.size), /Invalid MP4/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
