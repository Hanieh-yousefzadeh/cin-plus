import { randomUUID } from 'node:crypto';
import type { FinancialSms, FinancialSmsEvent } from '../generated/prisma/client.ts';
import type { Database, Transaction } from '../user-auth/service.ts';
import { callGateway } from '../subscription-payments/gateway.ts';

export interface FinancialSmsSender {
  // The selected provider must deduplicate this key across retries, including lost acknowledgments.
  send(input: { mobile: string; message: string; idempotencyKey: string; signal: AbortSignal }): Promise<void>;
}

export async function enqueueFinancialSms(
  tx: Transaction, receiptId: string, event: FinancialSmsEvent, message: string, periodId?: string,
) {
  // Financial callers hold the order owner's account lock in this transaction.
  const { attempt: { order: { user } } } = await tx.paymentReceipt.findUniqueOrThrow({
    where: { id: receiptId },
    select: { attempt: { select: { order: { select: { user: { select: { mobile_key: true } } } } } } },
  });
  await tx.financialSms.createMany({ data: {
    id: randomUUID(), receipt_id: receiptId, event, period_id: periodId, message, destination_mobile: user.mobile_key,
  }, skipDuplicates: true });
}

export async function dispatchFinancialSms(db: Database, sender: FinancialSmsSender) {
  const token = randomUUID();
  const [job] = await db.$queryRaw<FinancialSms[]>`
    WITH candidate AS (
      SELECT id FROM "FinancialSms" WHERE sent_at IS NULL AND skipped_at IS NULL AND destination_mobile IS NOT NULL
        AND next_attempt_at <= clock_timestamp() AND (lease_until IS NULL OR lease_until <= clock_timestamp())
      ORDER BY next_attempt_at, id LIMIT 1 FOR UPDATE SKIP LOCKED
    )
    UPDATE "FinancialSms" AS sms SET lease_token = ${token}::uuid, lease_until = clock_timestamp() + interval '30 seconds'
    FROM candidate WHERE sms.id = candidate.id RETURNING sms.*
  `;
  if (!job) return false;
  const [eligibility] = await db.$queryRaw<{ deleted: boolean; blocked: boolean; active: boolean }[]>`
    SELECT account.deleted_at IS NOT NULL AS deleted, account.blocked_at IS NOT NULL AS blocked,
      COALESCE(period.revoked_at IS NULL AND period.starts_at <= clock_timestamp()
        AND period.ends_at > clock_timestamp(), false) AS active
    FROM "PaymentReceipt" AS receipt
    JOIN "SubscriptionOrder" AS purchase ON purchase.id = receipt.order_id
    JOIN "UserAccount" AS account ON account.id = purchase.user_id
    LEFT JOIN "SubscriptionPeriod" AS period ON period.id = ${job.period_id}::uuid
    WHERE receipt.id = ${job.receipt_id}::uuid
  `;
  const skipped = eligibility.deleted || (!eligibility.blocked && job.period_id !== null && !eligibility.active);
  const destination = job.destination_mobile;
  const sent = !skipped && !eligibility.blocked && destination !== null && await callGateway(async signal => {
    await sender.send({ mobile: destination, message: job.message, idempotencyKey: job.id, signal });
    return true;
  }) === true;
  await db.$executeRaw`
    UPDATE "FinancialSms"
    SET lease_token = NULL, lease_until = NULL,
      sent_at = CASE WHEN ${sent} THEN clock_timestamp() ELSE NULL END,
      skipped_at = CASE WHEN ${skipped} THEN clock_timestamp() ELSE NULL END,
      next_attempt_at = clock_timestamp() + interval '30 seconds'
    WHERE id = ${job.id}::uuid AND lease_token = ${token}::uuid
  `;
  return true;
}
