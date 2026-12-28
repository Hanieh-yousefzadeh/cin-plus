import { randomUUID } from 'node:crypto';
import type { AuthConfig } from '../auth-config.ts';
import { maxOtpAttempts, maxOtpSends, matchesOtp, otpCode, otpCooldown, otpDigest, otpLifetime, otpSendWindow } from '../otp-policy.ts';
import type { RegistrationDelivery } from '../registration/sms.ts';
import type { LoginOtpIdentity } from './input.ts';
import { finishUserLogin, recordUnknownAttempt, withUserLock, type Database } from './service.ts';

const purpose = 'login';

function lookup(identity: LoginOtpIdentity) {
  return 'mobileKey' in identity ? { mobile_key: identity.mobileKey }
    : { username_key: identity.usernameKey, registered_email_key: identity.emailKey };
}

function matchesIdentity(current: { mobile_key: string; username_key: string; registered_email_key: string }, identity: LoginOtpIdentity) {
  return 'mobileKey' in identity ? current.mobile_key === identity.mobileKey
    : current.username_key === identity.usernameKey && current.registered_email_key === identity.emailKey;
}

export async function reserveLoginOtp(db: Database, delivery: RegistrationDelivery, identity: LoginOtpIdentity) {
  const user = await db.userAccount.findUnique({
    where: lookup(identity), select: { id: true },
  });
  if (!user) return;
  const challenge = await withUserLock(db, user.id, async (tx, current) => {
    if (!current?.eligible || current.locked || !matchesIdentity(current, identity)
        || current.mobile_verified_at > current.now) return;

    const { id, mobile_key: mobile, now } = current;
    const recent = await tx.authChallenge.findMany({
      where: { account_id: id, purpose, last_sent_at: { gt: new Date(now.getTime() - otpSendWindow) } },
      orderBy: { last_sent_at: 'desc' }, take: maxOtpSends,
    });
    const previous = recent[0];
    if (recent.length >= maxOtpSends || (previous?.last_sent_at
        && now.getTime() - previous.last_sent_at.getTime() < otpCooldown)) return;

    const challengeId = randomUUID();
    let code: string;
    do {
      code = otpCode();
    } while (recent.some(row => matchesOtp(otpDigest(delivery.otpKey, purpose, row.id, id, row.mobile_key, code), row.code_digest)));

    await tx.authChallenge.updateMany({
      where: { account_id: id, purpose, consumed_at: null, revoked_at: null }, data: { revoked_at: now },
    });
    await tx.authChallenge.create({ data: {
      id: challengeId, account_id: id, mobile_key: mobile, purpose,
      code_digest: otpDigest(delivery.otpKey, purpose, challengeId, id, mobile, code),
      expires_at: new Date(now.getTime() + otpLifetime), attempt_count: 0,
      resend_count: recent.length, last_sent_at: now,
    } });
    return { id: challengeId, mobile, code };
  });
  if (!challenge) return;

  return async () => {
    const dispatch = await withUserLock(db, user.id, async (tx, current) => {
      if (!current) return;
      const row = await tx.authChallenge.findUnique({ where: { id: challenge.id } });
      if (!row || row.revoked_at || row.consumed_at || row.expires_at <= current.now) return;
      if (!current.eligible || current.locked || current.mobile_key !== challenge.mobile
          || !matchesIdentity(current, identity)) {
        await tx.authChallenge.update({ where: { id: row.id }, data: { revoked_at: current.now } });
        return;
      }
      // Start dispatch while the account is still eligible, then release its lock
      // without waiting for the provider's network response.
      return { completed: (async () => {
        try {
          await delivery.sender.send({ mobile: challenge.mobile, code: challenge.code, signal: AbortSignal.timeout(10_000) });
          return true;
        } catch {
          return false;
        }
      })() };
    });
    if (dispatch && !await dispatch.completed) {
      await withUserLock(db, user.id, async (tx, current) => {
        if (!current) return;
        await tx.authChallenge.updateMany({
          where: { id: challenge.id, consumed_at: null, revoked_at: null }, data: { revoked_at: current.now },
        });
      });
    }
  };
}

export async function verifyLoginOtp(
  db: Database, key: Uint8Array, config: AuthConfig, identity: LoginOtpIdentity, code: string,
) {
  const user = await db.userAccount.findUnique({
    where: lookup(identity), select: { id: true },
  });
  if (!user) {
    await recordUnknownAttempt(db);
    return null;
  }

  return withUserLock(db, user.id, async (tx, current) => {
    if (!current || !matchesIdentity(current, identity)) {
      await recordUnknownAttempt(tx);
      return null;
    }
    if (!current.eligible || current.locked) return finishUserLogin(tx, config, current, false);

    const challenge = await tx.authChallenge.findFirst({
      where: { account_id: current.id, mobile_key: current.mobile_key, purpose, consumed_at: null, revoked_at: null },
      orderBy: { last_sent_at: 'desc' },
    });
    if (!challenge || challenge.expires_at <= current.now || challenge.attempt_count >= maxOtpAttempts
        || current.mobile_verified_at > current.now) return finishUserLogin(tx, config, current, false);

    const matches = matchesOtp(
      otpDigest(key, purpose, challenge.id, current.id, current.mobile_key, code), challenge.code_digest,
    );
    await tx.authChallenge.update({ where: { id: challenge.id }, data: matches
      ? { consumed_at: current.now } : { attempt_count: { increment: 1 } } });
    return finishUserLogin(tx, config, current, matches);
  });
}
