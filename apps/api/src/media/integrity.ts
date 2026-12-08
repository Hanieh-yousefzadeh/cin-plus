import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { mediaUnavailable } from './delivery-access.js';
import type { MediaRead, MediaStorage } from './storage.js';

const blockBytes = 64 * 1024;
const checksumBytes = 64;
export const blockChecksum = (block: Buffer) => createHash('sha256').update(block).digest('hex');
export const integrityKey = (key: string) => key + '.sha256-blocks';

export async function* integrityBlocks(input: Readable) {
  let block = Buffer.allocUnsafe(blockBytes);
  let length = 0;
  try {
    for await (const bytes of input) {
      const chunk: Buffer = bytes;
      for (let offset = 0; offset < chunk.length;) {
        const count = Math.min(chunk.length - offset, blockBytes - length);
        chunk.copy(block, length, offset, offset + count);
        length += count;
        offset += count;
        if (length === blockBytes) {
          yield block;
          block = Buffer.allocUnsafe(blockBytes);
          length = 0;
        }
      }
    }
    if (length) yield block.subarray(0, length);
  } finally {
    input.destroy();
  }
}

export async function sealOutput(storage: MediaStorage, key: string) {
  const file = await storage.openRead(key);
  if (!file) throw new Error('Unreadable media output.');
  try {
    const digests = [];
    let size = 0n;
    for await (const block of integrityBlocks(file.stream())) {
      digests.push(blockChecksum(block));
      size += BigInt(block.length);
    }
    if (size !== file.size) throw new Error('Incomplete media output.');
    await storage.write(integrityKey(key), digests.join(''));
    return size;
  } finally {
    await file.close();
  }
}

export async function openVerifiedMedia(storage: MediaStorage, key: string): Promise<MediaRead> {
  const file = await storage.openRead(key);
  if (!file) mediaUnavailable();
  let metadata: MediaRead | null = null;
  try {
    metadata = await storage.openRead(integrityKey(key));
    const count = Math.ceil(Number(file.size) / blockBytes);
    if (!metadata || metadata.size !== BigInt(count * checksumBytes)) mediaUnavailable();
    const checksums = metadata;
    const media = file;
    const size = Number(media.size);

    async function* verified(range?: { start: number; end: number }) {
      const { start, end } = range ?? { start: 0, end: size - 1 };
      let index = Math.floor(start / blockBytes);
      const last = Math.floor(end / blockBytes);
      const hashes = checksums.stream({ start: index * checksumBytes, end: (last + 1) * checksumBytes - 1 });
      const data = media.stream({ start: index * blockBytes, end: Math.min((last + 1) * blockBytes, size) - 1 });
      const expected = integrityBlocks(hashes);
      let digests = Buffer.alloc(0);
      let offset = 0;
      try {
        for await (const block of integrityBlocks(data)) {
          if (offset === digests.length) {
            const next = await expected.next();
            if (next.done) mediaUnavailable();
            digests = next.value;
            offset = 0;
          }
          const position = index * blockBytes;
          if (index > last || block.length !== Math.min(blockBytes, size - position) ||
              blockChecksum(block) !== digests.toString('latin1', offset, offset + checksumBytes)) mediaUnavailable();
          offset += checksumBytes;
          index++;
          yield block.subarray(Math.max(0, start - position), Math.min(block.length, end - position + 1));
        }
        if (index <= last) mediaUnavailable();
      } finally {
        // Destroy both sources even if the consumer stops between verified blocks.
        data.destroy();
        hashes.destroy();
        await expected.return(undefined);
      }
    }
    return {
      size: file.size,
      stream: range => Readable.from(verified(range), { objectMode: false, highWaterMark: 1 }),
      async close() { await Promise.all([file.close(), checksums.close()]); },
    };
  } catch (error) {
    await Promise.all([file.close(), metadata?.close()]);
    throw error;
  }
}
