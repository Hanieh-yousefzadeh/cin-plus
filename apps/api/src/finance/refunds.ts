import { createHash, randomUUID } from 'node:crypto';
import type { PaymentReceipt, PaymentRefund, RefundEvidenceReason } from '../generated/prisma/client.js';
import { callGateway } from '../subscription-payments/gateway.js';
import { lockDeliveryReceipts, lockPayment } from '../subscription-payments/verification.js';
import type { Database } from '../user-auth/service.js';

export interface VerifiedRefund {
  provider: string;
  merchantScope: string;
  receiptReference: string;
  refundReference: string;
  amount: bigint;
  unit: string;
  refundedAt: Date;
}

export interface RefundVerifier {
  provider: string;
  merchantScope: string;
  // Independent, read-only lookup. A provider should replay durable evidence across restarts.
  verifyRefunds(input: { receiptReference: string; signal: AbortSignal }):
    Promise<{ kind: 'unknown' } | { kind: 'confirmed'; refunds: VerifiedRefund[] }>;
}

function validEvidence(proof: VerifiedRefund, receipt: PaymentReceipt) {
  return proof && proof.provider === receipt.provider && proof.merchantScope === receipt.merchant_scope &&
    proof.receiptReference === receipt.receipt_ref && typeof proof.refundReference === 'string' &&
    proof.refundReference.length > 0 && proof.refundReference.length <= 512 && proof.refundReference.isWellFormed() &&
    proof.refundReference.trim() === proof.refundReference && !/\p{Cc}/u.test(proof.refundReference) &&
    typeof proof.amount === 'bigint' && proof.amount > 0n && proof.amount <= 9_223_372_036_854_775_807n &&
    typeof proof.unit === 'string' && /^[a-zA-Z0-9_]{1,32}$/.test(proof.unit) &&
    proof.refundedAt instanceof Date && Number.isFinite(proof.refundedAt.valueOf());
}

export async function synchronizeReceiptRefunds(db: Database, receiptId: string, verifier: RefundVerifier) {
  const receipt = await db.paymentReceipt.findUnique({ where: { id: receiptId },
    include: { attempt: { select: { order: { select: { user_id: true, plan_id: true } } } } } });
  if (!receipt || receipt.provider !== verifier.provider || receipt.merchant_scope !== verifier.merchantScope) return;
  const evidence = await callGateway(signal => verifier.verifyRefunds({ receiptReference: receipt.receipt_ref, signal }));
  if (evidence?.kind !== 'confirmed' || !Array.isArray(evidence.refunds)) return;

  for (const proof of evidence.refunds) {
    if (!validEvidence(proof, receipt)) continue;
    const identity = { provider: proof.provider, merchant_scope: proof.merchantScope, refund_ref: proof.refundReference };
    const digest = createHash('sha256').update(JSON.stringify([
      receipt.id, proof.provider, proof.merchantScope, proof.receiptReference, proof.refundReference,
      proof.amount.toString(), proof.unit, proof.refundedAt.toISOString(),
    ])).digest();
    const facts = { ...identity, receipt_id: receipt.id, amount: proof.amount, unit: proof.unit,
      refunded_at: proof.refundedAt, evidence_digest: digest };
    await db.$transaction(async tx => {
      // Serialize a shared external reference before taking the account/order locks.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(['refund', ...Object.values(identity)])}, 0))`;
      const { order } = await lockPayment(tx, {
        userId: receipt.attempt.order.user_id, orderId: receipt.order_id, attemptId: receipt.attempt_id,
      }, receipt.attempt.order.plan_id);
      const locked = await lockDeliveryReceipts(tx, order.id, receipt.id);
      const byReference = await tx.paymentRefund.findUnique({ where: { provider_merchant_scope_refund_ref: identity } });
      if (byReference && digest.equals(byReference.evidence_digest)) return;

      async function conflict(reason: RefundEvidenceReason, original?: PaymentRefund) {
        await tx.paymentRefundEvidence.createMany({ skipDuplicates: true, data: {
          id: randomUUID(), ...facts, reason, original_refund_id: original?.id,
        } });
      }
      if (byReference) return conflict('reference_conflict', byReference);
      const earlierEvidence = await tx.paymentRefundEvidence.findFirst({
        where: { ...identity, receipt_id: { not: receipt.id } }, select: { id: true },
      });
      if (earlierEvidence) return conflict('reference_conflict');
      const original = await tx.paymentRefund.findUnique({ where: { receipt_id: receipt.id } });
      if (original) return conflict('additional_refund', original);
      if (receipt.amount !== proof.amount || receipt.unit !== proof.unit) return conflict('amount_or_unit_mismatch');

      const refund = await tx.paymentRefund.create({ data: { id: randomUUID(), ...facts } });
      await tx.$executeRaw`
        UPDATE "SubscriptionPeriod" SET revoked_at = clock_timestamp(), revoked_by_refund_id = ${refund.id}::uuid
        WHERE funding_receipt_id = ${receipt.id}::uuid AND revoked_at IS NULL
          AND (ends_at IS NULL OR ends_at > clock_timestamp())
      `;
      if (locked.delivery_state === 'waiting_for_unblock') {
        await tx.paymentReceipt.update({ where: { id: receipt.id }, data: {
          delivery_state: 'support_review', hold_reason: 'refunded',
        } });
      }
      if (order.selected_receipt_id === receipt.id || (!order.selected_receipt_id &&
          !await tx.paymentReceipt.findFirst({ where: { order_id: order.id, refund: null }, select: { id: true } }))) {
        await tx.subscriptionOrder.update({ where: { id: order.id }, data: { status: 'refunded' } });
      }
    }, { isolationLevel: 'ReadCommitted' });
  }
}
