import { createHash } from 'node:crypto';
import { mediaUnavailable } from './delivery-access.js';
import { readPlaylist } from './delivery-files.js';
import type { MediaStorage } from './storage.js';

const variantTag = /^#(?:EXTM3U|EXT-X-(?:VERSION|TARGETDURATION|MEDIA-SEQUENCE):\d+|EXT-X-PLAYLIST-TYPE:VOD|EXT-X-INDEPENDENT-SEGMENTS|EXTINF:\d+(?:\.\d+)?,|EXT-X-ENDLIST)$/;
const segmentName = /^[0-9]{1,12}\.ts$/;

export function isHlsSegmentName(value: unknown): value is string {
  return typeof value === 'string' && segmentName.test(value);
}

export function parseMediaPlaylist(content: string) {
  const lines = content.split(/\r?\n/).filter(Boolean);
  const segments = new Set<string>();
  if (lines[0] !== '#EXTM3U' || lines.at(-1) !== '#EXT-X-ENDLIST') mediaUnavailable();
  let expectedSegment = false;
  for (const line of lines) {
    if (expectedSegment) {
      if (!isHlsSegmentName(line) || segments.has(line)) mediaUnavailable();
      segments.add(line);
      expectedSegment = false;
    } else {
      if (!variantTag.test(line)) mediaUnavailable();
      expectedSegment = line.startsWith('#EXTINF:');
    }
  }
  if (expectedSegment || !segments.size) mediaUnavailable();
  return { lines, segments };
}

export async function readHlsVariant(storage: MediaStorage, key: string) {
  const content = await readPlaylist(storage, key, 16 * 1024 * 1024);
  return { content, playlistDigest: createHash('sha256').update(content).digest('hex'), ...parseMediaPlaylist(content) };
}
