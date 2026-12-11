import { mediaUnavailable, type loadDelivery } from './delivery-access.ts';
import { outputVersion } from './delivery-files.ts';

export function downloadAsset(delivery: Awaited<ReturnType<typeof loadDelivery>>, quality: number, revision: string) {
  const asset = delivery.qualities.find(row => row.resolution === quality)?.download;
  if (!asset || outputVersion(asset.object_key) !== revision) mediaUnavailable();
  return asset;
}

const maxEmptyRangeMembers = 16;

export function byteRange(header: string | undefined, size: bigint) {
  if (header === undefined) return undefined;
  const field = /^bytes=(.*)$/i.exec(header.trim());
  if (!field) return null;
  const rawMembers = field[1].split(',');
  const members = rawMembers.length === 1 ? rawMembers : rawMembers.map(member => member.trim()).filter(Boolean);
  if (members.length === 0 || rawMembers.length - members.length > maxEmptyRangeMembers) return null;
  if (members.length > 1) {
    for (const member of members) {
      const range = /^(\d*)-(\d*)$/.exec(member);
      if (!range || (!range[1] && !range[2]) ||
          (range[1] && range[2] && BigInt(range[2]) < BigInt(range[1]))) return null;
    }
    return undefined;
  }
  const match = /^(\d*)-(\d*)$/.exec(members[0]);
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
