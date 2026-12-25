import { posix } from 'node:path';
import { mediaUnavailable, type DeliveryTarget, type loadDelivery } from './delivery-access.ts';
import { outputVersion, readPlaylist } from './delivery-files.ts';
import { parseMasterPlaylist } from './ffmpeg.ts';
import { isHlsSegmentName, readHlsVariant } from './hls-playlist.ts';
import type { MediaStorage } from './storage.ts';

export { parseMediaPlaylist } from './hls-playlist.ts';

type Delivery = Awaited<ReturnType<typeof loadDelivery>>;

export function mediaBase(target: DeliveryTarget) {
  return `/media/${target.itemId}/editions/${target.editionId}/releases/${target.releaseId}`;
}

async function masterEntries(storage: MediaStorage, delivery: Delivery) {
  if (!delivery.masterKey) mediaUnavailable();
  const content = await readPlaylist(storage, delivery.masterKey, 64 * 1024);
  try { return parseMasterPlaylist(content, delivery.masterKey); }
  catch { mediaUnavailable(); }
}

export async function masterPlaylist(storage: MediaStorage, target: DeliveryTarget, delivery: Delivery) {
  const entries = await masterEntries(storage, delivery);
  const variants = [];
  for (const { key, tag } of entries) {
    const row = delivery.qualities.find(quality => quality.hls_playlist_key === key);
    if (!row) continue;
    variants.push(tag, `${mediaBase(target)}/hls/${row.resolution}/${outputVersion(key)}/stream.m3u8`);
  }
  if (variants.length === 0) mediaUnavailable();
  return ['#EXTM3U', '#EXT-X-VERSION:6', '#EXT-X-INDEPENDENT-SEGMENTS', ...variants, ''].join('\n');
}

export function currentVariantKey(delivery: Delivery, resolution: number, revision: string) {
  const key = delivery.qualities.find(row => row.resolution === resolution)?.hls_playlist_key;
  if (!key || outputVersion(key) !== revision) mediaUnavailable();
  return key;
}

export async function variantKey(storage: MediaStorage, delivery: Delivery, resolution: number, revision: string) {
  const key = currentVariantKey(delivery, resolution, revision);
  if (!(await masterEntries(storage, delivery)).some(entry => entry.key === key)) mediaUnavailable();
  return key;
}

export async function mediaPlaylist(storage: MediaStorage, target: DeliveryTarget, key: string, resolution: number, revision: string) {
  const { lines, segments } = await readHlsVariant(storage, key);
  const path = `${mediaBase(target)}/hls/${resolution}/${revision}/segments/`;
  return lines.map(line => segments.has(line) ? path + line : line).join('\n') + '\n';
}

export async function segmentKey(storage: MediaStorage, key: string, segment: unknown) {
  if (!isHlsSegmentName(segment)) mediaUnavailable();
  const parsed = await readHlsVariant(storage, key);
  if (!parsed.segments.has(segment)) mediaUnavailable();
  let start = 0;
  let length = 0;
  for (const line of parsed.lines) {
    if (line.startsWith('#EXTINF:')) length = Number(line.slice(8, -1)) * 1000;
    else if (parsed.segments.has(line)) {
      if (line === segment) return { key: posix.join(posix.dirname(key), segment),
        playlistDigest: parsed.playlistDigest, range: [Math.round(start), Math.round(start + length)] as [number, number] };
      start += length;
    }
  }
  mediaUnavailable();
}
