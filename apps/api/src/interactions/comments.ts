import { randomUUID } from 'node:crypto';
import { CatalogError } from '../catalog/input.ts';
import { missing } from '../catalog/service.ts';
import type { Database, Transaction } from '../user-auth/service.ts';
import { commentPageSize, type adminCommentPage, type commentCursor, type commentInput, type moderationDecision } from './comment-input.ts';
import { lockInteractionTarget, visibleWork } from './service.ts';

const approved = { moderation_status: 'approved', deleted_at: null } as const;
const publicFields = { id: true, body: true, created_at: true } as const;
const visibleComment = { ...approved, OR: [{ parent_id: null }, { parent: { ...approved, parent_id: null } }] };
const publicCounts = { _count: { select: { likes: { where: { removed_at: null } } } } } as const;

function commentWithLikes<T extends { _count: { likes: number } }>({ _count, ...comment }: T) {
  return { ...comment, commentLikeCount: _count.likes };
}
const newest = [{ created_at: 'desc' }, { id: 'desc' }] as const;
const oldest = [{ created_at: 'asc' }, { id: 'asc' }] as const;

function before(cursor: ReturnType<typeof commentCursor>) {
  return cursor ? { OR: [
    { created_at: { lt: cursor.created_at } },
    { created_at: cursor.created_at, id: { lt: cursor.id } },
  ] } : {};
}

function resultPage<T extends { id: string; created_at: Date }>(rows: T[]) {
  const items = rows.slice(0, commentPageSize);
  const last = items.at(-1);
  return { items, nextCursor: last && rows.length > commentPageSize ? last.created_at.toISOString() + '~' + last.id : null };
}

export async function createComment(tx: Transaction, account: string, item: string, input: ReturnType<typeof commentInput>) {
  const kind = await lockInteractionTarget(tx, item);
  if (input.parentId) {
    const parent = await tx.comment.findFirst({
      where: { id: input.parentId, catalog_item_id: item, parent_id: null, ...approved }, select: { id: true },
    });
    if (!parent) missing();
  }
  return tx.comment.create({ data: {
    id: randomUUID(), account_id: account, catalog_item_id: item, catalog_kind: kind,
    parent_id: input.parentId, body: input.body,
  }, select: { id: true, moderation_status: true } });
}

export async function deleteOwnComment(tx: Transaction, account: string, item: string, comment: string) {
  await lockInteractionTarget(tx, item);
  const owned = await tx.comment.findFirst({
    where: { id: comment, account_id: account, catalog_item_id: item }, select: { deleted_at: true },
  });
  if (!owned) missing();
  if (!owned.deleted_at) await tx.comment.update({ where: { id: comment }, data: { deleted_at: new Date() } });
}

export function listPublicComments(db: Database, item: string, cursor: ReturnType<typeof commentCursor>) {
  return db.$transaction(async tx => {
    if (!await tx.catalogItem.findFirst({ where: { id: item, ...visibleWork }, select: { id: true } })) missing();
    const visible = { catalog_item_id: item, ...approved };
    const roots = await tx.comment.findMany({
      where: { ...visible, parent_id: null, ...before(cursor) },
      orderBy: [...newest], take: commentPageSize + 1,
      select: { ...publicFields, ...publicCounts, replies: { where: approved, orderBy: [...oldest], select: { ...publicFields, ...publicCounts } } },
    });
    const commentCount = await tx.comment.count({
      where: { catalog_item_id: item, ...visibleComment },
    });
    const { items, nextCursor } = resultPage(roots);
    return { items: items.map(({ replies, ...root }) => ({ ...commentWithLikes(root), replies: replies.map(commentWithLikes) })),
      nextCursor, commentCount };
  }, { isolationLevel: 'RepeatableRead' });
}

export async function listAdminComments(db: Database, { page, from, to, kind, status, cursor }: ReturnType<typeof adminCommentPage>) {
  if (page !== undefined) return db.$transaction(async tx => {
    const where = {
      created_at: { gte: from, lt: to },
      catalog_kind: kind,
      moderation_status: status,
      ...(status === undefined ? {} : { deleted_at: null }),
    };
    const total = await tx.comment.count({ where });
    const pageCount = Math.ceil(total / commentPageSize);
    const current = Math.min(page, Math.max(1, pageCount));
    const items = await tx.comment.findMany({
      where, orderBy: [...newest], skip: (current - 1) * commentPageSize, take: commentPageSize,
      select: { ...publicFields, account_id: true, catalog_item_id: true, moderation_status: true, deleted_at: true },
    });
    return { items, page: current, pageCount, total, nextCursor: null };
  }, { isolationLevel: 'RepeatableRead' });
  return resultPage(await db.comment.findMany({
    where: before(cursor), orderBy: [...newest], take: commentPageSize + 1,
    select: { ...publicFields, catalog_item_id: true, parent_id: true, account_id: true,
      moderation_status: true, deleted_at: true,
      moderationEvents: { orderBy: [...oldest], select: { admin_id: true, previous: true, decision: true, created_at: true } } },
  }));
}

export async function moderateComment(tx: Transaction, admin: string, id: string, status: ReturnType<typeof moderationDecision>) {
  const target = await tx.comment.findUnique({ where: { id }, select: { catalog_item_id: true } });
  if (!target) missing();
  await lockInteractionTarget(tx, target.catalog_item_id);
  const comment = await tx.comment.findUniqueOrThrow({ where: { id }, select: { deleted_at: true, moderation_status: true } });
  if (comment.deleted_at) throw new CatalogError(409, 'Deleted comments cannot be moderated.');
  if (comment.moderation_status === status) return;
  await tx.comment.update({ where: { id }, data: { moderation_status: status } });
  await tx.commentModeration.create({ data: {
    id: randomUUID(), comment_id: id, admin_id: admin, previous: comment.moderation_status, decision: status,
  } });
}

export async function changeCommentLike(tx: Transaction, account: string, item: string, id: string, add: boolean) {
  await lockInteractionTarget(tx, item);
  const comment = await tx.comment.findFirst({
    where: { id, catalog_item_id: item, ...visibleComment }, select: { account_id: true },
  });
  if (!comment) missing();
  if (comment.account_id === account) throw new CatalogError(409, 'A user cannot like their own comment.');
  if (add) {
    await tx.$executeRaw`
      INSERT INTO "CommentLike" (account_id, comment_id) VALUES (${account}::uuid, ${id}::uuid)
      ON CONFLICT (account_id, comment_id) DO UPDATE SET removed_at = NULL
      WHERE "CommentLike".removed_at IS NOT NULL
    `;
  } else {
    await tx.$executeRaw`
      UPDATE "CommentLike" SET removed_at = clock_timestamp()
      WHERE account_id = ${account}::uuid AND comment_id = ${id}::uuid AND removed_at IS NULL
    `;
  }
}
