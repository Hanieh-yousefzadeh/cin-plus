import { randomUUID } from 'node:crypto';
import type { Transaction } from '../user-auth/service.ts';
import { CatalogError } from './input.ts';
import { lockItem, lockSeason, missing, rejectDeleted } from './service.ts';

export interface CatalogMediaReadiness {
  // The media implementation must check and lock its readiness state in this transaction.
  hasHealthyHls(tx: Transaction, playableId: string): Promise<boolean>;
}

export type CatalogAction = 'publish' | 'unpublish' | 'delete' | 'restore';

async function requireHealthyHls(tx: Transaction, readiness: CatalogMediaReadiness | undefined, id: string) {
  let result: unknown;
  try {
    result = await readiness?.hasHealthyHls(tx, id);
  } catch {
    // A failed health check must also abort the publication transaction.
  }
  if (result !== true) throw new CatalogError(409, 'A healthy HLS output is required for publication.');
}

async function lockTarget(tx: Transaction, target: 'item' | 'season', id: string) {
  if (target === 'season') {
    const { season, series } = await lockSeason(tx, id);
    return { record: season, ancestors: [series], playable: false };
  }

  const playable = await tx.playableItem.findUnique({ where: { catalog_item_id: id }, select: { season_id: true } });
  const parent = playable?.season_id ? await lockSeason(tx, playable.season_id) : undefined;
  const record = await lockItem(tx, id);
  return { record, ancestors: parent ? [parent.series, parent.season] : [], playable: record.playable !== null };
}

export async function changeLifecycle(
  tx: Transaction, readiness: CatalogMediaReadiness | undefined, target: 'item' | 'season', id: string, action: CatalogAction,
) {
  const { record, ancestors, playable } = await lockTarget(tx, target, id);
  if (action === 'publish') {
    for (const parent of ancestors) rejectDeleted(parent);
    rejectDeleted(record);
    if (playable) await requireHealthyHls(tx, readiness, id);
  }
  const [{ now }] = await tx.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS now`;
  const data = action === 'publish' ? { published_at: record.published_at ?? now }
    : action === 'unpublish' ? { published_at: null }
    : action === 'delete' ? { deleted_at: record.deleted_at ?? now } : { deleted_at: null };

  if (target === 'item') {
    await tx.catalogItem.update({ where: { id }, data });
    if (playable && action === 'publish') {
      await tx.playableItem.update({ where: { catalog_item_id: id }, data: { republish_required: false } });
    }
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
