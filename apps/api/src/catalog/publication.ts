import { randomUUID } from 'node:crypto';
import { comingSoonLimit, homepageLimit } from '../homepage/service.ts';
import type { Transaction } from '../user-auth/service.ts';
import { collectionItemLimit } from './collections.ts';
import { CatalogError, fields, invalid, uuid } from './input.ts';
import { comingSoonPurpose, lockItem, lockSeason, missing, publicationUpdate, rejectDeleted } from './service.ts';

export function publicationInput(body: unknown) {
  const input = fields(body, ['mode', 'collectionId', 'episodeIds']);
  const rawIds = input.episodeIds === undefined ? [] : input.episodeIds;
  if (!Array.isArray(rawIds) || rawIds.length > 100) invalid();
  const episodeIds = [...new Set(rawIds.map(uuid))].sort();
  if (episodeIds.length !== rawIds.length) invalid();
  if (input.mode === 'collection') return { mode: input.mode, collectionId: uuid(input.collectionId), episodeIds } as const;
  if ('collectionId' in input || (input.mode !== 'publish' && input.mode !== 'coming-soon')) invalid();
  return { mode: input.mode, episodeIds } as const;
}

async function submittedEpisode(tx: Transaction, seriesId: string, episodeId: string) {
  const playable = await tx.playableItem.findFirst({ where: {
    catalog_item_id: episodeId, kind: 'episode', season: { series_id: seriesId },
    uploads: { some: { status: 'completed', edition_kind: { in: ['persian_dubbed', 'original_fa_burned'] },
      source: { isNot: null } } },
  } });
  if (!playable?.season_id) throw new CatalogError(409, 'Series episode has no completed video upload.');
  const { season } = await lockSeason(tx, playable.season_id);
  const episode = await lockItem(tx, episodeId);
  rejectDeleted(season);
  rejectDeleted(episode);
  if (!season.urls.length || !episode.urls.length) throw new CatalogError(409, 'Content needs a current catalog URL.');
  return { episode, season };
}

function requireDraft(item: { published_at: Date | null; is_coming_soon: boolean }) {
  if (item.published_at || item.is_coming_soon) {
    throw new CatalogError(409, 'Content has already been submitted.');
  }
}

export async function submitPublication(tx: Transaction, id: string, input: ReturnType<typeof publicationInput>) {
  // Serialize with collection edits, which take the collection row lock before editing its membership.
  if (input.mode === 'collection') {
    const [collection] = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "Collection"
      WHERE id = ${input.collectionId}::uuid AND deleted_at IS NULL
        AND published_at IS NOT NULL AND homepage_banner_visible = true
      FOR UPDATE
    `;
    if (!collection) throw new CatalogError(409, 'Collection is unavailable for publication.');
  }

  const item = await lockItem(tx, id);
  const { kind } = item;
  if (kind !== 'movie' && kind !== 'series') missing();
  rejectDeleted(item);
  if (!item.urls.length) throw new CatalogError(409, 'Content needs a current catalog URL.');

  const upcoming = input.mode === 'coming-soon';
  if (input.episodeIds.length && kind !== 'series') invalid();
  const children: Awaited<ReturnType<typeof submittedEpisode>>[] = [];
  for (const episodeId of input.episodeIds) children.push(await submittedEpisode(tx, id, episodeId));
  const childStatusMatches = children.every(({ season, episode }) => upcoming
    ? !season.published_at && !episode.published_at : !!season.published_at && !!episode.published_at);
  if (upcoming && !childStatusMatches) throw new CatalogError(409, 'Coming Soon requires unpublished episodes.');
  if (input.mode === 'collection') {
    const collection_id = input.collectionId;
    const entries = await tx.collectionItem.findMany({ where: { collection_id },
      select: { catalog_item_id: true, position: true }, orderBy: { position: 'desc' } });
    const present = entries.some(entry => entry.catalog_item_id === id);
    if (present && item.published_at && !item.is_coming_soon && childStatusMatches) return;
    requireDraft(item);
    if (!present) {
      if (entries.length >= collectionItemLimit) throw new CatalogError(409, 'Collection capacity reached.');
      await tx.collectionItem.create({ data: {
        collection_id, catalog_item_id: id, catalog_kind: kind, position: (entries[0]?.position ?? -1) + 1,
      } });
      await tx.collection.update({ where: { id: collection_id }, data: { revision: { increment: 1 } } });
    }
  } else {
    const purpose = upcoming ? comingSoonPurpose : kind === 'movie' ? 'recent-movies' : 'recent-series';
    const statusMatches = upcoming ? item.is_coming_soon && !item.published_at : !!item.published_at && !item.is_coming_soon;
    const section = await tx.homepageSection.findUnique({
      where: { purpose }, select: { id: true, items: { select: { catalog_item_id: true, display_order: true },
        orderBy: { display_order: 'desc' } } },
    });
    const present = section?.items.some(entry => entry.catalog_item_id === id);
    if (present && statusMatches && childStatusMatches) return;
    requireDraft(item);
    if (!item.original_release_date) throw new CatalogError(400, 'Homepage publication requires an original release date.');
    if (!present) {
      if ((section?.items.length ?? 0) >= (upcoming ? comingSoonLimit : homepageLimit)) {
        throw new CatalogError(409, 'Homepage section capacity reached.');
      }
      const destination = section ?? await tx.homepageSection.create({ data: {
        id: randomUUID(), purpose, display_order: 0,
        title: upcoming ? '' : kind === 'movie' ? 'فیلم‌های به‌روز شده' : 'سریال‌های به‌روز شده',
      } });
      await tx.homepageSectionItem.create({ data: {
        section_id: destination.id, catalog_item_id: id, display_order: (section?.items[0]?.display_order ?? -1) + 1,
      } });
    }
  }
  const data = await publicationUpdate(tx, upcoming ? 'coming_soon' : 'published');
  if (children.length && !upcoming) {
    await tx.season.updateMany({ where: { id: { in: children.map(child => child.season.id) }, published_at: null },
      data: { published_at: data.published_at } });
    await tx.catalogItem.updateMany({ where: { id: { in: input.episodeIds }, published_at: null }, data });
  }
  await tx.catalogItem.update({ where: { id }, data });
}
