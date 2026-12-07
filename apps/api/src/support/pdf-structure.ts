import { createRequire } from 'node:module';
import { PDFArray, PDFCatalog, PDFContext, PDFDict, PDFName, PDFNumber, PDFObjectParser,
  PDFPageLeaf, PDFPageTree, PDFRawStream, PDFRef, type PDFObject } from 'pdf-lib';

// pdf-lib's document parser can recover from invalid xref entries. Use its
// object parser only, with the byte boundaries established by the xref table.
const { default: ByteStream } = createRequire(import.meta.url)('pdf-lib/cjs/core/parser/ByteStream.js') as
  typeof import('pdf-lib/cjs/core/parser/ByteStream.js');

const blockedNames = new Set([
  'A', 'AA', 'OpenAction', 'JS', 'JavaScript', 'Launch', 'RichMedia', 'Movie', 'Sound', 'Rendition',
  'EmbeddedFile', 'EmbeddedFiles', 'EF', 'Filespec', 'XFA', 'AcroForm', 'Annots', 'Collection',
  'ObjStm', 'XRef', 'Encrypt',
]);

type XrefObject = { number: number; generation: number; offset: number };
const name = PDFName.of;

function malformed(): never {
  throw new Error('Invalid classic PDF structure.');
}

class BoundedObjectParser extends PDFObjectParser {
  finish() {
    this.skipWhitespaceAndComments();
    return this.bytes.offset();
  }
}

function readXref(source: string, start: number, end: number) {
  const tableHeader = /xref[\t ]*(?:\r\n|\r|\n)/y;
  const subsection = /(\d+)[\t ]+(\d+)[\t ]*(?:\r\n|\r|\n)/y;
  const entry = /(\d{10}) (\d{5}) ([nf])(?:\r\n| [\r\n])/y;
  const trailerHeader = /[\t\r\n ]*trailer(?=[\t\r\n <])[\t\r\n ]*/y;
  let cursor = start;
  function read(pattern: RegExp) {
    pattern.lastIndex = cursor;
    const match = pattern.exec(source);
    if (match && pattern.lastIndex <= end) {
      cursor = pattern.lastIndex;
      return match;
    }
  }
  if (!read(tableHeader)) malformed();

  const rows = new Map<number, { used: boolean; generation: number; offset: number }>();
  const objects: XrefObject[] = [];
  for (let range = read(subsection); range; range = read(subsection)) {
    const first = Number(range[1]);
    const count = Number(range[2]);
    if (!Number.isSafeInteger(first + count) || count < 1 || count > Math.floor((end - cursor) / 20)) malformed();
    for (let number = first; number < first + count; number++) {
      const row = read(entry);
      if (!row || rows.has(number)) malformed();
      const offset = Number(row[1]);
      const generation = Number(row[2]);
      const used = row[3] === 'n';
      if (generation > 65535 || (used && (number === 0 || generation === 65535 || offset < 9 || offset >= start))) malformed();
      rows.set(number, { used, generation, offset });
      if (used) objects.push({ number, generation, offset });
    }
  }
  const zero = rows.get(0);
  if (!zero || zero.used || zero.generation !== 65535 || !objects.length || !read(trailerHeader)) malformed();
  for (const row of rows.values()) {
    if (!row.used && rows.get(row.offset)?.used !== false) malformed();
  }
  return { rows, objects, trailerStart: cursor };
}

function checkPageTree(context: PDFContext, catalog: PDFCatalog) {
  const root = catalog.Pages();
  const pending = [root];
  const visited = new Set<PDFObject>(pending);
  let pages = 0;
  while (pending.length) {
    const node = pending.pop()!;
    for (const ref of node.Kids().asArray()) {
      if (!(ref instanceof PDFRef)) malformed();
      const child = context.lookup(ref);
      if (!child || visited.has(child)) malformed();
      visited.add(child);
      if (child instanceof PDFPageLeaf) pages++;
      else if (child instanceof PDFPageTree) pending.push(child);
      else malformed();
    }
  }
  if (!pages || root.Count().asNumber() !== pages) malformed();
}

export function validateClassicPdf(bytes: Uint8Array) {
  const source = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('latin1');
  const end = /(?:^|[\r\n])startxref[\t\r\n ]+(\d+)[\t\r\n ]+%%EOF[\t\r\n ]*$/.exec(source);
  // Reject unsupported stream types before parsing, including hex-escaped names
  // or names in duplicate dictionary entries that pdf-lib would otherwise collapse.
  const decodedNames = source.replace(/#([0-9a-f]{2})/gi, (_match, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  if (!/^%PDF-1\.[0-7][\r\n]/.test(source) || !end || /\/(?:ObjStm|XRef|Encrypt)(?![\w])/u.test(decodedNames)) malformed();
  const start = Number(end[1]);
  if (!Number.isSafeInteger(start) || start < 9 || start >= end.index) malformed();

  const { rows, objects, trailerStart } = readXref(source, start, end.index);
  const context = PDFContext.create();
  const trailerBytes = bytes.subarray(trailerStart, end.index);
  const trailerParser = new BoundedObjectParser(ByteStream.of(trailerBytes), context);
  const trailer = trailerParser.parseObject();
  if (!(trailer instanceof PDFDict) || trailerParser.finish() !== trailerBytes.length) malformed();
  // This profile accepts a single classic xref, including sparse subsections.
  for (const field of ['Prev', 'XRefStm', 'Encrypt']) if (trailer.has(name(field))) malformed();
  const size = trailer.get(name('Size'));
  if (!(size instanceof PDFNumber) || !Number.isSafeInteger(size.asNumber())
    || [...rows.keys()].some(number => number >= size.asNumber()) || !rows.has(size.asNumber() - 1)) malformed();

  objects.sort((a, b) => a.offset - b.offset);
  const indirectHeader = /(\d+)[\x00\t\n\f\r ]+(\d+)[\x00\t\n\f\r ]+obj(?=[\x00\t\n\f\r ()<>\[\]/%])/y;
  const trivia = /^(?:[\x00\t\n\f\r ]|%[^\r\n]*[\r\n])*$/;
  if (!trivia.test(source.slice(0, objects[0].offset))) malformed();
  const graph: PDFObject[] = [trailer];
  const streams: PDFRawStream[] = [];

  for (const [index, entry] of objects.entries()) {
    indirectHeader.lastIndex = entry.offset;
    const header = indirectHeader.exec(source);
    const limit = objects[index + 1]?.offset ?? start;
    if (!header || Number(header[1]) !== entry.number || Number(header[2]) !== entry.generation
      || indirectHeader.lastIndex >= limit) malformed();

    const body = bytes.subarray(indirectHeader.lastIndex, limit);
    const parser = new BoundedObjectParser(ByteStream.of(body), context);
    const object = parser.parseObject();
    const objectEnd = indirectHeader.lastIndex + parser.finish();
    if (source.slice(objectEnd, objectEnd + 6) !== 'endobj' || objectEnd + 6 > limit
      || !trivia.test(source.slice(objectEnd + 6, limit))) malformed();
    context.assign(PDFRef.of(entry.number, entry.generation), object);
    graph.push(object);
  }

  // Resolve all indirect references, even in unreachable objects, and retain
  // the existing static-content restriction without reparsing the document.
  while (graph.length) {
    const object = graph.pop();
    if (object instanceof PDFName && blockedNames.has(object.decodeText())) malformed();
    if (object instanceof PDFRef && !context.lookup(object)) malformed();
    if (object instanceof PDFArray) graph.push(...object.asArray());
    if (object instanceof PDFRawStream) {
      streams.push(object);
      graph.push(object.dict);
    }
    if (object instanceof PDFDict) {
      for (const [key, value] of object.entries()) graph.push(key, value);
    }
  }
  for (const stream of streams) {
    const length = context.lookup(stream.dict.get(name('Length')));
    if (!(length instanceof PDFNumber) || length.asNumber() !== stream.getContentsSize()) malformed();
  }
  const catalog = context.lookup(trailer.get(name('Root')));
  if (!(catalog instanceof PDFCatalog)) malformed();
  checkPageTree(context, catalog);
}
