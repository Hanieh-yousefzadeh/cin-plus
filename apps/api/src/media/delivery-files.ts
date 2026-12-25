import { createHash } from 'node:crypto';
import { once } from 'node:events';
import type { Response } from 'express';
import { finished } from 'node:stream/promises';
import { CatalogError } from '../catalog/input.ts';
import { mediaUnavailable } from './delivery-access.ts';
import type { MediaRead, MediaStorage } from './storage.ts';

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

function authorizationDeadline(startedAt: number, { nowUs, untilUs }: AuthorizationWindow) {
  const interval = untilUs === null ? transferRecheckMs : Math.min(transferRecheckMs, Number(untilUs - nowUs) / 1000);
  return startedAt + interval;
}

function unavailable() {
  return new CatalogError(503, 'Media authorization is temporarily unavailable.');
}

export async function sendAuthorizedPlaylist(
  response: Response, body: string, authorize: () => Promise<AuthorizationWindow>,
) {
  for (let attempt = 0; attempt < 3 && !response.destroyed; attempt++) {
    const startedAt = performance.now();
    const window = await authorize();
    if (response.destroyed) return;
    if (performance.now() < authorizationDeadline(startedAt, window)) {
      response.type('application/vnd.apple.mpegurl').send(body);
      return;
    }
  }
  if (!response.destroyed) throw unavailable();
}

export async function streamMedia(
  response: Response, file: MediaRead, authorize: () => Promise<AuthorizationWindow>,
  prepare: () => void, range?: { start: number; end: number }, now = () => performance.now(),
) {
  let nextCheck = 0;
  let timer: NodeJS.Timeout | undefined;
  let pending: Promise<void> | undefined;
  const controller = new AbortController();
  let source: ReturnType<MediaRead['stream']> | undefined;

  function abort() {
    if (controller.signal.aborted) return;
    controller.abort();
    source?.destroy();
    response.destroy();
  }
  const close = () => { if (!response.writableFinished) abort(); };

  function check() {
    if (pending) return pending;
    clearTimeout(timer);
    const startedAt = now();
    let timeout: NodeJS.Timeout;
    const deadline = new Promise<never>((_resolve, reject) => {
      timeout = setTimeout(() => reject(unavailable()), 5000);
    });
    pending = Promise.race([authorize(), deadline]).then(window => {
      nextCheck = authorizationDeadline(startedAt, window);
      if (!controller.signal.aborted && now() < nextCheck) {
        timer = setTimeout(() => { void check().catch(abort); }, Math.max(1, nextCheck - now()));
      }
    }).finally(() => { clearTimeout(timeout); pending = undefined; });
    return pending;
  }

  function current() {
    return !pending && now() < nextCheck;
  }

  response.once('close', close);
  try {
    if (response.destroyed) return;
    await check();
    if (controller.signal.aborted) return;
    if (response.req.method !== 'HEAD') {
      const input = file.stream(range);
      source = input;
      for await (const chunk of input) {
        for (let retries = 0; !controller.signal.aborted;) {
          if (current()) {
            if (!response.headersSent) prepare();
            // Write here, before an asynchronous stream stage can queue the chunk.
            if (current()) {
              if (!response.write(chunk)) await once(response, 'drain', { signal: controller.signal });
              break;
            }
          }
          if (retries++ === 2) throw unavailable();
          await check();
        }
        if (controller.signal.aborted) return;
      }
    } else {
      for (let retries = 0; !current() && !controller.signal.aborted; retries++) {
        if (retries === 2) throw unavailable();
        await check();
      }
    }
    if (controller.signal.aborted) return;
    if (!response.headersSent) prepare();
    response.end();
    await finished(response, { cleanup: true });
    return response.writableFinished;
  } catch (error) {
    if (response.headersSent) abort();
    else if (!response.destroyed) throw error;
  } finally {
    response.off('close', close);
    controller.abort();
    clearTimeout(timer);
    source?.destroy();
  }
}
