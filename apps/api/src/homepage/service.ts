import { randomUUID } from 'node:crypto';
import { comingSoonCards, homepageCatalogCards, personResult, recentlyReleasedItems } from '../catalog/discovery.ts';
import { CatalogError, invalid, text } from '../catalog/input.ts';
import { comingSoonPurpose, lockItem, missing } from '../catalog/service.ts';
import type { Transaction } from '../user-auth/service.ts';

export const homepageLimit = 24;
export const comingSoonLimit = 3;
const recommendationPurpose = 'recommendations';
const recentShelfPurposes = { movie: 'recent-movies', series: 'recent-series' } as const;
const editableSections = { OR: [{ purpose: null }, { purpose: { in: Object.values(recentShelfPurposes) } }] };
const position = { display_order: 'asc' } as const;
const isMovieOrSeries = (kind: string | undefined): kind is 'movie' | 'series' => kind === 'movie' || kind === 'series';

async function configuration(tx: Transaction, admin = false) {
  const slider = await tx.homepageSliderItem.findMany({ orderBy: position, take: homepageLimit });
  const sections = await tx.homepageSection.findMany({
    where: admin ? editableSections : { purpose: null }, orderBy: [position, { id: 'asc' }], take: homepageLimit,
    include: { items: { orderBy: position, take: homepageLimit } },
  });
  const recommendations = await tx.homepageSection.findUnique({
    where: { purpose: recommendationPurpose }, include: { items: { orderBy: position, take: homepageLimit } },
  });
  const upcoming = await tx.homepageSection.findUnique({
    where: { purpose: comingSoonPurpose }, include: { items: { orderBy: position, take: comingSoonLimit } },
  });
  const stars = await tx.homepageStarSelection.findMany({ orderBy: position, take: homepageLimit, include: { person: true } });
  return {
    slider: slider.map(row => row.catalog_item_id),
    sections: sections.map(row => ({ id: row.id, title: row.title, itemIds: row.items.map(item => item.catalog_item_id) })),
    recommendations: recommendations?.items.map(item => item.catalog_item_id) ?? [],
    comingSoon: upcoming?.items.map(item => item.catalog_item_id) ?? [],
    stars: stars.map(row => row.person),
  };
}

export async function adminHomepage(tx: Transaction) {
  const config = await configuration(tx, true);
  return { ...config, stars: config.stars.map(person => person.id) };
}

export async function publicRecentShelf(tx: Transaction, kind: keyof typeof recentShelfPurposes) {
  const shelf = await tx.homepageSection.findUnique({
    where: { purpose: recentShelfPurposes[kind] },
    select: { title: true, items: { orderBy: position, take: homepageLimit, select: { catalog_item_id: true } } },
  });
  if (!shelf) return [];
  const items = await recentlyReleasedItems(tx, shelf.items.map(item => item.catalog_item_id), kind);
  return items.map(item => ({ ...item, shelfTitle: shelf.title }));
}

export async function publicHomepage(tx: Transaction) {
  const config = await configuration(tx);
  const selected = new Set([...config.slider, ...config.recommendations, ...config.sections.flatMap(row => row.itemIds)]);
  const eligible = new Map((await homepageCatalogCards(tx, [...selected], config.recommendations))
    .map(item => [item.card.id, item]));
  const cards = (ids: string[]) => ids.flatMap(id => {
    const item = eligible.get(id);
    return item ? [item] : [];
  });
  return {
    slider: cards(config.slider).map(({ card }) => card),
    sections: config.sections.map(({ id, title, itemIds }) => ({ id, title, items: cards(itemIds).map(({ card }) => card) })),
    stars: config.stars.map(person => ({ ...personResult(person), homepageDisplayName: person.homepage_display_name })),
    recommendations: cards(config.recommendations)
      .filter(({ card }) => isMovieOrSeries(card.kind))
      .map(({ card, genres }) => ({ ...card, genres })),
    comingSoon: await comingSoonCards(tx, config.comingSoon),
  };
}

async function choices(tx: Transaction, ids: string[]) {
  const rows = await tx.catalogItem.findMany({
    where: { id: { in: ids }, deleted_at: null }, select: { id: true, kind: true },
  });
  if (rows.length !== ids.length) invalid();
  return new Map(rows.map(row => [row.id, row.kind]));
}

export async function replaceSlider(tx: Transaction, ids: string[]) {
  const kinds = await choices(tx, ids);
  const rows = ids.map((id, display_order) => {
    const kind = kinds.get(id);
    if (!isMovieOrSeries(kind)) invalid();
    return { id: randomUUID(), catalog_item_id: id, catalog_kind: kind, display_order };
  });
  await tx.homepageSliderItem.deleteMany();
  await tx.homepageSliderItem.createMany({ data: rows });
}

export async function replaceStars(tx: Transaction, ids: string[]) {
  if (await tx.person.count({ where: { id: { in: ids } } }) !== ids.length) invalid();
  await tx.homepageStarSelection.deleteMany();
  await tx.homepageStarSelection.createMany({ data: ids.map((person_id, display_order) => ({ person_id, display_order })) });
}

export async function createSection(tx: Transaction, title: unknown) {
  const normalized = text(title, 120);
  const size = await tx.homepageSection.count({ where: editableSections });
  if (size >= homepageLimit) throw new CatalogError(409, 'Homepage section capacity reached.');
  const section = await tx.homepageSection.create({
    data: { id: randomUUID(), title: normalized, display_order: size },
  });
  return { id: section.id, title: section.title, itemIds: [] };
}

export async function orderSections(tx: Transaction, ids: string[]) {
  const rows = await tx.homepageSection.findMany({ where: editableSections, select: { id: true } });
  const existing = new Set(rows.map(row => row.id));
  if (ids.length !== existing.size || ids.some(id => !existing.has(id))) invalid();
  for (const [display_order, id] of ids.entries()) {
    await tx.homepageSection.update({ where: { id }, data: { display_order } });
  }
}

async function replaceItems(tx: Transaction, section_id: string, ids: string[]) {
  await tx.homepageSectionItem.deleteMany({ where: { section_id } });
  await tx.homepageSectionItem.createMany({
    data: ids.map((catalog_item_id, display_order) => ({ section_id, catalog_item_id, display_order })),
  });
}

export async function replaceSectionItems(tx: Transaction, id: string, ids: string[]) {
  if (!await tx.homepageSection.findFirst({ where: { id, ...editableSections }, select: { id: true } })) missing();
  await choices(tx, ids);
  await replaceItems(tx, id, ids);
}

export async function replaceRecommendations(tx: Transaction, ids: string[]) {
  const kinds = await choices(tx, ids);
  if (ids.some(id => !isMovieOrSeries(kinds.get(id)))) invalid();
  const section = await tx.homepageSection.upsert({
    where: { purpose: recommendationPurpose }, update: {},
    create: { id: randomUUID(), purpose: recommendationPurpose, title: '', display_order: 0 },
  });
  await replaceItems(tx, section.id, ids);
}

export async function replaceComingSoon(tx: Transaction, ids: string[]) {
  if (ids.length > comingSoonLimit || new Set(ids).size !== ids.length) invalid();
  // Hold item locks through the replacement so status changes cannot race eligibility checks.
  for (const id of [...ids].sort()) {
    const item = await lockItem(tx, id);
    if (!isMovieOrSeries(item.kind) || !item.is_coming_soon || item.published_at || item.deleted_at
      || !item.original_release_date) {
      throw new CatalogError(400, 'Coming Soon items must be upcoming movies or series with a release date.');
    }
  }
  const section = await tx.homepageSection.upsert({
    where: { purpose: comingSoonPurpose }, update: {},
    create: { id: randomUUID(), purpose: comingSoonPurpose, title: '', display_order: 0 },
  });
  await replaceItems(tx, section.id, ids);
}
