import { CatalogError } from '../catalog/input.ts';
import { Prisma, type SubscriptionOrderStatus } from '../generated/prisma/client.ts';
import type { Database, Transaction, UserSession } from '../user-auth/service.ts';
import { withSubscriptionUser } from './session.ts';

export const visibleOrderStatuses = [
  'completed', 'paid_pending_activation', 'refunded', 'cancelled',
] satisfies SubscriptionOrderStatus[];

const summaryFields = {
  id: true, plan_name_snapshot: true, term_snapshot: true, status: true, created_at: true,
} satisfies Prisma.SubscriptionOrderSelect;

type OrderSummary = Prisma.SubscriptionOrderGetPayload<{ select: typeof summaryFields }>;

function summary(order: OrderSummary, amounts: ReadonlyMap<string, bigint | null>) {
  return {
    id: order.id, planName: order.plan_name_snapshot, term: order.term_snapshot,
    paidAmountToman: amounts.get(order.id)?.toString() ?? null, createdAt: order.created_at.toISOString(), status: order.status,
  };
}

async function paidAmounts(tx: Transaction, userId: string, orderIds: string[]) {
  if (orderIds.length === 0) return new Map<string, bigint | null>();
  // Use the selected funding receipt or the one distinct verified amount, if known.
  const rows = await tx.$queryRaw<{ order_id: string; amount: bigint | null }[]>`
    SELECT receipt.order_id,
      CASE WHEN min(receipt.amount) = max(receipt.amount) THEN min(receipt.amount) END AS amount
    FROM "PaymentReceipt" AS receipt
    JOIN "SubscriptionOrder" AS purchase ON purchase.id = receipt.order_id
    WHERE purchase.user_id = ${userId}::uuid AND purchase.status <> 'cancelled'
      AND purchase.id IN (${Prisma.join(orderIds.map(id => Prisma.sql`${id}::uuid`))})
      AND (purchase.selected_receipt_id IS NULL OR purchase.selected_receipt_id = receipt.id)
    GROUP BY receipt.order_id
  `;
  return new Map(rows.map(row => [row.order_id, row.amount]));
}

export function listSubscriptionOrders(db: Database, session: UserSession, page: { after?: string; limit: number }) {
  return withSubscriptionUser(db, session, async (tx, userId) => {
    const where = { user_id: userId, status: { in: visibleOrderStatuses } };
    if (page.after && !await tx.subscriptionOrder.findFirst({ where: { ...where, id: page.after }, select: { id: true } })) {
      throw new CatalogError(400, 'Invalid order history cursor.');
    }
    const rows = await tx.subscriptionOrder.findMany({
      where, select: summaryFields, orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      take: page.limit + 1, ...(page.after ? { cursor: { id: page.after }, skip: 1 } : {}),
    });
    const pageRows = rows.slice(0, page.limit);
    const amounts = await paidAmounts(tx, userId, pageRows.map(row => row.id));
    const items = pageRows.map(row => summary(row, amounts));
    return { items, nextCursor: rows.length > page.limit ? items[items.length - 1].id : null };
  });
}

export function getSubscriptionOrder(db: Database, session: UserSession, orderId: string) {
  return withSubscriptionUser(db, session, async (tx, userId) => {
    const order = await tx.subscriptionOrder.findFirst({
      where: { id: orderId, user_id: userId, status: { in: visibleOrderStatuses } },
      select: summaryFields,
    });
    if (!order) throw new CatalogError(404, 'Subscription order not found.');
    return summary(order, await paidAmounts(tx, userId, [order.id]));
  });
}
