import { invalid } from '../catalog/input.ts';

export const aboutSlots = ['banner', 'introduction', 'features'] as const;
export type AboutSlot = typeof aboutSlots[number];
export const svgLimit = 3 * 1024 * 1024;

export function aboutSlot(value: unknown): AboutSlot {
  const match = aboutSlots.find(slot => slot === value);
  if (!match) invalid();
  return match;
}

// Allow the exported artwork format: shapes, local references and embedded raster images.
// Serve only as a sandboxed image. No scripts, external references, CSS or document types.
const attributes: Record<string, ReadonlySet<string>> = {
  svg: new Set(['width', 'height', 'viewBox', 'fill', 'xmlns', 'xmlns:xlink']),
  rect: new Set(['x', 'y', 'width', 'height', 'rx', 'ry', 'fill']),
  path: new Set(['d', 'fill']),
  defs: new Set(),
  pattern: new Set(['id', 'patternContentUnits', 'width', 'height']),
  use: new Set(['href', 'xlink:href', 'transform']),
  image: new Set(['id', 'width', 'height', 'preserveAspectRatio', 'href', 'xlink:href']),
};

function attributeAllowed(tag: string, key: string, value: string) {
  if (!attributes[tag].has(key) || /[<>&]/u.test(value)) return false;
  if (key === 'xmlns') return value === 'http://www.w3.org/2000/svg';
  if (key === 'xmlns:xlink') return value === 'http://www.w3.org/1999/xlink';
  if (key === 'href' || key === 'xlink:href') {
    return tag === 'use' ? /^#[a-zA-Z0-9_-]+$/u.test(value)
      : /^data:image\/(?:png|jpeg|webp);base64,[a-zA-Z0-9+/]+={0,2}$/u.test(value);
  }
  if (key === 'fill') return /^(?:none|#[a-fA-F0-9]{3,8}|url\(#[a-zA-Z0-9_-]+\))$/u.test(value);
  return /^[\w\s.,()+%-]+$/u.test(value);
}

export function validatedSvg(value: unknown): Uint8Array<ArrayBuffer> {
  if (!Buffer.isBuffer(value) || !value.length || value.length > svgLimit) invalid();
  let xml: string;
  try { xml = new TextDecoder('utf-8', { fatal: true }).decode(value); } catch { invalid(); }
  const tokens = xml.trim().match(/<[^<>]+>/gu);
  if (!tokens || tokens.length > 200 || tokens.join('') !== xml.replace(/>\s+</gu, '><').trim()) invalid();
  const stack: string[] = [];
  let root = false;
  for (const token of tokens) {
    const closing = /^<\/([a-z]+)>$/u.exec(token);
    if (closing) {
      if (stack.pop() !== closing[1]) invalid();
      continue;
    }
    const match = /^<([a-z]+)((?:\s+[a-zA-Z:]+="[^"<>&]*")*)\s*(\/?)>$/u.exec(token);
    if (!match) invalid();
    const [, tag, raw, selfClosed] = match;
    if (!Object.hasOwn(attributes, tag) || (!stack.length ? root || tag !== 'svg' : tag === 'svg')) invalid();
    const seen = new Set<string>();
    for (const [, key, content] of raw.matchAll(/([a-zA-Z:]+)="([^"]*)"/gu)) {
      if (seen.has(key) || !attributeAllowed(tag, key, content)) invalid();
      seen.add(key);
    }
    if (!stack.length) {
      if (selfClosed || !seen.has('xmlns') || !seen.has('viewBox')) invalid();
      root = true;
    }
    if (!selfClosed) stack.push(tag);
  }
  if (!root || stack.length) invalid();
  return Uint8Array.from(value);
}
