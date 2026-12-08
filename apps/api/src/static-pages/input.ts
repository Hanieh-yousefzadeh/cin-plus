import { domainToASCII } from 'node:url';
import { fields, invalid, text } from '../catalog/input.js';
import { missing } from '../catalog/service.js';

export type PageKey = 'about' | 'contact';
export const pageBodyLimit = 20_000;
export const socialLinkLimit = 20;

export function pageKey(value: unknown): PageKey {
  if (value !== 'about' && value !== 'contact') missing();
  return value;
}

function plainText(value: unknown, max: number) {
  if (typeof value !== 'string' || !value.isWellFormed() || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(value)) invalid();
  const normalized = value.trim().normalize('NFC').replace(/\r\n?/g, '\n');
  if (normalized.length > max) invalid();
  return normalized;
}

function optionalText(value: unknown, max: number) {
  if (value === undefined || value === null) return value;
  return plainText(value, max) || null;
}

function publicPhone(value: unknown) {
  const phone = optionalText(value, 64);
  if (phone && (!/^\+?[\p{Nd} ().-]+$/u.test(phone) || !/\p{Nd}/u.test(phone))) invalid();
  return phone;
}

const mailAtom = /^[\p{L}\p{M}\p{N}!#$%&'*+\-/=?^_\x60{|}~]+$/u;
const domainLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

function publicEmail(value: unknown) {
  const email = optionalText(value, 254);
  if (!email) return email;

  const [local, domain, extra] = email.split('@');
  if (!domain || extra !== undefined || !/^[\p{L}\p{M}\p{N}.-]+$/u.test(domain) ||
      !local.split('.').every(part => mailAtom.test(part)) || Buffer.byteLength(local) > 64) invalid();
  const labels = domainToASCII(domain).split('.');
  if (labels.length < 2 || !labels.every(label => domainLabel.test(label))) invalid();
  return email;
}

function socialUrl(value: unknown) {
  const input = text(value, 2048);
  if (!/^https?:\/\/[^/\s\\]/i.test(input) || /[\s\\]/u.test(input)) invalid();
  const url = URL.parse(input);
  if (!url || !['https:', 'http:'].includes(url.protocol) || !url.hostname ||
      url.username || url.password || url.href.length > 2048) invalid();
  return url.href;
}

function socialLinks(value: unknown) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > socialLinkLimit) invalid();
  return value.map(link => {
    const { label, url } = fields(link, ['label', 'url']);
    return { label: text(label, 100), url: socialUrl(url) };
  });
}

export function pageChanges(key: PageKey, value: unknown) {
  const input = fields(value, key === 'about' ? ['body'] : ['body', 'phone', 'email', 'address', 'socialLinks']);
  if (!Object.keys(input).length) invalid();
  return {
    body: input.body === undefined ? undefined : plainText(input.body, pageBodyLimit),
    phone: publicPhone(input.phone),
    email: publicEmail(input.email),
    address: optionalText(input.address, 1000),
    links: socialLinks(input.socialLinks),
  };
}
