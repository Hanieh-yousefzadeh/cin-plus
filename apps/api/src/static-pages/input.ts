import { domainToASCII } from 'node:url';
import { fields, invalid, text } from '../catalog/input.ts';
import { missing } from '../catalog/service.ts';

import { aboutSlot, type AboutSlot } from './about-assets.ts';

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

function aboutContent(value: unknown) {
  const input = fields(value, ['order', 'introduction', 'features']);
  if (!Array.isArray(input.order) || input.order.length !== 3) invalid();
  const order: AboutSlot[] = input.order.map(aboutSlot);
  if (new Set(order).size !== 3) invalid();
  const introduction = fields(input.introduction, ['heading', 'body']);
  const features = fields(input.features, ['heading', 'items']);
  if (!Array.isArray(features.items) || features.items.length > 3) invalid();
  const items = features.items.map(value => {
    const { icon, title, description } = fields(value, ['icon', 'title', 'description']);
    if (icon !== 'devices' && icon !== 'speed' && icon !== 'quality') invalid();
    return { icon, title: plainText(title, 120), description: plainText(description, 240) };
  });
  if (new Set(items.map(item => item.icon)).size !== items.length) invalid();
  return { order, introduction: { heading: plainText(introduction.heading, 120), body: plainText(introduction.body, pageBodyLimit) },
    features: { heading: plainText(features.heading, 120), items } };
}

export function pageChanges(key: PageKey, value: unknown) {
  const input = fields(value, key === 'about' ? ['body', 'content'] : ['body', 'phone', 'email', 'address', 'socialLinks']);
  if (!Object.keys(input).length) invalid();
  return {
    content: input.content === undefined ? undefined : aboutContent(input.content),
    body: input.body === undefined ? undefined : plainText(input.body, pageBodyLimit),
    phone: publicPhone(input.phone),
    email: publicEmail(input.email),
    address: optionalText(input.address, 1000),
    links: socialLinks(input.socialLinks),
  };
}
