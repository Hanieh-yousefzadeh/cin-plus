import { publicVisible } from '../catalog/discovery.ts';
import { CatalogError } from '../catalog/input.ts';
import { lockItem, missing } from '../catalog/service.ts';
import type { Database, Transaction, UserSession } from '../user-auth/service.ts';
import type { favoritePage } from './input.ts';
import type { ContentReaction } from '../generated/prisma/enums.ts';

export const visibleWork = { AND: [publicVisible, { kind: { in: ['movie', 'series'] } }] };

const itemSummary = { id: true, kind: true, title: true } as const;

export function asUser<T>(db: Database, session: UserSession, operation: (tx: Transaction, account: string) => Promise<T>,
  isolationLevel: 'ReadCommitted' | 'RepeatableRead' = 'ReadCommitted') {
  return db.$transaction(async tx => {
    // Match the account-then-session lock order used by the private profile.
    const [owner] = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "UserAccount" WHERE id = ${session.user_id}::uuid AND status = 'active'
        AND blocked_at IS NULL AND deleted_at IS NULL FOR SHARE
    `;
    if (!owner) throw new CatalogError(401, 'Authentication failed.');
    const [active] = await tx.$queryRaw<{ id: string }[]>`
      WITH locked_session AS MATERIALIZED (
        SELECT id, expires_at FROM "AuthSession" WHERE id = ${session.id}::uuid AND user_id = ${owner.id}::uuid
          AND domain = 'user' AND admin_id IS NULL AND revoked_at IS NULL FOR SHARE
      )
      SELECT id FROM locked_session WHERE expires_at > clock_timestamp()
    `;
    if (!active) throw new CatalogError(401, 'Authentication failed.');
    return operation(tx, owner.id);
  }, { isolationLevel });
}

export async function lockInteractionTarget(tx: Transaction, id: string) {
  await lockItem(tx, id);
  const work = await tx.catalogItem.findFirst({ where: { id, ...visibleWork }, select: { kind: true } });
  if (!work) missing();
  return work.kind;
}

export async function changeReaction(tx: Transaction, account: string, item: string, reaction: 'favorite' | ContentReaction, add: boolean) {
  const catalog_kind = await lockInteractionTarget(tx, item);
  const key = { account_id: account, catalog_item_id: item };
  if (reaction === 'favorite') {
    if (add) await tx.favorite.createMany({ data: { ...key, catalog_kind }, skipDuplicates: true });
    else await tx.favorite.deleteMany({ where: key });
  } else if (add) {
    await tx.$executeRaw`
      INSERT INTO "ContentLike" (account_id, catalog_item_id, catalog_kind, reaction)
      VALUES (${account}::uuid, ${item}::uuid, ${catalog_kind}, ${reaction}::"ContentReaction")
      ON CONFLICT (account_id, catalog_item_id)
      DO UPDATE SET reaction = EXCLUDED.reaction
      WHERE "ContentLike".reaction IS DISTINCT FROM EXCLUDED.reaction
    `;
  } else {
    await tx.contentLike.deleteMany({ where: { ...key, reaction } });
  }
}

export async function listFavorites(tx: Transaction, account: string, { after, limit }: ReturnType<typeof favoritePage>) {
  const rows = await tx.favorite.findMany({
    where: { account_id: account, catalog_item_id: after ? { gt: after } : undefined, item: visibleWork },
    orderBy: { catalog_item_id: 'asc' },
    take: limit + 1,
    select: { item: { select: itemSummary }, created_at: true },
  });
  const items = rows.slice(0, limit).map(row => ({ ...row.item, createdAt: row.created_at }));
  return { items, nextCursor: rows.length > limit ? items.at(-1)!.id : null };
}

export async function setRating(tx: Transaction, account: string, item: string, score: number) {
  const kind = await lockInteractionTarget(tx, item);
  await tx.$executeRaw`
    INSERT INTO "Rating" (account_id, catalog_item_id, catalog_kind, score)
    VALUES (${account}::uuid, ${item}::uuid, ${kind}, ${score}::integer)
    ON CONFLICT (account_id, catalog_item_id)
    DO UPDATE SET score = EXCLUDED.score, updated_at = clock_timestamp()
    WHERE "Rating".score IS DISTINCT FROM EXCLUDED.score
  `;
}

async function readReactionCounts(tx: Transaction, id: string) {
  const item = await tx.catalogItem.findFirst({ where: { id, ...visibleWork }, select: { id: true } });
  if (!item) missing();
  const counts = await tx.contentLike.groupBy({
    by: ['reaction'], where: { catalog_item_id: id }, _count: { _all: true },
  });
  return {
    contentLikeCount: counts.find(row => row.reaction === 'like')?._count._all ?? 0,
    contentDislikeCount: counts.find(row => row.reaction === 'dislike')?._count._all ?? 0,
  };
}

export async function readViewerInteractions(tx: Transaction, account: string, id: string) {
  const counts = await readReactionCounts(tx, id);
  const viewer = await tx.contentLike.findUnique({
    where: { account_id_catalog_item_id: { account_id: account, catalog_item_id: id } },
    select: { reaction: true },
  });
  return { ...counts, viewerReaction: viewer?.reaction ?? null };
}

export function readInteractions(db: Database, id: string) {
  return db.$transaction(async tx => {
    const counts = await readReactionCounts(tx, id);
    const rating = await tx.rating.aggregate({
      where: { catalog_item_id: id }, _avg: { score: true }, _count: { score: true },
    });
    return { ...counts, ratingAverage: rating._avg.score, ratingCount: rating._count.score };
  }, { isolationLevel: 'RepeatableRead' });
}
