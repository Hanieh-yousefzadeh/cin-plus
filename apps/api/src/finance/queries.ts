import { CatalogError } from '../catalog/input.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { Transaction } from '../user-auth/service.js';
import type { orderQuery, page } from './input.js';

function missing(): never {
  throw new CatalogError(404, 'Financial record not found.');
}

const orderSelect = {
  id: true, user_id: true, plan_id: true, plan_name_snapshot: true, term_snapshot: true,
  amount_snapshot: true, unit_snapshot: true, status: true, nonpayable_reason: true,
  created_at: true, payment_start_deadline: true, selected_attempt_id: true, selected_receipt_id: true,
  user: { select: { username_key: true, deleted_at: true } },
  _count: { select: { attempts: true, periods: true } },
} as const;

const receiptSelect = {
  id: true, order_id: true, attempt_id: true, provider: true, merchant_scope: true, receipt_ref: true,
  amount: true, unit: true, gateway_paid_at: true, verified_at: true, delivery_state: true, hold_reason: true,
} as const;

const conflictSelect = {
  id: true, existing_receipt_id: true, observed_order_id: true, observed_attempt_id: true, observed_amount: true,
  observed_unit: true, observed_paid_at: true, first_verified_at: true, resolved_at: true, resolution: true,
  existingReceipt: { select: { order_id: true, receipt_ref: true, provider: true, merchant_scope: true } },
} as const;

type OrderRow = Prisma.SubscriptionOrderGetPayload<{ select: typeof orderSelect }>;
const descending = [{ created_at: 'desc' }, { id: 'desc' }] as const;
const paidUndelivered = { attempts: { some: { receipts: { some: {} } } }, periods: { none: {} } } satisfies Prisma.SubscriptionOrderWhereInput;

function orderView({ user, _count, amount_snapshot, ...row }: OrderRow, receipts: number) {
  return { ...row, amount_snapshot: amount_snapshot.toString(), user: user.deleted_at
    ? { deleted: true } : { deleted: false, username: user.username_key },
  counts: { ..._count, receipts }, paidUndelivered: receipts > 0 && _count.periods === 0 };
}

function conflictView<T extends { observed_amount: bigint }>(row: T) {
  return { ...row, observed_amount: row.observed_amount.toString() };
}

export function pageResult<T extends { id: string }, U>(rows: T[], take: number, serialize: (value: T) => U) {
  const items = rows.slice(0, take - 1);
  return { items: items.map(serialize), nextCursor: rows.length === take ? items.at(-1)?.id ?? null : null };
}

export async function listOrders(tx: Transaction, input: ReturnType<typeof orderQuery>) {
  const clauses: Prisma.SubscriptionOrderWhereInput[] = [];
  if (input.attemptId) clauses.push({ attempts: { some: { id: input.attemptId } } });
  if (input.provider || input.merchantScope || input.reference) clauses.push({ OR: [
    { attempts: { some: { receipts: { some: { provider: input.provider, merchant_scope: input.merchantScope, receipt_ref: input.reference } } } } },
    { attempts: { some: { provider: input.provider, merchant_scope: input.merchantScope, gateway_ref: input.reference } } },
  ] });
  if (input.deliveryState || input.holdReason) clauses.push({
    attempts: { some: { receipts: { some: { delivery_state: input.deliveryState, hold_reason: input.holdReason } } } },
  });
  if (input.paidUndelivered) clauses.push(input.paidUndelivered === 'true' ? paidUndelivered : { NOT: paidUndelivered });
  // Confirmed refunds become queryable once refund persistence is available.
  if (input.refundStatus === 'confirmed') return { items: [], nextCursor: null };
  const rows = await tx.subscriptionOrder.findMany({
    where: { id: input.orderId, user_id: input.userId, plan_id: input.planId, status: input.status,
      created_at: { gte: input.from, lt: input.to }, AND: clauses },
    select: orderSelect, orderBy: [...descending], ...input.page,
  });
  const counts = await tx.paymentReceipt.groupBy({
    by: ['order_id'], where: { order_id: { in: rows.map(row => row.id) } }, _count: { _all: true },
  });
  const byOrder = new Map(counts.map(item => [item.order_id, item._count._all]));
  return pageResult(rows, input.page.take, row => orderView(row, byOrder.get(row.id) ?? 0));
}

export async function listConflicts(tx: Transaction, paging: ReturnType<typeof page>, open?: boolean, orderId?: string) {
  const rows = await tx.paymentReceiptConflict.findMany({
    where: { resolved_at: open === undefined ? undefined : open ? null : { not: null },
      OR: orderId ? [{ observed_order_id: orderId }, { existingReceipt: { order_id: orderId } }] : undefined },
    select: conflictSelect, orderBy: [{ first_verified_at: 'desc' }, { id: 'desc' }], ...paging,
  });
  return pageResult(rows, paging.take, conflictView);
}

export async function readConflict(tx: Transaction, id: string) {
  const conflict = await tx.paymentReceiptConflict.findUnique({ where: { id }, select: conflictSelect });
  if (!conflict) missing();
  return conflictView(conflict);
}

export async function orderExists(tx: Transaction, id: string) {
  if (!await tx.subscriptionOrder.findUnique({ where: { id }, select: { id: true } })) missing();
}

export async function orderActions(tx: Transaction, id: string, paging: ReturnType<typeof page>) {
  await orderExists(tx, id);
  const rows = await tx.financialAdminAction.findMany({
    where: { OR: [{ order_id: id }, { conflict: { existingReceipt: { order_id: id } } }] },
    select: { id: true, admin_id: true, operation: true, target_id: true, order_id: true, conflict_id: true,
      period_id: true, ticket_id: true, reason: true, created_at: true, result: true, http_status: true },
    orderBy: [...descending], ...paging,
  });
  return pageResult(rows, paging.take, row => row);
}

const pageSize = 51;
export async function orderActivity(
  tx: Transaction, orderId: string, kind: 'attempts' | 'receipts' | 'periods', paging: ReturnType<typeof page>,
) {
  await orderExists(tx, orderId);
  if (kind === 'attempts') {
    const rows = await tx.paymentAttempt.findMany({ where: { order_id: orderId },
      select: { id: true, status: true, provider: true, merchant_scope: true, gateway_ref: true,
        started_at: true, verified_at: true, plan_review_required_at: true },
      orderBy: [{ started_at: 'desc' }, { id: 'desc' }], ...paging });
    return pageResult(rows, paging.take, row => row);
  }
  if (kind === 'receipts') {
    const rows = await tx.paymentReceipt.findMany({ where: { order_id: orderId }, select: receiptSelect,
      orderBy: [{ verified_at: 'desc' }, { id: 'desc' }], ...paging });
    return pageResult(rows, paging.take, ({ amount, ...row }) => ({ ...row, amount: amount.toString() }));
  }
  const rows = await tx.subscriptionPeriod.findMany({ where: { order_id: orderId },
    select: { id: true, starts_at: true, ends_at: true, admin_approved_at: true, first_started_at: true,
      funding_receipt_id: true, funding_attempt_id: true },
    orderBy: [{ id: 'desc' }], ...paging });
  return pageResult(rows, paging.take, row => row);
}

export async function readOrder(tx: Transaction, id: string) {
  const row = await tx.subscriptionOrder.findUnique({ where: { id }, select: orderSelect });
  if (!row) missing();
  const paging = { take: pageSize };
  const [attempts, receipts, periods, conflicts, actions] = await Promise.all([
    orderActivity(tx, id, 'attempts', paging), orderActivity(tx, id, 'receipts', paging),
    orderActivity(tx, id, 'periods', paging), listConflicts(tx, paging, true, id), orderActions(tx, id, paging),
  ]);
  return { ...orderView(row, await tx.paymentReceipt.count({ where: { order_id: id } })), attempts, receipts, periods, conflicts, refunds: { items: [], nextCursor: null },
    actions };
}
