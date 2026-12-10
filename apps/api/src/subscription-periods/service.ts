import { randomUUID } from 'node:crypto';
import type { SubscriptionPlanTerm } from '../generated/prisma/client.ts';
import { withUserLock, type Database, type Transaction } from '../user-auth/service.ts';
import { calendarEndUs, timestampFromUs, type CalendarDuration } from './calendar.ts';

const purchasedTerms: Record<SubscriptionPlanTerm, CalendarDuration> = {
  one_month: { value: 1, unit: 'month' },
  three_months: { value: 3, unit: 'month' },
  one_year: { value: 1, unit: 'year' },
};

async function timelineTail(tx: Transaction, userId: string, asOf: bigint) {
  const [tail] = await tx.$queryRaw<{ position: bigint; ends_us: bigint; unscheduled: boolean }[]>`
    SELECT COALESCE(MAX(queue_position), 0)::bigint + 1 AS position,
      GREATEST(${asOf}::bigint, (extract(epoch FROM MAX(ends_at) FILTER (WHERE revoked_at IS NULL)) * 1000000)::bigint) AS ends_us,
      COALESCE(bool_or(ends_at IS NULL) FILTER (WHERE revoked_at IS NULL), false) AS unscheduled
    FROM "SubscriptionPeriod" WHERE user_id = ${userId}::uuid
  `;
  return tail;
}

// Keep this check in the transaction that makes the purchase decision.
export async function purchasedQueueCapacity(tx: Transaction, userId: string, asOf: bigint) {
  await tx.$queryRaw`SELECT id FROM "UserAccount" WHERE id = ${userId}::uuid FOR UPDATE`;
  const [capacity] = await tx.$queryRaw<{ full: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM "SubscriptionPeriod"
      WHERE user_id = ${userId}::uuid AND revoked_at IS NULL AND origin = 'purchased' AND first_started_at IS NULL
        AND (starts_at IS NULL OR starts_at > ${timestampFromUs(asOf)}::timestamptz)
    ) AS full
  `;
  return capacity.full ? 'queue_full' as const : 'available' as const;
}

// The future delivery caller must already hold the account lock, verify account and payment
// eligibility, and use the returned slot inside that transaction.
export async function planPurchasedPeriod(tx: Transaction, userId: string, asOf: bigint, term: SubscriptionPlanTerm) {
  const capacity = await purchasedQueueCapacity(tx, userId, asOf);
  const account = await tx.userAccount.findUnique({ where: { id: userId }, select: {
    status: true, blocked_at: true, deleted_at: true,
  } });
  if (!account || account.status !== 'active' || account.blocked_at || account.deleted_at) {
    return { status: 'ineligible' } as const;
  }
  if (capacity === 'queue_full') return { status: 'queue_full' } as const;
  const tail = await timelineTail(tx, userId, asOf);
  if (tail.unscheduled) return { status: 'timeline_unset' } as const;
  const duration = purchasedTerms[term];
  return {
    status: 'scheduled', position: tail.position, duration,
    startsAt: timestampFromUs(tail.ends_us), endsAt: timestampFromUs(calendarEndUs(tail.ends_us, duration)),
  } as const;
}

// Internal scheduling for an already authorized manual grant.
export function appendManualPeriod(db: Database, userId: string, duration: CalendarDuration) {
  return withUserLock(db, userId, (tx, account) => appendManualPeriodLocked(tx, account, duration));
}

// The caller holds the account row lock until the period and any audit row commit.
export async function appendManualPeriodLocked(
  tx: Transaction, account: { id: string; status: string; eligible: boolean; now_us: bigint } | undefined,
  duration: CalendarDuration,
) {
  if (!account || account.status === 'deleted') return { status: 'ineligible' } as const;
  const tail = await timelineTail(tx, account.id, account.now_us);
  if (account.eligible && tail.unscheduled) return { status: 'timeline_unset' } as const;
  const startsAt = account.eligible ? timestampFromUs(tail.ends_us) : null;
  let endsAt: string | null = null;
  try {
    let projectedStart = tail.ends_us;
    if (tail.unscheduled) {
      for (const prior of await unscheduledPeriods(tx, account.id)) {
        projectedStart = pendingPeriodEnd(projectedStart, prior);
      }
    }
    const projectedEnd = timestampFromUs(calendarEndUs(projectedStart, duration));
    if (!/^\d{4}-/.test(projectedEnd)) return { status: 'duration_out_of_range' } as const;
    if (account.eligible) endsAt = projectedEnd;
  } catch (error) {
    if (error instanceof RangeError) return { status: 'duration_out_of_range' } as const;
    throw error;
  }
  const id = randomUUID();
  await tx.$executeRaw`
    INSERT INTO "SubscriptionPeriod" (id, user_id, origin, starts_at, ends_at, admin_approved_at,
      duration_value, duration_unit, queue_position)
    VALUES (${id}::uuid, ${account.id}::uuid, 'manual', ${startsAt}::timestamptz, ${endsAt}::timestamptz,
      ${timestampFromUs(account.now_us)}::timestamptz, ${duration.value}::integer, ${duration.unit}::"SubscriptionDurationUnit", ${tail.position})
  `;
  return { status: 'appended', id, position: tail.position, startsAt, endsAt } as const;
}

// Both transitions run inside the administrator's existing account-locked transaction.
export async function pauseSubscriptionPeriods(tx: Transaction, userId: string, asOf: bigint) {
  const instant = timestampFromUs(asOf);
  await tx.$executeRaw`
    UPDATE "SubscriptionPeriod"
    SET first_started_at = CASE WHEN starts_at <= ${instant}::timestamptz
          THEN COALESCE(first_started_at, starts_at) ELSE first_started_at END,
        paused_remaining_us = CASE WHEN starts_at <= ${instant}::timestamptz
          THEN (extract(epoch FROM ends_at - ${instant}::timestamptz) * 1000000)::bigint ELSE NULL END,
        starts_at = NULL, ends_at = NULL
    WHERE user_id = ${userId}::uuid AND revoked_at IS NULL AND ends_at > ${instant}::timestamptz
  `;
}

type UnscheduledPeriod = {
  id: string;
  duration_value: number;
  duration_unit: CalendarDuration['unit'];
  paused_remaining_us: bigint | null;
};

function unscheduledPeriods(tx: Transaction, userId: string) {
  return tx.$queryRaw<UnscheduledPeriod[]>`
    SELECT id, duration_value, duration_unit, paused_remaining_us
    FROM "SubscriptionPeriod"
    WHERE user_id = ${userId}::uuid AND revoked_at IS NULL AND starts_at IS NULL
    ORDER BY queue_position
  `;
}

function pendingPeriodEnd(start: bigint, period: UnscheduledPeriod) {
  return period.paused_remaining_us === null
    ? calendarEndUs(start, { value: period.duration_value, unit: period.duration_unit })
    : start + period.paused_remaining_us;
}

export async function resumeSubscriptionPeriods(tx: Transaction, userId: string, asOf: bigint) {
  const periods = await unscheduledPeriods(tx, userId);
  if (!periods.length) return;
  const tail = await timelineTail(tx, userId, asOf);
  let start = tail.ends_us;
  for (const period of periods) {
    const end = pendingPeriodEnd(start, period);
    await tx.$executeRaw`
      UPDATE "SubscriptionPeriod"
      SET starts_at = ${timestampFromUs(start)}::timestamptz, ends_at = ${timestampFromUs(end)}::timestamptz,
          paused_remaining_us = NULL
      WHERE id = ${period.id}::uuid
    `;
    start = end;
  }
}

// Eligibility for consumers of the subscription ledger. A refunded period is retained for history only.
export async function hasActiveSubscription(tx: Pick<Transaction, '$queryRaw'>, userId: string, asOf: bigint) {
  return await activeSubscriptionEnd(tx, userId, asOf) !== null;
}

export async function activeSubscriptionEnd(tx: Pick<Transaction, '$queryRaw'>, userId: string, asOf: bigint) {
  const instant = timestampFromUs(asOf);
  const [result] = await tx.$queryRaw<{ end_us: bigint | null }[]>`
      SELECT (extract(epoch FROM max(period.ends_at)) * 1000000)::bigint AS end_us
      FROM "SubscriptionPeriod" AS period JOIN "UserAccount" AS account ON account.id = period.user_id
      WHERE period.user_id = ${userId}::uuid AND account.status = 'active'
        AND account.blocked_at IS NULL AND account.deleted_at IS NULL AND period.revoked_at IS NULL
        AND period.starts_at <= ${instant}::timestamptz AND period.ends_at > ${instant}::timestamptz
  `;
  return result.end_us;
}
