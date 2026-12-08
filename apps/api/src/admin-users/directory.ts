import { CatalogError, fields, invalid } from '../catalog/input.js';
import type { Transaction } from '../user-auth/service.js';
import { favoritePage } from '../interactions/input.js';

const selection = { id: true, username_key: true, status: true, blocked_at: true, deleted_at: true } as const;

function summary(account: {
  id: string; username_key: string; status: string; blocked_at: Date | null; deleted_at: Date | null;
}) {
  return {
    id: account.id, status: account.status,
    identity: account.deleted_at ? { label: 'حساب حذف‌شده' } : { username: account.username_key },
    blockedAt: account.blocked_at?.toISOString() ?? null, deletedAt: account.deleted_at?.toISOString() ?? null,
  };
}

export function directoryQuery(value: unknown) {
  const { status, ...page } = fields(value, ['status', 'limit', 'after']);
  if (status !== undefined && status !== 'active' && status !== 'blocked' && status !== 'deleted') invalid();
  return { status, ...favoritePage(page) };
}

export async function directory(tx: Transaction, query: ReturnType<typeof directoryQuery>) {
  const rows = await tx.userAccount.findMany({
    where: { status: query.status, id: query.after ? { gt: query.after } : undefined },
    select: selection, orderBy: { id: 'asc' }, take: query.limit + 1,
  });
  const items = rows.slice(0, query.limit).map(summary);
  return { items, nextCursor: rows.length > query.limit ? items.at(-1)!.id : null };
}

export async function directoryAccount(tx: Transaction, id: string) {
  const account = await tx.userAccount.findUnique({ where: { id }, select: selection });
  if (!account) throw new CatalogError(404, 'User account not found.');
  return summary(account);
}
