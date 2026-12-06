import { hashPassword, verifyPassword } from '../password.js';
import type { PasswordChangeInput } from './input.js';
import { withUserLock, type Database, type UserSession } from './service.js';

export async function changeUserPassword(db: Database, session: UserSession, input: PasswordChangeInput): Promise<boolean> {
  const owner = await db.userAccount.findUnique({ where: { id: session.user_id }, select: { password_hash: true } });
  if (!owner || !await verifyPassword(owner.password_hash, input.currentPassword)) return false;
  const passwordHash = await hashPassword(input.newPassword);

  return withUserLock(db, session.user_id, async (tx, current) => {
    if (!current?.eligible || current.password_hash !== owner.password_hash) return false;

    // Lock the session after the account so logout and password changes have an unambiguous order.
    const [activeSession] = await tx.$queryRaw<{ now: Date }[]>`
      WITH locked_session AS MATERIALIZED (
        SELECT expires_at FROM "AuthSession"
        WHERE id = ${session.id}::uuid AND user_id = ${current.id}::uuid
          AND domain = 'user' AND admin_id IS NULL AND revoked_at IS NULL
        FOR UPDATE
      )
      SELECT clock_timestamp() AS now FROM locked_session WHERE expires_at > clock_timestamp()
    `;
    if (!activeSession) return false;

    const { now } = activeSession;
    const pending = { account_id: current.id, consumed_at: null, revoked_at: null, expires_at: { gt: now } };
    await tx.userAccount.update({ where: { id: current.id }, data: { password_hash: passwordHash } });
    await tx.authSession.updateMany({
      where: { user_id: current.id, domain: 'user', revoked_at: null }, data: { revoked_at: now },
    });
    await tx.passwordResetToken.updateMany({ where: pending, data: { revoked_at: now } });
    await tx.authChallenge.updateMany({ where: { ...pending, purpose: 'login' }, data: { revoked_at: now } });
    return true;
  });
}
