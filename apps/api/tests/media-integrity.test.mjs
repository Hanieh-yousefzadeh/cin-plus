import assert from 'node:assert/strict';
import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buffer } from 'node:stream/consumers';
import { test } from 'node:test';
import { openVerifiedMedia, sealOutput } from '../dist/media/integrity.js';
import { LocalMediaStorage } from '../dist/media/storage.js';

test('a Range verifies only the relevant blocks of the pinned media descriptor', async t => {
  const root = await mkdtemp(join(tmpdir(), 'cin-integrity-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const storage = new LocalMediaStorage(root);
  const key = 'video.mp4';
  const bytes = Buffer.alloc(200_000, 0x42);
  await writeFile(storage.path(key), bytes);
  await sealOutput(storage, key);
  const opened = storage.openRead.bind(storage);
  const reads = [];
  storage.openRead = async name => {
    const file = await opened(name);
    if (!file || name !== key) return file;
    return { ...file, stream(range) { reads.push(range); return file.stream(range); } };
  };
  const file = await openVerifiedMedia(storage, key);
  try {
    await rename(storage.path(key), storage.path('previous.mp4'));
    await writeFile(storage.path(key), Buffer.alloc(bytes.length, 0x43));
    const range = { start: 65_530, end: 65_540 };
    assert.deepEqual(await buffer(file.stream(range)), bytes.subarray(range.start, range.end + 1));
    assert.deepEqual(reads, [{ start: 0, end: 131_071 }]);
  } finally {
    await file.close();
  }

  const replaced = await openVerifiedMedia(storage, key);
  try {
    await assert.rejects(buffer(replaced.stream({ start: 65_530, end: 65_540 })), { status: 404 });
  } finally {
    await replaced.close();
  }
});

test('a corrupt later block ends delivery without emitting any bytes from that block', async t => {
  const root = await mkdtemp(join(tmpdir(), 'cin-integrity-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const storage = new LocalMediaStorage(root);
  const key = '00000.ts';
  const bytes = Buffer.alloc(188 * 512, 0x47);
  await writeFile(storage.path(key), bytes);
  await sealOutput(storage, key);
  bytes[70_000] ^= 1;
  await writeFile(storage.path(key), bytes);

  const file = await openVerifiedMedia(storage, key);
  try {
    const emitted = [];
    await assert.rejects(async () => {
      for await (const chunk of file.stream()) emitted.push(chunk);
    }, { status: 404 });
    assert.deepEqual(Buffer.concat(emitted), bytes.subarray(0, 65_536));
  } finally {
    await file.close();
  }
});
