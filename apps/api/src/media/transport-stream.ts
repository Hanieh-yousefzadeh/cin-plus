import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';

const packetBytes = 188;
const invalid = () => new Error('Invalid MPEG-TS segment.');

function section(packet: Buffer, offset: number, table: number) {
  const start = offset + 1 + packet[offset];
  if (start + 3 > packetBytes || packet[start] !== table) throw invalid();
  const end = start + 3 + (packet.readUInt16BE(start + 1) & 0x0fff);
  if (end > packetBytes || end - start < 12) throw invalid();
  return packet.subarray(start, end - 4);
}

export async function inspectTransportStream(path: string) {
  const continuity = new Map<number, number>();
  const programs = new Set<number>();
  const video = new Set<number>();
  let videoPackets = 0;
  let videoStarts = 0;
  let remaining = Buffer.alloc(0);
  let size = 0n;
  const hash = createHash('sha256');
  // Read complete packets with bounded memory, even when the filesystem returns a short read.
  for await (const block of createReadStream(path, { highWaterMark: packetBytes * 256 })) {
    hash.update(block);
    const data = remaining.length ? Buffer.concat([remaining, block]) : block;
    let index = 0;
    for (; index + packetBytes <= data.length; index += packetBytes) {
      const packet = data.subarray(index, index + packetBytes);
      const control = (packet[3] >> 4) & 3;
      if (packet[0] !== 0x47 || (packet[1] & 0x80) || (packet[3] & 0xc0) || !control) throw invalid();
      const pid = packet.readUInt16BE(1) & 0x1fff;
      const adaptation = control & 2 ? packet[4] : 0;
      const offset = control & 2 ? 5 + adaptation : 4;
      if (offset > packetBytes || (control === 2 && offset !== packetBytes)
          || ((control & 1) && offset === packetBytes)) throw invalid();
      if ((control & 2) && adaptation && (packet[5] & 0x80)) continuity.delete(pid);
      if (!(control & 1) || pid === 0x1fff) continue;
      const count = packet[3] & 15;
      const prior = continuity.get(pid);
      if (prior !== undefined && count !== ((prior + 1) & 15)) throw invalid();
      continuity.set(pid, count);
      const starts = (packet[1] & 0x40) !== 0;
      if (starts && pid === 0) {
        const pat = section(packet, offset, 0);
        if ((pat.length - 8) % 4) throw invalid();
        for (let i = 8; i < pat.length; i += 4) {
          if (pat.readUInt16BE(i)) programs.add(pat.readUInt16BE(i + 2) & 0x1fff);
        }
      } else if (starts && programs.has(pid)) {
        const pmt = section(packet, offset, 2);
        if (pmt.length < 12) throw invalid();
        for (let i = 12 + (pmt.readUInt16BE(10) & 0x0fff); i < pmt.length;) {
          if (i + 5 > pmt.length) throw invalid();
          if (pmt[i] === 0x1b) video.add(pmt.readUInt16BE(i + 1) & 0x1fff);
          i += 5 + (pmt.readUInt16BE(i + 3) & 0x0fff);
          if (i > pmt.length) throw invalid();
        }
      } else if (video.has(pid)) {
        videoPackets++;
        if (starts) {
          if (offset + 9 > packetBytes || packet[offset] !== 0 || packet[offset + 1] !== 0
              || packet[offset + 2] !== 1 || (packet[offset + 3] & 0xf0) !== 0xe0) throw invalid();
          videoStarts++;
        }
      }
    }
    size += BigInt(index);
    remaining = data.subarray(index);
  }
  if (remaining.length || !videoStarts || videoPackets < 2) throw invalid();
  return { size, checksum: hash.digest('hex') };
}
