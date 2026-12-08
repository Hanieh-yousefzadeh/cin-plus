import { mediaUnavailable, type loadDelivery } from './delivery-access.js';
import { outputVersion } from './delivery-files.js';

export function downloadAsset(delivery: Awaited<ReturnType<typeof loadDelivery>>, quality: number, revision: string) {
  const asset = delivery.qualities.find(row => row.resolution === quality)?.download;
  if (!asset || outputVersion(asset.object_key) !== revision) mediaUnavailable();
  return asset;
}

export function byteRange(header: string | undefined, size: bigint) {
  if (header === undefined) return undefined;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match || (!match[1] && !match[2]) || size <= 0n) return null;
  if (!match[1]) {
    const suffix = BigInt(match[2]);
    if (suffix === 0n) return null;
    return { start: Number(size > suffix ? size - suffix : 0n), end: Number(size - 1n) };
  }
  const start = BigInt(match[1]);
  const end = match[2] ? BigInt(match[2]) : size - 1n;
  if (start >= size || end < start) return null;
  return { start: Number(start), end: Number(end < size ? end : size - 1n) };
}
