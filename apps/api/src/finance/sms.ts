import { randomUUID } from 'node:crypto';
import type { FinancialSms, FinancialSmsEvent } from '../generated/prisma/client.js';
import type { Database, Transaction } from '../user-auth/service.js';
import { callGateway } from '../subscription-payments/gateway.js';

export interface FinancialSmsSender {
  // The selected provider must deduplicate this key across retries, including lost acknowledgments.
  send(input: { mobile: string; message: string; idempotencyKey: string; signal: AbortSignal }): Promise<void>;
}

export async function enqueueFinancialSms(
  tx: Transaction, receiptId: string, event: FinancialSmsEvent, message: string, periodId?: string,
) {
  await tx.financialSms.createMany({ data: {
    id: randomUUID(), receipt_id: receiptId, event, period_id: periodId, message,
  }, skipDuplicates: true });
}

export async function dispatchFinancialSms(db: Database, sender: FinancialSmsSender) {
  const token = randomUUID();
  const [job] = await db.$queryRaw<FinancialSms[]>`
    WITH candidate AS (
      SELECT id FROM "FinancialSms" WHERE sent_at IS NULL AND skipped_at IS NULL
        AND next_attempt_at <= clock_timestamp() AND (lease_until IS NULL OR lease_until <= clock_timestamp())
      ORDER BY next_attempt_at, id LIMIT 1 FOR UPDATE SKIP LOCKED
    )
    UPDATE "FinancialSms" AS sms SET lease_token = ${token}::uuid, lease_until = clock_timestamp() + interval '30 seconds'
    FROM candidate WHERE sms.id = candidate.id RETURNING sms.*
  `;
  if (!job) return false;
  const target = await db.paymentReceipt.findUniqueOrThrow({ where: { id: job.receipt_id },
    select: { attempt: { select: { order: { select: { user: { select: { mobile_key: true, deleted_at: true } } } } } } } });
  const user = target.attempt.order.user;
  const [active] = job.period_id ? await db.$queryRaw<{ active: boolean }[]>`
    SELECT (period.revoked_at IS NULL AND account.status = 'active' AND account.blocked_at IS NULL
      AND period.starts_at <= clock_timestamp() AND period.ends_at > clock_timestamp()) AS active
    FROM "SubscriptionPeriod" AS period JOIN "UserAccount" AS account ON account.id = period.user_id
    WHERE period.id = ${job.period_id}::uuid
  ` : [];
  const skipped = user.deleted_at !== null || (job.period_id !== null && active?.active !== true);
  const sent = !skipped && await callGateway(async signal => {
    await sender.send({ mobile: user.mobile_key, message: job.message, idempotencyKey: job.id, signal });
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
