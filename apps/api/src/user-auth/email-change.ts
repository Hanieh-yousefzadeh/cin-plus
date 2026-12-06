import { randomUUID } from 'node:crypto';
import { verifyPassword } from '../password.js';
import { createSessionToken, tokenDigest } from '../session-token.js';
import type { EmailChangeInput } from './input.js';
import { withUserLock, type Database, type Transaction, type UserSession } from './service.js';

export interface EmailChangeDelivery {
  verificationPage: URL;
  send(message: { email: string; verificationLink: string; signal: AbortSignal }): Promise<void>;
}

const lifetime = 30 * 60_000;
const cooldown = 60_000;
const sendWindow = 15 * 60_000;
const maxSends = 3;

function verificationDigest(token: string, passwordHash: string) {
  // Credentials changed since issuance make a pending token unusable with a new session.
  return Uint8Array.from(tokenDigest(JSON.stringify(['email_change', passwordHash, token])));
}

async function lockSession(tx: Transaction, session: UserSession) {
  // Use the account-then-session lock order and check expiry after waiting for logout.
  const [active] = await tx.$queryRaw<{ now: Date }[]>`
    WITH locked_session AS MATERIALIZED (
      SELECT expires_at FROM "AuthSession"
      WHERE id = ${session.id}::uuid AND user_id = ${session.user_id}::uuid
        AND domain = 'user' AND admin_id IS NULL AND revoked_at IS NULL
      FOR SHARE
    )
    SELECT clock_timestamp() AS now FROM locked_session WHERE expires_at > clock_timestamp()
  `;
  return active?.now;
}

export async function startEmailChange(db: Database, delivery: EmailChangeDelivery, session: UserSession, input: EmailChangeInput) {
  const id = session.user_id;
  const owner = await db.userAccount.findUnique({ where: { id }, select: { password_hash: true } });
  if (!owner || !await verifyPassword(owner.password_hash, input.currentPassword)) {
    return { status: 'unauthorized' } as const;
  }
  const link = new URL(delivery.verificationPage);
  if (link.protocol !== 'https:' || link.username || link.password) throw new Error('Invalid email verification page.');

  const reservation = await withUserLock(db, id, async (tx, current) => {
    if (!current?.eligible || current.password_hash !== owner.password_hash) return { status: 'unauthorized' } as const;
    const now = await lockSession(tx, session);
    if (!now) return { status: 'unauthorized' } as const;
    if (input.email === current.registered_email_key) return { status: 'invalid' } as const;

    const recent = await tx.emailVerificationToken.findMany({
      where: { account_id: id, created_at: { gt: new Date(now.getTime() - sendWindow) } },
      orderBy: { created_at: 'desc' }, take: maxSends, select: { created_at: true },
    });
    const latest = recent[0]?.created_at.getTime() ?? 0;
    const earliest = recent[maxSends - 1]?.created_at.getTime();
    const allowedAt = Math.max(latest + cooldown, earliest === undefined ? 0 : earliest + sendWindow);
    if (allowedAt > now.getTime()) {
      return { status: 'limited', retryAfter: Math.ceil((allowedAt - now.getTime()) / 1000) } as const;
    }

    await tx.emailVerificationToken.updateMany({
      where: { account_id: id, consumed_at: null, revoked_at: null }, data: { revoked_at: now },
    });
    const token = createSessionToken();
    const tokenId = randomUUID();
    await tx.emailVerificationToken.create({ data: {
      id: tokenId, account_id: id, email_key: input.email, token_digest: verificationDigest(token, current.password_hash),
      created_at: now, expires_at: new Date(now.getTime() + lifetime),
    } });
    await tx.userAccount.update({ where: { id }, data: { pending_email_key: input.email } });
    return { status: 'reserved', tokenId, token } as const;
  });
  if (reservation.status !== 'reserved') return reservation;

  link.hash = new URLSearchParams({ token: reservation.token }).toString();
  try {
    await delivery.send({ email: input.email, verificationLink: link.href, signal: AbortSignal.timeout(10_000) });
  } catch {
    // A provider error can follow delivery. Revoke this token and retain the send reservation.
    await withUserLock(db, id, async (tx, current) => {
      if (!current) return;
      await tx.emailVerificationToken.updateMany({
        where: { id: reservation.tokenId, account_id: id, consumed_at: null, revoked_at: null },
        data: { revoked_at: current.now },
      });
    });
    return { status: 'unavailable' } as const;
  }
  return { status: 'sent' } as const;
}

export async function verifyEmailChange(db: Database, session: UserSession, token: string) {
  const id = session.user_id;
  try {
    return await withUserLock(db, id, async (tx, current) => {
      if (!current?.eligible) return false;
      const now = await lockSession(tx, session);
      if (!now) return false;
      const row = await tx.emailVerificationToken.findUnique({
        where: { token_digest: verificationDigest(token, current.password_hash) },
      });
      if (!row || row.account_id !== id || row.consumed_at || row.revoked_at || row.expires_at <= now) return false;

      const updated = await tx.userAccount.updateMany({
        where: { id, pending_email_key: row.email_key },
        data: { registered_email_key: row.email_key, verified_email_key: row.email_key, pending_email_key: null },
      });
      if (updated.count !== 1) return false;
      await tx.emailVerificationToken.update({ where: { id: row.id }, data: { consumed_at: now } });
      // Prevent an old recovery link from becoming usable again if the address is later restored.
      await tx.passwordResetToken.updateMany({
        where: { account_id: id, consumed_at: null, revoked_at: null }, data: { revoked_at: now },
      });
      return true;
    });
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'P2002') return false;
    throw error;
  }
}
