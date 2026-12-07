import type { AdminSession } from '../admin-auth/service.js';
import { pauseSubscriptionPeriods, resumeSubscriptionPeriods } from '../subscription-periods/service.js';
import { withUserLock, type Database } from '../user-auth/service.js';

export function setUserBlocked(db: Database, adminSession: AdminSession, userId: string, blocked: boolean) {
  return changeUserStatus(db, adminSession, userId, blocked ? 'blocked' : 'active');
}

export function deleteUserAccount(db: Database, adminSession: AdminSession, userId: string) {
  return changeUserStatus(db, adminSession, userId, 'deleted');
}

function changeUserStatus(db: Database, adminSession: AdminSession, userId: string, status: 'active' | 'blocked' | 'deleted') {
  return withUserLock(db, userId, async (tx, current) => {
    // Check again after waiting for the same account lock used by user session issuance.
    const [activeAdminSession] = await tx.$queryRaw<{ now: Date; now_exact: string; now_us: bigint }[]>`
      WITH locked_session AS MATERIALIZED (
        SELECT expires_at FROM "AuthSession"
        WHERE id = ${adminSession.id}::uuid AND admin_id = ${adminSession.admin_id}::uuid
          AND domain = 'admin' AND user_id IS NULL AND revoked_at IS NULL
        FOR SHARE
      ), reference AS MATERIALIZED (
        SELECT expires_at, clock_timestamp() AS instant FROM locked_session
      )
      SELECT instant AS now, instant::text AS now_exact, (extract(epoch FROM instant) * 1000000)::bigint AS now_us
      FROM reference WHERE expires_at > instant
    `;
    if (!activeAdminSession) return 'unauthorized';
    if (!current) return 'missing';
    if (current.status === 'deleted') return 'conflict';

    const { now, now_exact, now_us } = activeAdminSession;
    if (current.status !== status) {
      if (status === 'blocked') {
        await tx.$executeRaw`
          UPDATE "UserAccount" SET status = 'blocked', blocked_at = ${now_exact}::timestamptz
          WHERE id = ${userId}::uuid
        `;
        await pauseSubscriptionPeriods(tx, userId, now_us);
        await tx.$executeRaw`
          UPDATE "SubscriptionOrder"
          SET nonpayable_at = ${now_exact}::timestamptz, nonpayable_reason = 'account_blocked'
          WHERE user_id = ${userId}::uuid AND status = 'pending' AND nonpayable_at IS NULL
        `;
      } else {
        await tx.userAccount.update({
          where: { id: userId },
          data: status === 'deleted' ? { status, deleted_at: now } : { status, blocked_at: null },
        });
        if (status === 'active') await resumeSubscriptionPeriods(tx, userId, now_us);
      }
    }
    if (status !== 'active') {
      await tx.authSession.updateMany({
        where: { user_id: userId, domain: 'user', revoked_at: null, expires_at: { gt: now } },
        data: { revoked_at: now },
      });
    }
    return 'updated';
  });
}
