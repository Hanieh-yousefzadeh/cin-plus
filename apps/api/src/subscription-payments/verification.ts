import { enqueueFinancialSms } from '../finance/sms.js';
import { createHash, randomUUID } from 'node:crypto';
import { CatalogError } from '../catalog/input.js';
import type { PaymentAttempt, PaymentReceipt, PaymentReceiptHoldReason, SubscriptionOrder } from '../generated/prisma/client.js';
import { planPurchasedPeriod, purchasedQueueCapacity } from '../subscription-periods/service.js';
import { timestampFromUs } from '../subscription-periods/calendar.js';
import { type Database, type Transaction } from '../user-auth/service.js';
import { callGateway, gatewayReference, paymentReconciliationDelaySeconds, type GatewayVerification, type PaymentGateway, type VerifiedPayment } from './gateway.js';

type VerificationTarget = { userId: string; orderId: string; attemptId: string };
type LockedAttempt = PaymentAttempt & { started_in_time: boolean; dispatch_result_lost: boolean };
type LockedPayment = {
  tx: Transaction; order: SubscriptionOrder; attempt: LockedAttempt;
  planActive: boolean; account: { eligible: boolean; status: string };
};
type Hold = Exclude<PaymentReceiptHoldReason, 'account_blocked'>;

function checkEvidence(result: GatewayVerification, attempt: PaymentAttempt) {
  if (result.kind === 'pending') return;
  const correlated = result.provider === attempt.provider && result.merchantScope === attempt.merchant_scope &&
    result.attemptId === attempt.id && result.orderId === attempt.order_id && gatewayReference(result.sessionReference) &&
    (attempt.gateway_ref === null || attempt.gateway_ref === result.sessionReference);
  const knownOutcome = ['paid', 'failed', 'cancelled', 'expired'].includes(result.kind);
  if (!correlated || !knownOutcome || (result.kind === 'paid' && (
    !gatewayReference(result.receiptReference) || !gatewayReference(result.unit) || result.unit.length > 32 ||
    typeof result.amount !== 'bigint' || result.amount <= 0n || result.amount > 9_223_372_036_854_775_807n ||
    (result.paidAt !== null && (!(result.paidAt instanceof Date) || !Number.isFinite(result.paidAt.getTime())))
  ))) throw new CatalogError(409, 'Payment evidence could not be matched.');
}

export async function verifySubscriptionPayment(db: Database, target: VerificationTarget, gateway?: PaymentGateway, leaseToken?: string) {
  const known = await db.paymentAttempt.findFirst({ where: {
    id: target.attemptId, order_id: target.orderId, order: { user_id: target.userId },
  }, include: { order: { select: { plan_id: true } } } });
  if (!known) throw new CatalogError(404, 'Payment attempt not found.');
  if (!known.dispatch_claimed_at) throw new CatalogError(409, 'Payment attempt has no dispatch to verify.');
  if (!gateway || gateway.provider !== known.provider || gateway.merchantScope !== known.merchant_scope) {
    throw new CatalogError(503, 'Payment verification is unavailable.');
  }
  const result = await callGateway(signal => gateway.verifyPayment({
    attemptId: known.id, orderId: known.order_id, sessionReference: known.gateway_ref, signal,
  }));
  const evidence = result && typeof result === 'object' ? result : undefined;
  const status = await withPaymentLock(db, target, known.order.plan_id, async context => {
    const { tx, order, attempt } = context;
    if (evidence) checkEvidence(evidence, attempt);
    if (leaseToken && evidence?.kind !== 'paid') {
      // Paid evidence is immutable and remains valuable even if a worker lost its lease.
      const [live] = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "PaymentAttempt" WHERE id = ${attempt.id}::uuid
          AND reconcile_lease_token = ${leaseToken}::uuid AND reconcile_lease_until > clock_timestamp()
      `;
      if (!live) return 'unverified';
    }

    // Repair old pending/unknown orders and recover a dispatch interrupted before its response was saved.
    if (attempt.status === 'unknown' || (attempt.status === 'in_progress' && (attempt.dispatch_result_lost || !evidence))) {
      await expirePaymentOrder(tx, order);
      if (attempt.status === 'in_progress') {
        await tx.paymentAttempt.update({ where: { id: attempt.id }, data: { status: 'unknown' } });
        attempt.status = 'unknown';
      }
    }
    if (!evidence) return 'unverified';

    const receipt = evidence.kind === 'paid' ? await persistReceipt(tx, order, attempt, evidence) :
      await savedReceipt(tx, order, attempt);
    if (!receipt) return recordUnpaid(tx, order, attempt, evidence);
    if ('conflict' in receipt) return 'support_review';
    if (!receipt.isNew && receipt.receipt.delivery_state !== 'waiting_for_unblock') return receipt.receipt.delivery_state;

    const delivery = await deliverReceipt(context, receipt.receipt, receipt.isNew);
    if (receipt.isNew) {
      const active = delivery === 'delivered' && await tx.$queryRaw<{ active: boolean }[]>`
        SELECT starts_at <= clock_timestamp() AS active FROM "SubscriptionPeriod" WHERE order_id = ${order.id}::uuid
      `;
      await enqueueFinancialSms(tx, receipt.receipt.id, 'payment_confirmed',
        active && active[0]?.active ? 'پرداخت اشتراک شما تأیید شد.' : 'پرداخت اشتراک شما تأیید شد. اشتراک هنوز فعال نیست.');
    }
    return delivery;
  });
  if (!evidence) throw new CatalogError(503, 'Payment verification is unavailable.');
  return status;
}

export async function resumeBlockedReceipt(db: Database, receiptId: string) {
  const candidate = await db.paymentReceipt.findUnique({ where: { id: receiptId }, select: {
    order_id: true, attempt_id: true, delivery_state: true,
    attempt: { select: { order: { select: { user_id: true, plan_id: true } } } },
  } });
  if (candidate?.delivery_state !== 'waiting_for_unblock') return;
  const { user_id: userId, plan_id: planId } = candidate.attempt.order;
  return withPaymentLock(db, { userId, orderId: candidate.order_id, attemptId: candidate.attempt_id }, planId, async context => {
    if (!context.account.eligible) return;
    const receipt = await context.tx.paymentReceipt.findUnique({ where: { id: receiptId } });
    if (receipt?.delivery_state === 'waiting_for_unblock') return deliverReceipt(context, receipt, false);
  });
}

export function withPaymentLock<T>(
  db: Database, target: VerificationTarget, planId: string, apply: (context: LockedPayment) => Promise<T>,
) {
  return db.$transaction(async tx => apply(await lockPayment(tx, target, planId)), { isolationLevel: 'ReadCommitted' });
}

export async function lockPayment(tx: Transaction, target: VerificationTarget, planId: string): Promise<LockedPayment> {
  const [account] = await tx.$queryRaw<LockedPayment['account'][]>`
    SELECT status, status = 'active' AND blocked_at IS NULL AND deleted_at IS NULL AS eligible
    FROM "UserAccount" WHERE id = ${target.userId}::uuid FOR UPDATE
  `;
  const [plan] = await tx.$queryRaw<{ is_active: boolean }[]>`
    SELECT is_active FROM "SubscriptionPlan" WHERE id = ${planId}::uuid FOR SHARE
  `;
  const [order] = await tx.$queryRaw<SubscriptionOrder[]>`
    SELECT * FROM "SubscriptionOrder"
    WHERE id = ${target.orderId}::uuid AND user_id = ${target.userId}::uuid
      AND plan_id = ${planId}::uuid
    FOR UPDATE
  `;
  if (!account || !plan || !order) throw new CatalogError(404, 'Payment attempt not found.');
  const [attempt] = await tx.$queryRaw<LockedAttempt[]>`
    SELECT attempt.*, attempt.started_at < purchase.payment_start_deadline AS started_in_time,
      COALESCE(attempt.gateway_ref IS NULL AND attempt.dispatch_claimed_at <=
        clock_timestamp() - make_interval(secs => ${paymentReconciliationDelaySeconds}::double precision),
        false) AS dispatch_result_lost
    FROM "PaymentAttempt" AS attempt JOIN "SubscriptionOrder" AS purchase ON purchase.id = attempt.order_id
    WHERE attempt.id = ${target.attemptId}::uuid AND attempt.order_id = ${order.id}::uuid
    FOR UPDATE OF attempt
  `;
  if (!attempt?.dispatch_claimed_at) throw new CatalogError(409, 'Payment attempt has no dispatch to verify.');
  return { tx, order, attempt, planActive: plan.is_active, account };
}

async function savedReceipt(tx: Transaction, order: SubscriptionOrder, attempt: PaymentAttempt) {
  const identity = { attempt_id: attempt.id, order_id: order.id };
  const existing = await tx.paymentReceipt.findFirst({ where: {
    ...identity, OR: [{ delivery_state: 'waiting_for_unblock' }, { id: { in: order.selected_receipt_id ? [order.selected_receipt_id] : [] } }],
  }, orderBy: [{ verified_at: 'asc' }, { id: 'asc' }] });
  if (existing) return { receipt: existing, isNew: false };
  const held = await tx.paymentReceipt.findFirst({ where: identity, orderBy: [{ verified_at: 'asc' }, { id: 'asc' }] });
  return held ? { receipt: held, isNew: false } : null;
}

// The caller holds the order row lock. Keep its snapshot current for the delivery checks.
export async function expirePaymentOrder(tx: Transaction, order: SubscriptionOrder) {
  if (order.status !== 'pending') return;
  await tx.subscriptionOrder.update({ where: { id: order.id }, data: { status: 'expired' } });
  order.status = 'expired';
}

async function recordUnpaid(tx: Transaction, order: SubscriptionOrder, attempt: PaymentAttempt, result: GatewayVerification) {
  if (attempt.status === 'failed' || attempt.status === 'cancelled' || attempt.status === 'expired') return attempt.status;
  if (result.kind === 'paid' || result.kind === 'pending') return 'unverified';
  if (attempt.status !== 'in_progress' && attempt.status !== 'unknown') return 'unverified';
  await tx.paymentAttempt.update({ where: { id: attempt.id }, data: { status: result.kind } });
  if (result.kind === 'cancelled' || result.kind === 'expired') await expirePaymentOrder(tx, order);
  return result.kind;
}

async function persistReceipt(tx: Transaction, order: SubscriptionOrder, attempt: PaymentAttempt, proof: VerifiedPayment) {
  const identity = { provider: proof.provider, merchant_scope: proof.merchantScope, receipt_ref: proof.receiptReference };
  const id = randomUUID();
  // A uniqueness conflict may involve another account, which is not covered by this account lock.
  const inserted = proof.unit === 'toman' && (await tx.paymentReceipt.createMany({
    data: {
      id, ...identity, order_id: order.id, attempt_id: attempt.id,
      amount: proof.amount, unit: proof.unit, gateway_paid_at: proof.paidAt, verified_at: new Date(),
      delivery_state: 'support_review', hold_reason: 'other_review',
    }, skipDuplicates: true,
  })).count === 1;
  const receipt = await tx.paymentReceipt.findUnique({ where: { provider_merchant_scope_receipt_ref: identity } });
  if (!receipt) throw new CatalogError(409, 'Payment currency could not be matched.');
  const same = receipt.order_id === order.id && receipt.attempt_id === attempt.id &&
    receipt.amount === proof.amount && receipt.unit === proof.unit &&
    receipt.gateway_paid_at?.getTime() === proof.paidAt?.getTime();
  if (!same) {
    // Serialize an observation from another account with delivery against the original evidence.
    await tx.$queryRaw`SELECT id FROM "PaymentReceipt" WHERE id = ${receipt.id}::uuid FOR NO KEY UPDATE`;
    const digest = createHash('sha256').update(JSON.stringify([
      proof.provider, proof.merchantScope, proof.receiptReference, order.id, attempt.id,
      proof.amount.toString(), proof.unit, proof.paidAt?.toISOString() ?? null,
    ])).digest();
    await tx.paymentReceiptConflict.createMany({ skipDuplicates: true, data: {
      id: randomUUID(), existing_receipt_id: receipt.id, observed_order_id: order.id, observed_attempt_id: attempt.id,
      observed_amount: proof.amount, observed_unit: proof.unit, observed_paid_at: proof.paidAt,
      first_verified_at: new Date(), evidence_digest: digest,
    } });
    return { conflict: true } as const;
  }
  if (inserted && attempt.status !== 'confirmed') {
    await tx.paymentAttempt.update({ where: { id: attempt.id }, data: {
      status: 'confirmed', verified_amount: receipt.amount, verified_unit: receipt.unit,
      verified_at: receipt.verified_at, gateway_paid_at: receipt.gateway_paid_at,
    } });
  }
  return { receipt, isNew: inserted };
}

export async function deliverReceipt(context: LockedPayment, receipt: PaymentReceipt, isNew: boolean, manual = false) {
  const { tx, order, attempt, planActive, account } = context;
  const locked = await lockDeliveryReceipts(tx, order.id, receipt.id);
  if (manual) {
    if (!['support_review', 'waiting_for_unblock'].includes(locked.delivery_state)) {
      throw new CatalogError(409, 'Receipt is not awaiting delivery.');
    }
  } else if (!isNew && locked.delivery_state !== 'waiting_for_unblock') return locked.delivery_state;
  const [{ now_us: now }] = await tx.$queryRaw<{ now_us: bigint }[]>`
    SELECT (extract(epoch FROM clock_timestamp()) * 1000000)::bigint AS now_us
  `;
  async function hold(reason: Hold | 'account_blocked') {
    if (manual) throw new CatalogError(409, 'Receipt is not eligible for delivery: ' + reason + '.');
    const delivery_state = reason === 'account_blocked' ? 'waiting_for_unblock' : 'support_review';
    await tx.paymentReceipt.update({ where: { id: receipt.id }, data: { delivery_state, hold_reason: reason } });
    if (order.status !== 'completed' && order.status !== 'refunded' && order.status !== 'paid_pending_activation') {
      await tx.subscriptionOrder.update({ where: { id: order.id }, data: { status: 'paid_pending_activation' } });
    }
    return delivery_state;
  }
  if (await tx.paymentRefund.findUnique({ where: { receipt_id: receipt.id }, select: { id: true } })) return hold('refunded');
  if (!planActive || (!manual && (attempt.plan_review_required_at || order.nonpayable_reason === 'plan_deactivated'))) return hold('plan_deactivated');
  if (receipt.amount !== order.amount_snapshot || receipt.unit !== order.unit_snapshot) return hold('payment_mismatch');
  if (!manual && order.status === 'cancelled') return hold('order_cancelled');
  if (!manual && (order.status === 'expired' || !attempt.started_in_time)) return hold('order_expired');
  if (order.status === 'completed' || order.status === 'refunded' || order.selected_receipt_id ||
      (!manual && isNew && await tx.paymentReceipt.count({ where: { order_id: order.id, id: { not: receipt.id } } }))) {
    return hold('additional_receipt');
  }
  if (await tx.paymentReceiptConflict.findFirst({ where: { resolved_at: null, OR: [
    { existingReceipt: { order_id: order.id } }, { observed_order_id: order.id },
  ] }, select: { id: true } })) {
    if (manual) throw new CatalogError(409, 'Unresolved receipt conflict.');
    return hold('other_review');
  }
  if (manual && await tx.subscriptionPeriod.findUnique({ where: { order_id: order.id }, select: { id: true } })) {
    throw new CatalogError(409, 'Order already has a subscription period.');
  }
  if (!account.eligible && account.status !== 'blocked') return hold('account_ineligible');
  if (!account.eligible) {
    if (await purchasedQueueCapacity(tx, order.user_id, now) === 'queue_full') return hold('queue_full');
    return hold('account_blocked');
  }
  const slot = await planPurchasedPeriod(tx, order.user_id, now, order.term_snapshot);
  if (slot.status !== 'scheduled') return hold(slot.status === 'ineligible' ? 'account_ineligible' : slot.status);
  await tx.subscriptionOrder.update({ where: { id: order.id }, data: {
    status: 'completed', selected_attempt_id: attempt.id, selected_receipt_id: receipt.id,
  } });
  const periodId = randomUUID();
  const instant = timestampFromUs(now);
  await tx.$executeRaw`
    INSERT INTO "SubscriptionPeriod" (id, user_id, origin, order_id, funding_attempt_id, funding_receipt_id,
      starts_at, ends_at, duration_value, duration_unit, queue_position, admin_approved_at)
    VALUES (${periodId}::uuid, ${order.user_id}::uuid, 'purchased', ${order.id}::uuid, ${attempt.id}::uuid, ${receipt.id}::uuid,
      ${slot.startsAt}::timestamptz, ${slot.endsAt}::timestamptz, ${slot.duration.value}::integer,
      ${slot.duration.unit}::"SubscriptionDurationUnit", ${slot.position}, ${manual ? instant : null}::timestamptz)
  `;
  await tx.paymentReceipt.update({ where: { id: receipt.id }, data: { delivery_state: 'delivered', hold_reason: null } });
  if (manual && slot.startsAt === instant) {
    await enqueueFinancialSms(tx, receipt.id, 'manual_activation', 'اشتراک شما فعال شد.', periodId);
  }
  return 'delivered';
}

export async function lockDeliveryReceipts(tx: Transaction, orderId: string, receiptId: string) {
  const receipts = await tx.$queryRaw<Pick<PaymentReceipt, 'id' | 'delivery_state' | 'hold_reason'>[]>`
    SELECT id, delivery_state, hold_reason FROM "PaymentReceipt" WHERE order_id = ${orderId}::uuid ORDER BY id
    FOR NO KEY UPDATE
  `;
  const selected = receipts.find(row => row.id === receiptId);
  if (!selected) throw new CatalogError(409, 'Receipt does not belong to this order.');
  return selected;
}
