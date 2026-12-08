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

export async function streamMedia(response: Response, file: MediaRead, range?: { start: number; end: number }) {
  if (response.req.method === 'HEAD' || response.destroyed) {
    if (!response.destroyed) response.end();
    return;
  }
  await pipeline(file.stream(range), response);
}
