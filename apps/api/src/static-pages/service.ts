import { randomUUID } from 'node:crypto';
import type { Transaction } from '../user-auth/service.ts';
import type { AboutSlot } from './about-assets.ts';
import { type PageKey, type pageChanges, socialLinkLimit } from './input.ts';

export const contactSlots = ['banner', 'mascot'] as const;

export async function readPage(tx: Transaction, key: PageKey, { includeLastEditedAt = false } = {}) {
  if (key === 'about') {
    const page = await tx.staticPage.findUnique({ where: { page_key: key },
      select: { body: true, updated_at: includeLastEditedAt, about_content: true,
        about_assets: { select: { slot: true }, orderBy: { slot: 'asc' } } } });
    return { key, body: page?.body ?? '',
      ...(page?.about_content && { content: page.about_content }),
      ...(page?.about_assets.length && { assets: page.about_assets.map(asset => asset.slot) }),
      ...(includeLastEditedAt && { lastEditedAt: page?.updated_at?.toISOString() ?? null }),
    };
  }
  const page = await tx.staticPage.findUnique({
    where: { page_key: key },
    select: { body: true, updated_at: includeLastEditedAt, contact_assets: { select: { slot: true }, orderBy: { slot: 'asc' } },
      contact: { select: { phone: true, email: true, address: true, links: {
      orderBy: { display_order: 'asc' }, take: socialLinkLimit, select: { label: true, url: true },
    } } } },
  });
  const body = page?.body ?? '';
  const contact = page?.contact;
  return {
    key, body, phone: contact?.phone ?? null, email: contact?.email ?? null,
    address: contact?.address ?? null, socialLinks: contact?.links ?? [],
    ...(includeLastEditedAt && { lastEditedAt: page?.updated_at?.toISOString() ?? null }),
    ...(page?.contact_assets.length && { assets: page.contact_assets.map(asset => asset.slot) }),
  };
}

export async function updatePage(tx: Transaction, key: PageKey, { body, content, phone, email, address, links }: ReturnType<typeof pageChanges>) {
  // The upsert locks the page, even for contact-only changes; concurrent PATCH requests preserve omitted fields.
  const page = await tx.staticPage.upsert({
    where: { page_key: key }, create: { id: randomUUID(), page_key: key, body: body ?? '', about_content: content },
    update: { body, about_content: content, updated_at: new Date() }, select: { id: true },
  });
  if (key === 'about' || [phone, email, address, links].every(value => value === undefined)) return;
  const details = { phone, email, address };
  await tx.publicContactSettings.upsert({
    where: { page_id: page.id }, create: { page_id: page.id, ...details }, update: details,
  });
  if (links !== undefined) {
    await tx.publicSocialLink.deleteMany({ where: { contact_settings_id: page.id } });
    await tx.publicSocialLink.createMany({ data: links.map((link, display_order) => ({
      id: randomUUID(), contact_settings_id: page.id, display_order, ...link,
    })) });
  }
}
