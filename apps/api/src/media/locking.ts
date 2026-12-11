import type { Transaction } from '../user-auth/service.ts';
import { lockItem, lockSeason, missing, rejectDeleted } from '../catalog/service.ts';

export async function lockPlayable(tx: Transaction, id: string, allowDeleted = false) {
  const playable = await tx.playableItem.findUnique({ where: { catalog_item_id: id } });
  if (!playable) missing();
  const parent = playable.season_id ? await lockSeason(tx, playable.season_id) : undefined;
  const item = await lockItem(tx, id);
  if (!allowDeleted) {
    if (parent) { rejectDeleted(parent.series); rejectDeleted(parent.season); }
    rejectDeleted(item);
  }
  return item;
}

export async function lockQueue(tx: Transaction) {
  await tx.$queryRaw`SELECT 1 AS locked FROM (SELECT pg_advisory_xact_lock(62717001::bigint)) AS media_queue`;
}
