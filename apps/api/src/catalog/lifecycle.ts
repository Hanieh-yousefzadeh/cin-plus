import { randomUUID } from 'node:crypto';
import type { Transaction } from '../user-auth/service.ts';
import { CatalogError } from './input.ts';
import { lockItem, lockSeason, missing, rejectDeleted, removeComingSoonSelection } from './service.ts';

export type CatalogAction = 'publish' | 'unpublish' | 'delete' | 'restore';

async function lockTarget(tx: Transaction, target: 'item' | 'season', id: string) {
  if (target === 'season') {
    const { season, series } = await lockSeason(tx, id);
    return { record: season, ancestors: [series] };
  }

  const playable = await tx.playableItem.findUnique({ where: { catalog_item_id: id }, select: { season_id: true } });
  const parent = playable?.season_id ? await lockSeason(tx, playable.season_id) : undefined;
  const record = await lockItem(tx, id);
  return { record, ancestors: parent ? [parent.series, parent.season] : [] };
}

export async function changeLifecycle(
  tx: Transaction, target: 'item' | 'season', id: string, action: CatalogAction,
) {
  const { record, ancestors } = await lockTarget(tx, target, id);
  if (action === 'publish') {
    for (const parent of ancestors) rejectDeleted(parent);
    rejectDeleted(record);
  }
  const [{ now }] = await tx.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS now`;
  const data = action === 'publish' ? { published_at: record.published_at ?? now }
    : action === 'unpublish' ? { published_at: null }
    : action === 'delete' ? { deleted_at: record.deleted_at ?? now } : { deleted_at: null };

  if (target === 'item') {
    if (action !== 'restore' && 'is_coming_soon' in record && record.is_coming_soon) await removeComingSoonSelection(tx, id);
    const clearUpcoming = action === 'publish' || action === 'unpublish' || action === 'delete';
    await tx.catalogItem.update({ where: { id }, data: { ...data, ...(clearUpcoming && { is_coming_soon: false }) } });
  } else await tx.season.update({ where: { id }, data });
}

export async function replaceSlug(tx: Transaction, target: 'item' | 'season', id: string, slugKey: string) {
  const { record, ancestors } = await lockTarget(tx, target, id);
  for (const parent of ancestors) rejectDeleted(parent);
  rejectDeleted(record);
  const [current] = record.urls;
  if (!current) missing();
  if (current.slug_key === slugKey) return;
  const existing = await tx.urlRecord.findUnique({ where: { scope_key_slug_key: { scope_key: current.scope_key, slug_key: slugKey } } });
  if (existing && (existing.catalog_item_id !== current.catalog_item_id || existing.season_id !== current.season_id)) {
    throw new CatalogError(409, 'Catalog URL conflicts with an existing path.');
  }
  await tx.urlRecord.update({ where: { id: current.id }, data: { is_current: false } });
  if (existing) await tx.urlRecord.update({ where: { id: existing.id }, data: { is_current: true } });
  else await tx.urlRecord.create({ data: {
    id: randomUUID(), catalog_item_id: current.catalog_item_id, season_id: current.season_id,
    scope_key: current.scope_key, slug_key: slugKey, is_current: true,
  } });
}
