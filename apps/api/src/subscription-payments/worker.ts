import { synchronizeReceiptRefunds, type RefundVerifier } from '../finance/refunds.ts';
import { dispatchFinancialSms, type FinancialSmsSender } from '../finance/sms.ts';
import { randomUUID } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { expireIdleSubscriptionOrders } from '../subscription-orders/cancellation.ts';
import type { Database } from '../user-auth/service.ts';
import { paymentReconciliationDelaySeconds, type PaymentGateway } from './gateway.ts';
import { resumeBlockedReceipt, verifySubscriptionPayment } from './verification.ts';

const leaseSeconds = 30;
const retrySeconds = 30;
const batchSize = 32;

type Lease = { attemptId: string; orderId: string; token: string };

export async function claimPaymentVerification(db: Database, gateway: PaymentGateway): Promise<Lease | undefined> {
  const token = randomUUID();
  // Committed by the time the query returns. No lock is held across a provider call.
  const [claim] = await db.$queryRaw<Lease[]>`
    WITH reference AS MATERIALIZED (SELECT clock_timestamp() AS instant), candidate AS (
      SELECT attempt.id FROM "PaymentAttempt" AS attempt, reference
      WHERE attempt.provider = ${gateway.provider} AND attempt.merchant_scope = ${gateway.merchantScope}
        AND attempt.status IN ('in_progress', 'unknown')
        AND attempt.dispatch_claimed_at <= instant - make_interval(secs => ${paymentReconciliationDelaySeconds}::double precision)
        AND (attempt.reconcile_after IS NULL OR attempt.reconcile_after <= instant)
        AND (attempt.reconcile_lease_until IS NULL OR attempt.reconcile_lease_until <= instant)
      ORDER BY attempt.reconcile_after NULLS FIRST, attempt.dispatch_claimed_at, attempt.id
      LIMIT 1 FOR UPDATE OF attempt SKIP LOCKED
    )
    UPDATE "PaymentAttempt" AS attempt
    SET reconcile_lease_token = ${token}::uuid,
        reconcile_lease_until = instant + make_interval(secs => ${leaseSeconds}::double precision)
    FROM candidate, reference WHERE attempt.id = candidate.id
    RETURNING attempt.id AS "attemptId", attempt.order_id AS "orderId", attempt.reconcile_lease_token AS token
  `;
  return claim;
}

export async function reconcileNextPayment(db: Database, gateway: PaymentGateway) {
  const lease = await claimPaymentVerification(db, gateway);
  if (!lease) return false;
  try {
    const order = await db.subscriptionOrder.findUniqueOrThrow({
      where: { id: lease.orderId }, select: { user_id: true },
    });
    await verifySubscriptionPayment(db, {
      userId: order.user_id, orderId: lease.orderId, attemptId: lease.attemptId,
    }, gateway, lease.token);
  } catch {
    // A failed query or persistence attempt cannot prove a payment failed.
    console.error('Payment reconciliation could not complete an attempt.');
  } finally {
    await db.$executeRaw`
      UPDATE "PaymentAttempt"
      SET reconcile_lease_token = NULL, reconcile_lease_until = NULL,
        reconcile_after = CASE WHEN status IN ('in_progress', 'unknown')
          THEN clock_timestamp() + make_interval(secs => ${retrySeconds}::double precision) ELSE NULL END
      WHERE id = ${lease.attemptId}::uuid AND reconcile_lease_token = ${lease.token}::uuid
    `;
  }
  return true;
}

export async function resumeEligiblePayments(db: Database, signal?: AbortSignal, allowMock = false) {
  let cursor: string | null = null;
  // Starting at the beginning after restart is safe. Each operation rechecks the saved receipt under the account lock.
  while (!signal?.aborted) {
    const batch: { id: string }[] = await db.$queryRaw`
      SELECT receipt.id FROM "PaymentReceipt" AS receipt
      JOIN "SubscriptionOrder" AS purchase ON purchase.id = receipt.order_id
      JOIN "UserAccount" AS account ON account.id = purchase.user_id
      WHERE receipt.delivery_state = 'waiting_for_unblock'
        AND (${allowMock}::boolean OR receipt.provider <> 'mock')
        AND account.status = 'active' AND account.blocked_at IS NULL AND account.deleted_at IS NULL
        AND (${cursor}::uuid IS NULL OR receipt.id > ${cursor}::uuid)
      ORDER BY receipt.id LIMIT ${batchSize}::integer
    `;
    if (!batch.length) return;
    for (const { id } of batch) {
      if (signal?.aborted) return;
      try { await resumeBlockedReceipt(db, id); }
      catch { console.error('Blocked payment recovery could not complete a receipt.'); }
    }
    if (batch.length < batchSize) return;
    cursor = batch[batch.length - 1].id;
  }
}

async function refundSweep(db: Database, verifier: RefundVerifier, signal: AbortSignal) {
  let cursor: string | undefined;
  while (!signal.aborted) {
    const receipts = await db.paymentReceipt.findMany({
      where: { provider: verifier.provider, merchant_scope: verifier.merchantScope, id: cursor ? { gt: cursor } : undefined },
      orderBy: { id: 'asc' }, take: batchSize, select: { id: true },
    });
    for (const receipt of receipts) {
      if (signal.aborted) return;
      try { await synchronizeReceiptRefunds(db, receipt.id, verifier); }
      catch { console.error('Financial refund verification could not complete.'); }
    }
    if (receipts.length < batchSize) return;
    cursor = receipts[receipts.length - 1].id;
  }
}

export async function runPaymentWorker(db: Database, gateway: PaymentGateway | undefined, signal: AbortSignal, pollMs: number, smsSender?: FinancialSmsSender) {
  async function reconcile() {
    while (!signal.aborted) {
      try {
        if (gateway && await reconcileNextPayment(db, gateway)) continue;
      } catch { console.error('Payment reconciliation iteration failed.'); }
      await pause(pollMs, undefined, { signal }).catch(() => {});
    }
  }
  async function resume() {
    while (!signal.aborted) {
      try { await expireIdleSubscriptionOrders(db); }
      catch { console.error('Subscription checkout expiry scan failed.'); }
      try { await resumeEligiblePayments(db, signal, gateway?.provider === 'mock'); }
      catch { console.error('Blocked payment recovery scan failed.'); }
      await pause(pollMs, undefined, { signal }).catch(() => {});
    }
  }
  async function sendSms(sender: FinancialSmsSender) {
    while (!signal.aborted) {
      try {
        if (await dispatchFinancialSms(db, sender)) continue;
      } catch { console.error('Financial SMS dispatch could not complete.'); }
      await pause(pollMs, undefined, { signal }).catch(() => {});
    }
  }
  async function refunds(verifier: RefundVerifier) {
    while (!signal.aborted) {
      try { await refundSweep(db, verifier, signal); }
      catch { console.error('Financial refund sweep could not complete.'); }
      await pause(30_000, undefined, { signal }).catch(() => {});
    }
  }
  await Promise.all([gateway ? reconcile() : undefined, resume(), smsSender ? sendSms(smsSender) : undefined,
    gateway?.verifyRefunds ? refunds({ provider: gateway.provider, merchantScope: gateway.merchantScope,
      verifyRefunds: gateway.verifyRefunds.bind(gateway) }) : undefined]);
}
