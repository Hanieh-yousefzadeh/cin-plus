import { CatalogError } from '../catalog/input.js';
import type { Database, UserSession } from '../user-auth/service.js';
import { withSubscriptionUser } from './session.js';

export function cancelSubscriptionOrder(db: Database, session: UserSession, orderId: string) {
  return withSubscriptionUser(db, session, async (tx, userId) => {
    // Payment initiation takes the same account lock and locks the order before reserving an attempt.
    const [order] = await tx.$queryRaw<{ status: string }[]>`
      SELECT status FROM "SubscriptionOrder" WHERE id = ${orderId}::uuid AND user_id = ${userId}::uuid FOR UPDATE
    `;
    if (!order) throw new CatalogError(404, 'Subscription order not found.');
    const [{ payable, authenticated }] = await tx.$queryRaw<{ payable: boolean; authenticated: boolean }[]>`
      WITH reference AS MATERIALIZED (SELECT clock_timestamp() AS instant)
      SELECT instant < purchase.payment_start_deadline AS payable, instant < session.expires_at AS authenticated
      FROM reference, "SubscriptionOrder" AS purchase, "AuthSession" AS session
      WHERE purchase.id = ${orderId}::uuid AND session.id = ${session.id}::uuid
    `;
    if (!authenticated) throw new CatalogError(401, 'Authentication failed.');
    if (order.status === 'cancelled') return;
    if (order.status !== 'pending' || !payable || await tx.paymentAttempt.findFirst({
      where: { order_id: orderId, status: { not: 'failed' } }, select: { id: true },
    })) throw new CatalogError(409, 'Subscription order cannot be cancelled before payment.');
    await tx.subscriptionOrder.update({ where: { id: orderId }, data: { status: 'cancelled' } });
  });
}

// Keep a timely in-progress checkout open. Repair pending orders left by older versions
// after a gateway cancellation, expiry or an already recorded unknown result.
export function expireIdleSubscriptionOrders(db: Database) {
  return db.$transaction(async tx => {
    const orders = await tx.$queryRaw<{ id: string; deadline_passed: boolean }[]>`
      WITH reference AS MATERIALIZED (SELECT clock_timestamp() AS instant)
      SELECT purchase.id, purchase.payment_start_deadline <= instant AS deadline_passed
      FROM "SubscriptionOrder" AS purchase, reference
      WHERE purchase.status = 'pending' AND (
        EXISTS (SELECT 1 FROM "PaymentAttempt" AS attempt WHERE attempt.order_id = purchase.id
          AND attempt.status IN ('unknown', 'cancelled', 'expired'))
        OR (purchase.payment_start_deadline <= instant AND NOT EXISTS (
          SELECT 1 FROM "PaymentAttempt" AS attempt WHERE attempt.order_id = purchase.id AND attempt.status <> 'failed'))
      )
      ORDER BY purchase.payment_start_deadline, purchase.id LIMIT 32 FOR UPDATE OF purchase SKIP LOCKED
    `;
    if (!orders.length) return 0;
    // Use a fresh snapshot after locking orders in case an attempt was reserved during candidate selection.
    const result = await tx.subscriptionOrder.updateMany({
      where: { id: { in: orders.map(row => row.id) }, status: 'pending', OR: [
        { attempts: { some: { status: { in: ['unknown', 'cancelled', 'expired'] } } } },
        { id: { in: orders.filter(row => row.deadline_passed).map(row => row.id) },
          attempts: { none: { status: { not: 'failed' } } } },
      ] },
      data: { status: 'expired' },
    });
    return result.count;
  }, { isolationLevel: 'ReadCommitted' });
}
