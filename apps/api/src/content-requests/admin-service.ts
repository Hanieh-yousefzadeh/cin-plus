import { CatalogError } from '../catalog/input.ts';
import type { ContentRequestGroup } from '../generated/prisma/client.ts';
import type { favoritePage } from '../interactions/input.ts';
import type { Transaction } from '../user-auth/service.ts';
import type { groupPage, requestDecision } from './input.ts';

type GroupSummary = Pick<ContentRequestGroup, 'id' | 'normalized_title' | 'kind' | 'year' | 'status' | 'created_at' | 'decided_at'>;

export async function listRequestGroups(tx: Transaction, { after, limit, page, from, to, kind, status }: ReturnType<typeof groupPage>) {
  const total = page === undefined ? undefined : await tx.contentRequestGroup.count({
    where: { created_at: { gte: from, lt: to }, kind, status },
  });
  const pageCount = total === undefined ? 0 : Math.ceil(total / limit);
  const current = page === undefined ? undefined : Math.min(page, Math.max(1, pageCount));
  const rows = await tx.$queryRaw<(GroupSummary & { count: bigint })[]>`
    SELECT * FROM (
      SELECT g.id, g.normalized_title, g.kind, g.year, g.status, g.created_at, g.decided_at, count(r.id) AS count
      FROM "ContentRequestGroup" g LEFT JOIN "ContentRequest" r ON r.group_id = g.id
      WHERE (${from ?? null}::timestamptz IS NULL OR g.created_at >= ${from ?? null}::timestamptz)
        AND (${to ?? null}::timestamptz IS NULL OR g.created_at < ${to ?? null}::timestamptz)
        AND (${kind ?? null}::"ContentRequestKind" IS NULL OR g.kind = ${kind ?? null}::"ContentRequestKind")
        AND (${status ?? null}::"ContentRequestStatus" IS NULL OR g.status = ${status ?? null}::"ContentRequestStatus")
      GROUP BY g.id
    ) groups
    WHERE ${after?.id ?? null}::uuid IS NULL OR count < ${after?.count ?? null}::bigint
      OR (count = ${after?.count ?? null}::bigint AND id > ${after?.id ?? null}::uuid)
    ORDER BY count DESC, id ASC
    LIMIT ${current === undefined ? limit + 1 : limit}
    OFFSET ${current === undefined ? 0 : (current - 1) * limit}
  `;
  const last = rows[limit - 1];
  return {
    items: rows.slice(0, limit).map(({ count, ...group }) => ({ ...group, requestCount: Number(count) })),
    ...(current === undefined ? {} : { page: current, pageCount, total }),
    nextCursor: rows.length > limit ? `${last.count}:${last.id}` : null,
  };
}

export async function listGroupRequests(tx: Transaction, id: string, { after, limit }: ReturnType<typeof favoritePage>) {
  const group = await tx.contentRequestGroup.findUnique({
    where: { id },
    select: { requests: {
      where: { id: after ? { gt: after } : undefined }, orderBy: { id: 'asc' }, take: limit + 1,
      select: {
        id: true, title: true, description: true, created_at: true,
        account: { select: { username_key: true, deleted_at: true } },
      },
    } },
  });
  if (!group) throw new CatalogError(404, 'Content request group not found.');
  const items = group.requests.slice(0, limit).map(({ account, ...request }) => ({
    ...request, requester: account.deleted_at === null ? { username: account.username_key } : { label: 'حساب حذف‌شده' },
  }));
  return { items, nextCursor: group.requests.length > limit ? items[limit - 1].id : null };
}

export async function finalizeRequestGroup(
  tx: Transaction, admin: string, id: string, status: ReturnType<typeof requestDecision>,
) {
  const changed = await tx.$executeRaw`
    UPDATE "ContentRequestGroup"
    SET status = ${status}::"ContentRequestStatus", decided_by = ${admin}::uuid, decided_at = clock_timestamp()
    WHERE id = ${id}::uuid AND status = 'pending'
  `;
  if (changed) return;
  if (!await tx.contentRequestGroup.findUnique({ where: { id }, select: { id: true } })) {
    throw new CatalogError(404, 'Content request group not found.');
  }
  throw new CatalogError(409, 'Content request group has already been finalized.');
}
