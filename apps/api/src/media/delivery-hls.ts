import { posix } from 'node:path';
import { mediaUnavailable, type DeliveryTarget, type loadDelivery } from './delivery-access.js';
import { outputVersion, readPlaylist } from './delivery-files.js';
import { parseMasterPlaylist } from './ffmpeg.js';
import type { MediaStorage } from './storage.js';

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

const variantTag = /^#(?:EXTM3U|EXT-X-(?:VERSION|TARGETDURATION|MEDIA-SEQUENCE):\d+|EXT-X-PLAYLIST-TYPE:VOD|EXT-X-INDEPENDENT-SEGMENTS|EXTINF:\d+(?:\.\d+)?,|EXT-X-ENDLIST)$/;
const segmentName = /^[0-9]{1,12}\.ts$/;

export function parseMediaPlaylist(content: string) {
  const lines = content.split(/\r?\n/).filter(Boolean);
  const segments = new Set<string>();
  if (lines[0] !== '#EXTM3U' || lines.at(-1) !== '#EXT-X-ENDLIST') mediaUnavailable();
  let expectedSegment = false;
  for (const line of lines) {
    if (expectedSegment) {
      if (!segmentName.test(line) || segments.has(line)) mediaUnavailable();
      segments.add(line);
      expectedSegment = false;
    } else {
      if (!variantTag.test(line)) mediaUnavailable();
      expectedSegment = line.startsWith('#EXTINF:');
    }
  }
  if (!segments.size) mediaUnavailable();
  return { lines, segments };
}

export async function mediaPlaylist(storage: MediaStorage, target: DeliveryTarget, key: string, resolution: number, revision: string) {
  const { lines, segments } = parseMediaPlaylist(await readPlaylist(storage, key, 16 * 1024 * 1024));
  const path = `${mediaBase(target)}/hls/${resolution}/${revision}/segments/`;
  return lines.map(line => segments.has(line) ? path + line : line).join('\n') + '\n';
}

export async function segmentKey(storage: MediaStorage, key: string, segment: unknown) {
  if (typeof segment !== 'string' || !segmentName.test(segment)) mediaUnavailable();
  const parsed = parseMediaPlaylist(await readPlaylist(storage, key, 16 * 1024 * 1024));
  if (!parsed.segments.has(segment)) mediaUnavailable();
  return posix.join(posix.dirname(key), segment);
}
