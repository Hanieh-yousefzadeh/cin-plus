import { randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { deflateSync } from 'node:zlib';

const width = 216;
const height = 56;
const ttl = 120_000;
const capacity = 1_000;
const digits = [
  [14, 17, 19, 21, 25, 17, 14], [4, 12, 4, 4, 4, 4, 14],
  [14, 17, 1, 2, 4, 8, 31], [30, 1, 1, 14, 1, 1, 30],
  [2, 6, 10, 18, 31, 2, 2], [31, 16, 16, 30, 1, 1, 30],
  [14, 16, 16, 30, 17, 17, 14], [31, 1, 2, 4, 8, 8, 8],
  [14, 17, 17, 14, 17, 17, 14], [14, 17, 17, 15, 1, 1, 14],
];

function chunk(name: string, contents: Buffer) {
  const body = Buffer.concat([Buffer.from(name), contents]);
  let crc = 0xffffffff;
  for (const byte of body) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  const length = Buffer.alloc(4);
  const checksum = Buffer.alloc(4);
  length.writeUInt32BE(contents.length);
  checksum.writeUInt32BE((~crc) >>> 0);
  return Buffer.concat([length, body, checksum]);
}

function render(answer: string) {
  const stride = 1 + width * 3;
  const pixels = Buffer.alloc(stride * height);
  function pixel(x: number, y: number, red: number, green: number, blue: number) {
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    const index = y * stride + 1 + x * 3;
    pixels[index] = red;
    pixels[index + 1] = green;
    pixels[index + 2] = blue;
  }

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) pixel(x, y, 108 - (x >> 2), 79 - (x >> 2), 152 - (x >> 3));
  }
  for (let line = 0; line < 6; line++) {
    const offset = randomInt(height);
    const phase = randomInt(100);
    for (let x = 0; x < width; x++) {
      pixel(x, Math.round(offset + 7 * Math.sin((x + phase) / 18)), 50, 23, 85);
    }
  }
  for (const [index, digit] of Array.from(answer).entries()) {
    const rows = digits[Number(digit)];
    const left = 34 + index * 43 + randomInt(-5, 6);
    const top = 10 + randomInt(-4, 5);
    const tilt = randomInt(-3, 4) / 12;
    for (const [row, bits] of rows.entries()) {
      for (let col = 0; col < 5; col++) {
        if (!(bits & (16 >> col))) continue;
        for (let dy = 0; dy < 5; dy++) {
          for (let dx = 0; dx < 5; dx++) {
            pixel(left + col * 5 + dx + Math.round((row * 5 + dy - 17) * tilt), top + row * 5 + dy, 255, 249, 255);
          }
        }
      }
    }
  }
  for (let i = 0; i < 390; i++) {
    const light = i % 2 === 0;
    pixel(randomInt(width), randomInt(height), light ? 192 : 38, light ? 160 : 20, light ? 228 : 62);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0)),
  ]).toString('base64');
}

export function localRecoveryCaptcha() {
  const challenges = new Map<string, { answer: string; expiresAt: number }>();
  return {
    async createCaptcha(signal: AbortSignal) {
      signal.throwIfAborted();
      const now = Date.now();
      for (const [id, challenge] of challenges) if (challenge.expiresAt <= now) challenges.delete(id);
      if (challenges.size >= capacity) throw new Error('Recovery CAPTCHA capacity reached.');
      const id = randomUUID();
      const answer = String(randomInt(10_000)).padStart(4, '0');
      const png = render(answer);
      challenges.set(id, { answer, expiresAt: now + ttl });
      return { id, png };
    },
    async verifyCaptcha(id: string, answer: string, signal: AbortSignal) {
      signal.throwIfAborted();
      const challenge = challenges.get(id);
      challenges.delete(id);
      return Boolean(challenge && challenge.expiresAt > Date.now() && /^\d{4}$/.test(answer)
        && timingSafeEqual(Buffer.from(answer), Buffer.from(challenge.answer)));
    },
  };
}
