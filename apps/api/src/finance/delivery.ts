import type { AdminSession } from '../admin-auth/service.js';
import { CatalogError } from '../catalog/input.js';
import { deliverReceipt, lockDeliveryReceipts, lockPayment } from '../subscription-payments/verification.js';
import type { Database } from '../user-auth/service.js';
import { performAction } from './actions.js';

export function decideDelivery(
  db: Database, admin: AdminSession, orderId: string, receiptId: string, approve: boolean,
  metadata: { key: string; reason?: string; ticketId?: string },
) {
  return performAction(db, admin, {
    ...metadata, operation: approve ? 'approve_delivery' : 'decline_delivery', targetId: receiptId, command: orderId,
  }, async tx => {
    const order = await tx.subscriptionOrder.findUnique({ where: { id: orderId }, select: { user_id: true } });
    if (!order) throw new CatalogError(404, 'Financial record not found.');
    return { orderId, userId: order.user_id };
  }, async (tx, target) => {
    const receipt = await tx.paymentReceipt.findFirst({ where: { id: receiptId, order_id: orderId },
      include: { attempt: { select: { order: { select: { plan_id: true } } } } } });
    if (!receipt) throw new CatalogError(409, 'Receipt does not belong to this order.');
    const context = await lockPayment(tx, { ...target, attemptId: receipt.attempt_id }, receipt.attempt.order.plan_id);
    const previous = await lockDeliveryReceipts(tx, orderId, receiptId);
    if (!approve) {
      if (!['support_review', 'waiting_for_unblock'].includes(previous.delivery_state) ||
          context.order.status === 'completed' || context.order.status === 'refunded') {
        throw new CatalogError(409, 'Receipt is not awaiting delivery.');
      }
      if (previous.delivery_state === 'waiting_for_unblock') {
        await tx.paymentReceipt.update({ where: { id: receiptId }, data: {
          delivery_state: 'support_review', hold_reason: 'other_review',
        } });
      }
      return { result: { outcome: 'declined', previousHoldReason: previous.hold_reason } };
    }
    await deliverReceipt(context, receipt, false, true);
    const period = await tx.subscriptionPeriod.findUniqueOrThrow({ where: { order_id: orderId },
      select: { id: true, starts_at: true, ends_at: true, admin_approved_at: true } });
    return { periodId: period.id, result: { outcome: 'approved', previousHoldReason: previous.hold_reason,
      periodId: period.id, startsAt: period.starts_at?.toISOString() ?? null,
      endsAt: period.ends_at?.toISOString() ?? null, approvedAt: period.admin_approved_at?.toISOString() ?? null } };
  });
}
