import { spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { crc32 } from 'node:zlib';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFStream } from 'pdf-lib';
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

const blockedPdfNames = new Set([
  'A', 'AA', 'OpenAction', 'JS', 'JavaScript', 'Launch', 'RichMedia', 'Movie', 'Sound', 'Rendition',
  'EmbeddedFile', 'EmbeddedFiles', 'EF', 'Filespec', 'XFA', 'AcroForm', 'Annots', 'Collection',
]);

async function validatePdf(bytes: Buffer) {
  const source = bytes.toString('latin1');
  const end = /startxref[\t\r\n ]+(\d+)[\t\r\n ]+%%EOF[\t\r\n ]*$/.exec(source);
  const decodedNames = source.replace(/#([0-9a-f]{2})/gi, (_match, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  // Limit uploads to classic static PDF. Object/xref streams can embed compressed
  // dictionaries and can inflate before the document's feature checks run.
  if (!/^%PDF-1\.[0-7][\r\n]/.test(source) || !end
      || !/^xref[\t\r\n ]/.test(source.slice(Number(end[1])))
      || /\/(?:ObjStm|XRef|Encrypt)(?![\w])/u.test(decodedNames)) invalidFile();

  try {
    const doc = await PDFDocument.load(bytes, { throwOnInvalidObject: true, updateMetadata: false, parseSpeed: 100 });
    const objects = doc.context.enumerateIndirectObjects().map(([, object]) => object);
    // Visit nested inline dictionaries as well as the document's indirect objects.
    while (objects.length) {
      const object = objects.pop();
      if (object instanceof PDFName && blockedPdfNames.has(object.decodeText())) invalidFile();
      if (object instanceof PDFArray) objects.push(...object.asArray());
      if (object instanceof PDFStream) objects.push(object.dict);
      if (object instanceof PDFDict) {
        for (const [key, value] of object.entries()) objects.push(key, value);
      }
    }
    if (doc.getPageCount() < 1) invalidFile();
  } catch {
    invalidFile();
  }
}

async function decodeImage(path: string, demuxer: string) {
  const child = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-xerror', '-max_alloc', '67108864',
    '-threads', '1', '-max_pixels', '16777216', '-protocol_whitelist', 'pipe', '-f', demuxer,
    '-i', 'pipe:0', '-f', 'null', '-'],
  { stdio: ['pipe', 'ignore', 'ignore'], signal: AbortSignal.timeout(5000), killSignal: 'SIGKILL' });
  const exited = new Promise<boolean>(resolve => {
    child.once('error', () => resolve(false));
    child.once('close', code => resolve(code === 0));
  });
  const input = pipeline(createReadStream(path), child.stdin).then(() => true, () => false);
  const [read, decoded] = await Promise.all([input, exited]);
  if (!read || !decoded) invalidFile();
}

export async function validateAttachment(path: string, format: SupportFileFormat) {
  const bytes = await readFile(path);
  if (!bytes.length) invalidFile();
  if (format === 'PDF') return validatePdf(bytes);
  if (format === 'TXT') {
    let text: string;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch { return invalidFile(); }
    if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/u.test(text)
        || /^(?:#!|%PDF-|\s*<)/iu.test(text.trimStart())
        || /<\s*(?:script|html|svg|iframe|object|embed)\b/iu.test(text)) invalidFile();
    return;
  }
  if (format === 'PNG' && validPng(bytes)) return decodeImage(path, 'png_pipe');
  if (format === 'WEBP' && validWebp(bytes)) return decodeImage(path, 'webp_pipe');
  if ((format === 'JPG' || format === 'JPEG') && validJpeg(bytes)) return decodeImage(path, 'jpeg_pipe');
  invalidFile();
}
