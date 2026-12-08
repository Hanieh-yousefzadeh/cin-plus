import { createHash } from 'node:crypto';
import type { AdminSession } from '../admin-auth/service.js';
import { CatalogError } from '../catalog/input.js';
import type { ManualSubscriptionOperation } from '../generated/prisma/client.js';
import { withUserLock, type Database } from '../user-auth/service.js';
import type { CalendarDuration } from './calendar.js';
import { appendManualPeriodLocked } from './service.js';

export function grantManualSubscription(
  db: Database, admin: AdminSession, userId: string, operation: ManualSubscriptionOperation,
  input: { duration: CalendarDuration; reason: string; key: string; ticketId?: string },
) {
  const { duration, reason, key, ticketId } = input;
  const digest = createHash('sha256').update(JSON.stringify([userId, operation, duration.value, duration.unit, reason, ticketId ?? null])).digest();
  return withUserLock(db, userId, async (tx, account) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'manual-subscription:' + admin.admin_id + ':' + key}, 0))`;
    // Check the admin session after both locks, like the account status operations.
    const [authorized] = await tx.$queryRaw<{ now_us: bigint }[]>`
      WITH locked_session AS MATERIALIZED (
        SELECT expires_at FROM "AuthSession"
        WHERE id = ${admin.id}::uuid AND admin_id = ${admin.admin_id}::uuid
          AND domain = 'admin' AND user_id IS NULL AND revoked_at IS NULL FOR SHARE
      ), reference AS MATERIALIZED (
        SELECT expires_at, clock_timestamp() AS instant FROM locked_session
      )
      SELECT (extract(epoch FROM instant) * 1000000)::bigint AS now_us
      FROM reference WHERE expires_at > instant
    `;
    if (!authorized) throw new CatalogError(401, 'Authentication failed.');
    if (!account) throw new CatalogError(404, 'User account not found.');
    if (account.status === 'deleted') throw new CatalogError(409, 'User account is deleted.');

    const previous = await tx.manualSubscriptionAction.findUnique({
      where: { admin_id_request_key: { admin_id: admin.admin_id, request_key: key } },
    });
    if (previous) {
      if (!digest.equals(previous.request_digest)) throw new CatalogError(409, 'Idempotency-Key was already used for another manual subscription action.');
      return { created: false, body: previous.result };
    }

    if (ticketId && !await tx.supportConversation.findFirst({
      where: { id: ticketId, owner_user_id: userId }, select: { id: true },
    })) throw new CatalogError(409, 'Support ticket does not belong to this account.');

    const period = await appendManualPeriodLocked(tx, { ...account, now_us: authorized.now_us }, duration);
    if (period.status === 'duration_out_of_range') throw new CatalogError(400, 'Subscription duration is out of range.');
    if (period.status !== 'appended') throw new CatalogError(409, 'Subscription timeline is not ready.');
    const body = { periodId: period.id, userId, operation, duration, startsAt: period.startsAt, endsAt: period.endsAt };
    await tx.manualSubscriptionAction.create({ data: {
      period_id: period.id, admin_id: admin.admin_id, operation, reason, ticket_id: ticketId,
      result: body, request_key: key, request_digest: digest,
    } });
    return { created: true, body };
  });
}
