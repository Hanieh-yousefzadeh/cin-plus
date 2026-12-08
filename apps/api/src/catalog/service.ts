import { randomUUID } from 'node:crypto';
import type { AdminSession } from '../admin-auth/service.js';
import type { Database, Transaction } from '../user-auth/service.js';
import { access, CatalogError, type draft } from './input.js';

export async function requireActiveAdminSession(tx: Transaction, session: AdminSession) {
  const [active] = await tx.$queryRaw<{ id: string }[]>`
    WITH locked_session AS MATERIALIZED (
      SELECT id, expires_at FROM "AuthSession"
      WHERE id = ${session.id}::uuid AND admin_id = ${session.admin_id}::uuid
        AND domain = 'admin' AND user_id IS NULL AND revoked_at IS NULL FOR SHARE
    )
    SELECT id FROM locked_session WHERE expires_at > clock_timestamp()
  `;
  if (!active) throw new CatalogError(401, 'Authentication failed.');
}

export function catalogWrite<T>(db: Database, session: AdminSession, write: (tx: Transaction) => Promise<T>, timeout?: number) {
  return db.$transaction(async tx => {
    await requireActiveAdminSession(tx, session);
    return write(tx);
  }, { isolationLevel: 'ReadCommitted', timeout });
}

export async function createItem(
  tx: Transaction, kind: 'movie' | 'series' | 'episode', input: ReturnType<typeof draft>, seasonId?: string,
) {
  const id = randomUUID();
  const item = await tx.catalogItem.create({ data: { id, kind, ...input.data } });
  const playable = kind === 'series' ? null : await tx.playableItem.create({ data: {
    catalog_item_id: id, kind, access_level: access(input.access), season_id: seasonId, episode_number: input.episodeNumber,
  } });
  if (kind === 'series') await tx.seriesDetail.create({ data: { catalog_item_id: id, kind } });
  const url = await tx.urlRecord.create({ data: {
    id: randomUUID(), catalog_item_id: id, scope_key: seasonId ? `season:${seasonId}` : kind,
    slug_key: input.slug, is_current: true,
  } });
  return { ...item, playable, urls: [url] };
}

export function missing(): never {
  throw new CatalogError(404, 'Catalog record not found.');
}

export async function lockItem(tx: Transaction, id: string) {
  const [row] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "CatalogItem" WHERE id = ${id}::uuid FOR UPDATE`;
  if (!row) missing();
  return tx.catalogItem.findUniqueOrThrow({ where: { id }, include: { playable: true, urls: { where: { is_current: true } } } });
}

export async function lockSeason(tx: Transaction, id: string) {
  const owner = await tx.season.findUnique({ where: { id }, select: { series_id: true } });
  if (!owner) missing();
  const series = await lockItem(tx, owner.series_id);
  const [row] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Season" WHERE id = ${id}::uuid FOR UPDATE`;
  if (!row) missing();
  const season = await tx.season.findUniqueOrThrow({ where: { id }, include: { urls: { where: { is_current: true } } } });
  return { season, series };
}

export function rejectDeleted(value: { deleted_at: Date | null }) {
  if (value.deleted_at) throw new CatalogError(409, 'Catalog record is deleted.');
}
