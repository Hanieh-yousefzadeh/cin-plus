import type { AdminSession } from '../admin-auth/service.js';
import { withUserLock, type Database } from '../user-auth/service.js';

export function setUserBlocked(db: Database, adminSession: AdminSession, userId: string, blocked: boolean) {
  return withUserLock(db, userId, async (tx, current) => {
    // Check again after waiting for the same account lock used by user session issuance.
    const [activeAdminSession] = await tx.$queryRaw<{ now: Date }[]>`
      WITH locked_session AS MATERIALIZED (
        SELECT expires_at FROM "AuthSession"
        WHERE id = ${adminSession.id}::uuid AND admin_id = ${adminSession.admin_id}::uuid
          AND domain = 'admin' AND user_id IS NULL AND revoked_at IS NULL
        FOR SHARE
      )
      SELECT clock_timestamp() AS now FROM locked_session WHERE expires_at > clock_timestamp()
    `;
    if (!activeAdminSession) return 'unauthorized';
    if (!current) return 'missing';
    if (current.status === 'deleted') return 'conflict';

    const { now } = activeAdminSession;
    const status = blocked ? 'blocked' : 'active';
    if (current.status !== status) {
      await tx.userAccount.update({
        where: { id: userId },
        data: { status, blocked_at: blocked ? now : null },
      });
    }
    if (blocked) {
      await tx.authSession.updateMany({
        where: { user_id: userId, domain: 'user', revoked_at: null, expires_at: { gt: now } },
        data: { revoked_at: now },
      });
    }
    return 'updated';
  });
}
