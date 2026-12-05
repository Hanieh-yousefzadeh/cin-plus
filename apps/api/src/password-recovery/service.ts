import { randomUUID } from 'node:crypto';
import { hashPassword } from '../password.js';
import { createSessionToken, tokenDigest } from '../session-token.js';
import { withUserLock, type Database } from '../user-auth/service.js';

export interface RecoveryDelivery {
  checkCaptcha(token: string, signal: AbortSignal): Promise<boolean>;
  send(message: { email: string; token: string; signal: AbortSignal }): Promise<void>;
}

export type RecoveryIdentity = { username_key: string } | { registered_email_key: string };

const lifetime = 30 * 60_000;
const cooldown = 60_000;
const maximumRequests = 3;

export async function reservePasswordReset(db: Database, delivery: RecoveryDelivery, identity: RecoveryIdentity) {
  const owner = await db.userAccount.findUnique({ where: identity, select: { id: true } });
  if (!owner) return;
  const reset = await withUserLock(db, owner.id, async (tx, current) => {
    if (!current?.eligible || ('username_key' in identity
      ? current.username_key !== identity.username_key
      : current.registered_email_key !== identity.registered_email_key)) return;

    const { now, registered_email_key: email } = current;
    const recent = await tx.passwordResetToken.findMany({
      where: { account_id: owner.id, created_at: { gt: new Date(now.getTime() - lifetime) } },
      orderBy: { created_at: 'desc' }, take: maximumRequests, select: { created_at: true },
    });
    if (recent.length >= maximumRequests
        || (recent[0] && now.getTime() - recent[0].created_at.getTime() < cooldown)) return;

    await tx.passwordResetToken.updateMany({
      where: { account_id: owner.id, consumed_at: null, revoked_at: null }, data: { revoked_at: now },
    });
    const id = randomUUID();
    const token = createSessionToken();
    await tx.passwordResetToken.create({ data: {
      id, account_id: owner.id, email_key: email, token_digest: Uint8Array.from(tokenDigest(token)),
      created_at: now, expires_at: new Date(now.getTime() + lifetime),
    } });
    return { id, email, token };
  });
  if (!reset) return;

  return async () => {
    try {
      await delivery.send({ email: reset.email, token: reset.token, signal: AbortSignal.timeout(10_000) });
    } catch {
      await withUserLock(db, owner.id, async (tx, current) => {
        if (!current) return;
        await tx.passwordResetToken.updateMany({
          where: { id: reset.id, consumed_at: null, revoked_at: null }, data: { revoked_at: current.now },
        });
      });
    }
  };
}

export async function resetPassword(db: Database, token: string, password: string) {
  const digest = Uint8Array.from(tokenDigest(token));
  const lookup = await db.passwordResetToken.findUnique({
    where: { token_digest: digest }, select: { id: true, account_id: true, consumed_at: true, revoked_at: true },
  });
  if (!lookup || lookup.consumed_at || lookup.revoked_at) return false;

  const passwordHash = await hashPassword(password);
  return withUserLock(db, lookup.account_id, async (tx, current) => {
    if (!current?.eligible) return false;
    const result = await tx.passwordResetToken.updateMany({
      where: {
        id: lookup.id, account_id: current.id, email_key: current.registered_email_key,
        consumed_at: null, revoked_at: null, expires_at: { gt: current.now },
      },
      data: { consumed_at: current.now },
    });
    if (result.count !== 1) return false;
    await tx.userAccount.update({ where: { id: current.id }, data: { password_hash: passwordHash } });
    await tx.authSession.updateMany({
      where: { domain: 'user', user_id: current.id, revoked_at: null }, data: { revoked_at: current.now },
    });
    await tx.passwordResetToken.updateMany({
      where: { account_id: current.id, consumed_at: null, revoked_at: null }, data: { revoked_at: current.now },
    });
    await tx.authChallenge.updateMany({
      where: { purpose: 'login', account_id: current.id, consumed_at: null, revoked_at: null },
      data: { revoked_at: current.now },
    });
    return true;
  });
}
