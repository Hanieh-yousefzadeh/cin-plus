import { createHash } from 'node:crypto';
import type { Response } from 'express';
import { pipeline } from 'node:stream/promises';
import { mediaUnavailable } from './delivery-access.js';
import type { MediaRead, MediaStorage } from './storage.js';

export function outputVersion(key: string) {
  return createHash('sha256').update(key).digest('base64url');
}

export async function openMedia(storage: MediaStorage, key: string) {
  const file = await storage.openRead(key);
  if (!file) mediaUnavailable();
  return file;
}

export async function readPlaylist(storage: MediaStorage, key: string, maxBytes: number) {
  const file = await openMedia(storage, key);
  try {
    if (file.size > BigInt(maxBytes)) mediaUnavailable();
    const chunks = [];
    let bytes = 0;
    for await (const chunk of file.stream()) {
      bytes += chunk.length;
      if (bytes > maxBytes) mediaUnavailable();
      chunks.push(chunk);
    }
    if (BigInt(bytes) !== file.size) mediaUnavailable();
    return Buffer.concat(chunks).toString('utf8');
  } finally {
    await file.close();
  }
}

const transferRecheckMs = 250;
type AuthorizationWindow = { nowUs: bigint; untilUs: bigint | null };

export async function streamMedia(
  response: Response, file: MediaRead, authorize: () => Promise<AuthorizationWindow>,
  prepare: () => void, range?: { start: number; end: number },
) {
  let nextCheck = 0;
  let timer: NodeJS.Timeout | undefined;
  let pending: Promise<void> | undefined;
  const controller = new AbortController();
  let source: ReturnType<MediaRead['stream']> | undefined;

  function abort() {
    controller.abort();
    source?.destroy();
    response.destroy();
  }
  const close = () => { if (!response.writableFinished) abort(); };

  function check() {
    if (pending) return pending;
    clearTimeout(timer);
    const startedAt = performance.now();
    pending = authorize().then(({ nowUs, untilUs }) => {
      const interval = untilUs === null ? transferRecheckMs : Math.min(transferRecheckMs, Number(untilUs - nowUs) / 1000);
      nextCheck = startedAt + interval;
      if (!controller.signal.aborted) {
        timer = setTimeout(() => { void check().catch(abort); }, Math.max(1, nextCheck - performance.now()));
      }
    }).finally(() => { pending = undefined; });
    return pending;
  }

  response.once('close', close);
  try {
    if (response.destroyed) return;
    await check();
    if (response.destroyed) return;
    prepare();
    if (response.req.method === 'HEAD') {
      response.end();
      return;
    }
    const input = file.stream(range);
    source = input;
    async function* authorizedChunks() {
      for await (const chunk of input) {
        if (pending || performance.now() >= nextCheck) await check();
        if (controller.signal.aborted) return;
        yield chunk;
      }
    }
    await pipeline(authorizedChunks(), response, { signal: controller.signal });
  } catch (error) {
    if (!response.destroyed) throw error;
  } finally {
    response.off('close', close);
    controller.abort();
    clearTimeout(timer);
    source?.destroy();
  }
}
