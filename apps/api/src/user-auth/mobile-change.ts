import { randomUUID } from 'node:crypto';
import { maxOtpAttempts, maxOtpSends, matchesOtp, otpCode, otpCooldown, otpDigest, otpLifetime, otpSendWindow } from '../otp-policy.ts';
import type { RegistrationDelivery } from '../registration/sms.ts';
import type { MobileChangeVerification } from './input.ts';
import { withUserLock, type Database, type Transaction, type UserSession } from './service.ts';

const purpose = 'mobile_change';

function withActiveSession<T>(
  db: Database, session: UserSession, operation: (tx: Transaction, mobile: string, now: Date) => Promise<T>,
) {
  return withUserLock(db, session.user_id, async (tx, account) => {
    if (!account?.eligible) return;
    // Lock in account-then-session order and check expiry after any wait for logout.
    const [active] = await tx.$queryRaw<{ now: Date }[]>`
      WITH locked_session AS MATERIALIZED (
        SELECT expires_at FROM "AuthSession"
        WHERE id = ${session.id}::uuid AND user_id = ${account.id}::uuid
          AND domain = 'user' AND admin_id IS NULL AND revoked_at IS NULL
        FOR SHARE
      )
      SELECT clock_timestamp() AS now FROM locked_session WHERE expires_at > clock_timestamp()
    `;
    if (active) return operation(tx, account.mobile_key, active.now);
  });
}

function nextSend(rows: { last_sent_at: Date | null }[]) {
  const latest = rows[0]?.last_sent_at?.getTime() ?? 0;
  const earliest = rows[maxOtpSends - 1]?.last_sent_at?.getTime();
  return Math.max(latest + otpCooldown, earliest === undefined ? 0 : earliest + otpSendWindow);
}

type Reservation =
  | { status: 'invalid' }
  | { status: 'limited'; retryAfter: number }
  | { status: 'reserved'; challengeId: string; code: string };

export async function startMobileChange(db: Database, delivery: RegistrationDelivery, session: UserSession, mobile: string) {
  const id = session.user_id;
  const reservation = await withActiveSession<Reservation>(db, session, async (tx, currentMobile) => {
    if (currentMobile === mobile) return { status: 'invalid' };

    // Serialize reservations for this SMS destination across accounts, as well as for this account.
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${`mobile_change:${mobile}`}, 0))`;
    const [{ now }] = await tx.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS now`;
    const window = { purpose, last_sent_at: { gt: new Date(now.getTime() - otpSendWindow) } };
    const order = { orderBy: { last_sent_at: 'desc' as const }, take: maxOtpSends };
    const recentAccount = await tx.authChallenge.findMany({
      where: { ...window, account_id: id }, ...order,
      select: { id: true, mobile_key: true, last_sent_at: true, code_digest: true },
    });
    const recentMobile = await tx.authChallenge.findMany({
      where: { ...window, mobile_key: mobile }, ...order, select: { last_sent_at: true },
    });
    const allowedAt = Math.max(nextSend(recentAccount), nextSend(recentMobile));
    if (allowedAt > now.getTime()) return { status: 'limited', retryAfter: Math.ceil((allowedAt - now.getTime()) / 1000) };

    const challengeId = randomUUID();
    let code: string;
    do {
      code = otpCode();
    } while (recentAccount.some(row =>
      matchesOtp(otpDigest(delivery.otpKey, purpose, row.id, id, row.mobile_key, code), row.code_digest)));
    await tx.authChallenge.updateMany({
      where: { account_id: id, purpose, consumed_at: null, revoked_at: null }, data: { revoked_at: now },
    });
    await tx.authChallenge.create({ data: {
      id: challengeId, account_id: id, mobile_key: mobile, purpose,
      code_digest: otpDigest(delivery.otpKey, purpose, challengeId, id, mobile, code),
      expires_at: new Date(now.getTime() + otpLifetime), last_sent_at: now,
      attempt_count: 0, resend_count: recentAccount.length,
    } });
    return { status: 'reserved', challengeId, code };
  });
  if (reservation?.status !== 'reserved') return reservation;

  const { challengeId, code } = reservation;
  try {
    await delivery.sender.send({ mobile, code, signal: AbortSignal.timeout(10_000) });
  } catch {
    await withUserLock(db, id, async (tx, current) => {
      if (!current) return;
      await tx.authChallenge.updateMany({
        where: { id: challengeId, account_id: id, purpose, consumed_at: null, revoked_at: null },
        data: { revoked_at: current.now },
      });
    });
    return { status: 'unavailable' } as const;
  }
  return { status: 'sent', challengeId } as const;
}

export async function verifyMobileChange(db: Database, key: Uint8Array, session: UserSession, input: MobileChangeVerification) {
  try {
    return await withActiveSession(db, session, async (tx, currentMobile, now) => {
      const id = session.user_id;
      const challenge = await tx.authChallenge.findFirst({
        where: { account_id: id, purpose },
        orderBy: [{ last_sent_at: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }],
      });
      if (!challenge || challenge.id !== input.challengeId || challenge.revoked_at || challenge.consumed_at
          || challenge.expires_at <= now || challenge.attempt_count >= maxOtpAttempts
          || currentMobile === challenge.mobile_key) return false;

      const digest = otpDigest(key, purpose, challenge.id, id, challenge.mobile_key, input.code);
      if (!matchesOtp(digest, challenge.code_digest)) {
        await tx.authChallenge.update({ where: { id: challenge.id }, data: { attempt_count: { increment: 1 } } });
        return false;
      }

      await tx.authChallenge.update({ where: { id: challenge.id }, data: { consumed_at: now } });
      await tx.userAccount.update({
        where: { id }, data: { mobile_key: challenge.mobile_key, mobile_verified_at: now },
      });
      return true;
    });
  } catch (error) {
    // The global unique index decides competing claims, including numbers reserved by deleted accounts.
    if (error instanceof Error && 'code' in error && error.code === 'P2002') return false;
    throw error;
  }
}
