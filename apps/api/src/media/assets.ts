import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import { CatalogError } from '../catalog/input.ts';
import { validateAttachment } from '../support/file-content.ts';
import { mediaUnavailable } from './delivery-access.ts';
import { byteRange } from './delivery-download.ts';
import { openMedia, streamMedia } from './delivery-files.ts';
import { inspectDownload, probeTrailer } from './ffmpeg.ts';
import type { MediaStorage } from './storage.ts';
import { positiveEnv } from './uploads.ts';

export const imageTypes = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' } as const;
export const imageLimit = 5_000_000;
export const trailerLimit = 128_000_000;
export type AssetScope = 'avatars' | 'items' | 'people' | 'seasons' | 'trailers' | 'backdrops' | 'collections';

const format = { png: 'PNG', jpeg: 'JPEG', webp: 'WEBP' } as const;

export function configuredAssetStorage(storage: MediaStorage | undefined) {
  if (!storage) throw new CatalogError(503, 'Media storage is unavailable.');
  return storage;
}

export function assetMediaType(scope: AssetScope, owner: string, key: string | null | undefined) {
  const prefix = `assets/${scope}/${owner}/`;
  if (!key?.startsWith(prefix)) return;
  const filename = /^([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\.(png|jpeg|webp|mp4)$/.exec(key.slice(prefix.length));
  if (!filename) return;
  const extension = filename[2];
  if (scope === 'trailers') return extension === 'mp4' ? 'video/mp4' : undefined;
  if (extension !== 'mp4') return imageTypes[extension as keyof typeof imageTypes];
}

export async function removeAssetQuietly(storage: MediaStorage, key: string) {
  try { await storage.remove(key); }
  catch { console.error('Media asset cleanup failed.'); }
}

export async function storeAsset(
  storage: MediaStorage, request: Request, response: Response, scope: AssetScope, owner: string,
  persist: (key: string, markWritten: () => void) => Promise<void>,
) {
  const type = request.get('Content-Type');
  const encoding = request.get('Content-Encoding');
  const trailer = scope === 'trailers';
  const extension = trailer ? (type === 'video/mp4' ? 'mp4' : undefined)
    : (Object.keys(imageTypes) as (keyof typeof imageTypes)[]).find(key => imageTypes[key] === type);
  if (!extension || (encoding && encoding !== 'identity')) {
    response.status(415).json({ error: 'Unsupported media format or encoding.' });
    return;
  }
  const length = request.get('Content-Length');
  if (!length || !/^[1-9]\d*$/.test(length)) throw new CatalogError(400, 'A positive Content-Length is required.');
  const bytes = Number(length);
  const maxBytes = trailer ? positiveEnv('MEDIA_TRAILER_MAX_BYTES', trailerLimit, Number.MAX_SAFE_INTEGER) : imageLimit;
  if (bytes > maxBytes) {
    response.status(413).json({ error: 'Media asset is too large.' });
    return;
  }

  const upload = 'assets/' + randomUUID();
  const target = `assets/${scope}/${owner}/${randomUUID()}.${extension}`;
  let mayHaveCommitted = false;
  try {
    const { key } = await storage.stage(upload, request, bytes);
    if (extension === 'mp4') {
      try { await inspectDownload(storage, key, BigInt(bytes), 10_000); }
      catch { throw new CatalogError(400, 'Invalid MP4 trailer.'); }
      await probeTrailer(storage, key);
    } else {
      try { await validateAttachment(storage.path(key), format[extension]); }
      catch (error) {
        if (error instanceof CatalogError && error.status === 400) throw new CatalogError(400, 'Invalid or unsafe image.');
        throw error;
      }
    }
    await storage.assemble([key], target, BigInt(bytes), 30_000);
    // Once the transaction body succeeds, a connection failure might hide a committed reference.
    await persist(target, () => { mayHaveCommitted = true; });
  } catch (error) {
    if (!mayHaveCommitted) await removeAssetQuietly(storage, target);
    throw error;
  } finally {
    await removeAssetQuietly(storage, 'uploads/' + upload);
  }
  response.status(204).end();
}

export async function sendAsset(
  storage: MediaStorage, response: Response, scope: AssetScope, owner: string, key: string | null | undefined,
  authorize: () => Promise<{ nowUs: bigint; untilUs: bigint | null }>,
) {
  const type = assetMediaType(scope, owner, key);
  if (!type || !key) mediaUnavailable();
  const file = await openMedia(storage, key);
  try {
    // Unconditional Range for trailers. An unsupported validator falls back to a complete response.
    const range = scope === 'trailers' && !response.req.get('If-Range') ? byteRange(response.req.get('Range'), file.size) : undefined;
    if (range === null) {
      await authorize();
      response.set('Content-Range', `bytes */${file.size}`).status(416).end();
      return;
    }
    await streamMedia(response, file, authorize, () => {
      response.set({ 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Content-Length': String(
        range ? BigInt(range.end - range.start + 1) : file.size,
      ) });
      if (scope === 'trailers') response.set('Accept-Ranges', 'bytes');
      if (range) response.status(206).set('Content-Range', `bytes ${range.start}-${range.end}/${file.size}`);
    }, range);
  } finally {
    await file.close();
  }
}
