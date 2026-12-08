import { CatalogError } from '../catalog/input.js';
import type { Prisma, SubscriptionOrderStatus } from '../generated/prisma/client.js';
import type { Database, UserSession } from '../user-auth/service.js';
import { withSubscriptionUser } from './session.js';

export const visibleOrderStatuses = [
  'completed', 'paid_pending_activation', 'refunded', 'cancelled',
] satisfies SubscriptionOrderStatus[];

const summaryFields = {
  id: true, plan_name_snapshot: true, term_snapshot: true, amount_snapshot: true, status: true, created_at: true,
} satisfies Prisma.SubscriptionOrderSelect;

type OrderSummary = Prisma.SubscriptionOrderGetPayload<{ select: typeof summaryFields }>;

function summary(order: OrderSummary) {
  return {
    id: order.id, planName: order.plan_name_snapshot, term: order.term_snapshot,
    priceToman: order.amount_snapshot.toString(), createdAt: order.created_at.toISOString(), status: order.status,
  };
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
    const items = rows.slice(0, page.limit).map(summary);
    return { items, nextCursor: rows.length > page.limit ? items[items.length - 1].id : null };
  });
}

export function getSubscriptionOrder(db: Database, session: UserSession, orderId: string) {
  return withSubscriptionUser(db, session, async (tx, userId) => {
    const order = await tx.subscriptionOrder.findFirst({
      where: { id: orderId, user_id: userId, status: { in: visibleOrderStatuses } },
      select: { ...summaryFields, selected_receipt_id: true },
    });
    if (!order) throw new CatalogError(404, 'Subscription order not found.');
    const amounts = order.status === 'cancelled' ? [] : await tx.paymentReceipt.groupBy({
      by: ['amount'], where: { order_id: order.id, id: order.selected_receipt_id ?? undefined },
      orderBy: { amount: 'asc' }, take: 2,
    });
    // Independent receipts may disagree before a funding receipt is selected.
    const paidAmountToman = amounts.length === 1 ? amounts[0].amount.toString() : null;
    return { ...summary(order), paidAmountToman };
  });
}
