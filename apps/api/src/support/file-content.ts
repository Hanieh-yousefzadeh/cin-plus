import { spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { crc32 } from 'node:zlib';
import { validateClassicPdf } from './pdf-structure.js';
import { CatalogError } from '../catalog/input.js';
import type { SupportFileFormat } from '../generated/prisma/client.js';

export const formats = ['PDF', 'JPG', 'JPEG', 'PNG', 'WEBP', 'TXT'] as const;
export const mimeTypes: Record<SupportFileFormat, string> = {
  PDF: 'application/pdf', JPG: 'image/jpeg', JPEG: 'image/jpeg', PNG: 'image/png', WEBP: 'image/webp', TXT: 'text/plain',
};

function invalidFile(): never {
  throw new CatalogError(400, 'Invalid or unsafe support attachment.');
}

export function attachmentFormat(filename: string): SupportFileFormat {
  if (filename.length > 255 || /[\\/\p{Cc}]/u.test(filename)) invalidFile();
  const suffix = /\.([a-z]+)$/i.exec(filename)?.[1].toUpperCase();
  const format = formats.find(candidate => candidate === suffix);
  if (!format) invalidFile();
  return format;
}

function validPng(bytes: Buffer) {
  if (!bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return false;
  for (let start = 8; start + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(start);
    const end = start + 12 + length;
    if (end > bytes.length || crc32(bytes.subarray(start + 4, end - 4)) !== bytes.readUInt32BE(end - 4)) return false;
    const kind = bytes.toString('ascii', start + 4, start + 8);
    if (start === 8 && (kind !== 'IHDR' || length !== 13)) return false;
    if (kind === 'IEND') return !length && end === bytes.length;
    start = end;
  }
  return false;
}

function validJpeg(bytes: Buffer) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return false;
  let start = 2;
  let scanned = false;
  while (start + 1 < bytes.length && bytes[start++] === 0xff) {
    while (bytes[start] === 0xff) start++;
    const marker = bytes[start++];
    if (marker === 0xd9) return scanned && start === bytes.length;
    if (marker === 0 || marker === 0xd8 || start + 2 > bytes.length) return false;
    const length = bytes.readUInt16BE(start);
    if (length < 2 || start + length > bytes.length) return false;
    start += length;
    if (marker !== 0xda) continue;
    scanned = true;
    while (start + 1 < bytes.length) {
      const next = bytes.indexOf(0xff, start);
      if (next < 0) return false;
      let end = next + 1;
      while (bytes[end] === 0xff) end++;
      const code = bytes[end];
      if (code !== 0 && !(code >= 0xd0 && code <= 0xd7)) {
        start = next;
        break;
      }
      start = end + 1;
    }
  }
  return false;
}

function validWebp(bytes: Buffer) {
  if (bytes.length < 20 || bytes.toString('ascii', 0, 4) !== 'RIFF'
      || bytes.readUInt32LE(4) !== bytes.length - 8 || bytes.toString('ascii', 8, 12) !== 'WEBP') return false;
  let start = 12;
  let image = false;
  while (start + 8 <= bytes.length) {
    const length = bytes.readUInt32LE(start + 4);
    const chunk = bytes.toString('ascii', start, start + 4);
    if (!['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ICCP', 'EXIF', 'XMP '].includes(chunk)) return false;
    if (chunk === 'VP8 ' || chunk === 'VP8L') {
      if (image) return false;
      image = true;
    }
    start += 8 + length + (length % 2);
  }
  return image && start === bytes.length;
}

const invalidImageDiagnostic = /invalid data found when processing input|error (?:while decoding|submitting (?:a )?packet to) (?:stream|decoder)|no (?:frame|image data)|empty output|image size .* exceeds (?:the )?(?:specified )?max/iu;

// A decoder can emit a generic decoding error after a resource failure.
const unavailableImageDiagnostic = /cannot allocate memory|out of memory|resource temporarily unavailable|permission denied|no space left on device|(?:encoder|decoder) .*not found/iu;

async function decodeImage(path: string, demuxer: string) {
  const unavailable = () => new CatalogError(503, 'Support image validation is temporarily unavailable.');
  let child;
  try {
    child = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-xerror', '-abort_on', 'empty_output',
      '-max_alloc', '67108864', '-threads', '1', '-max_pixels', '16777216', '-protocol_whitelist', 'pipe',
      '-f', demuxer, '-i', 'pipe:0', '-f', 'null', '-'],
    { stdio: ['pipe', 'ignore', 'pipe'], signal: AbortSignal.timeout(5000), killSignal: 'SIGKILL' });
  } catch {
    throw unavailable();
  }
  let diagnostic = '';
  let processFailed = false;
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk: string) => { diagnostic = (diagnostic + chunk).slice(-8192); });
  child.on('error', () => { processFailed = true; });
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(resolve =>
    child.once('close', (code, signal) => resolve({ code, signal })));
  const input = pipeline(createReadStream(path), child.stdin).then(() => true, () => false);
  const [read, { code, signal }] = await Promise.all([input, exited]);
  if (processFailed || signal || unavailableImageDiagnostic.test(diagnostic)) throw unavailable();
  if (read && code === 0) return;
  if (code !== 0 && invalidImageDiagnostic.test(diagnostic)) invalidFile();
  throw unavailable();
}

export async function validateAttachment(path: string, format: SupportFileFormat) {
  const bytes = await readFile(path);
  if (!bytes.length) invalidFile();
  if (format === 'PDF') {
    try { return validateClassicPdf(bytes); }
    catch { return invalidFile(); }
  }
  if (format === 'TXT') {
    let text: string;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch { return invalidFile(); }
    if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/u.test(text)
        || /^(?:#!|%PDF-)/iu.test(text.trimStart())
        || /<\s*(?:script|html|svg|iframe|object|embed)\b/iu.test(text)) invalidFile();
    if (!text.length) invalidFile(); // Accept a leading UTF-8 BOM, but not a BOM-only file.
    return;
  }
  if (format === 'PNG' && validPng(bytes)) return decodeImage(path, 'png_pipe');
  if (format === 'WEBP' && validWebp(bytes)) return decodeImage(path, 'webp_pipe');
  if ((format === 'JPG' || format === 'JPEG') && validJpeg(bytes)) return decodeImage(path, 'jpeg_pipe');
  invalidFile();
}
