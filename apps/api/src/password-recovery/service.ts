import { randomUUID } from 'node:crypto';
import { hashPassword } from '../password.ts';
import { createSessionToken, tokenDigest } from '../session-token.ts';
import { withUserLock, type Database } from '../user-auth/service.ts';
import { maxOtpAttempts, maxOtpSends, matchesOtp, otpCode, otpCooldown, otpDigest, otpLifetime, otpSendWindow } from '../otp-policy.ts';

export interface RecoveryCodeDelivery {
  key: Uint8Array;
  mode?: 'outbox' | 'email';
  createCaptcha(signal: AbortSignal): Promise<{ id: string; png: string }>;
  // The provider must bind the answer to an expiring challenge and prevent replay.
  verifyCaptcha(id: string, answer: string, signal: AbortSignal): Promise<boolean>;
  send(message: { email: string; code: string; signal: AbortSignal }): Promise<void>;
}

export interface RecoveryDelivery {
  checkCaptcha(token: string, signal: AbortSignal): Promise<boolean>;
  send(message: { email: string; token: string; signal: AbortSignal }): Promise<void>;
  codes?: RecoveryCodeDelivery;
}

export type RecoveryIdentity = { username_key: string } | { registered_email_key: string };

const lifetime = 30 * 60_000;
const cooldown = 60_000;
const maximumRequests = 3;
const codePurpose = 'password-recovery';

export async function reserveRecoveryCode(
  db: Database, delivery: RecoveryCodeDelivery, request: { identity: RecoveryIdentity; id: string } | { id: string },
) {
  const identity = 'identity' in request ? request.identity : null;
  const accountId = identity
    ? (await db.userAccount.findUnique({ where: identity, select: { id: true } }))?.id
    : (await db.passwordRecoveryCode.findUnique({ where: { id: request.id }, select: { account_id: true } }))?.account_id;
  if (!accountId) return;

  const message = await withUserLock(db, accountId, async (tx, current) => {
    if (!current?.eligible) return;
    const email = current.registered_email_key;
    if (identity && ('username_key' in identity ? current.username_key !== identity.username_key
      : email !== identity.registered_email_key)) return;
    const account = await tx.userAccount.findUniqueOrThrow({ where: { id: accountId }, select: { verified_email_key: true } });
    if (account.verified_email_key !== email) return;
    const windowStart = new Date(current.now.getTime() - otpSendWindow);
    const where = { account_id: accountId };
    const recent = await tx.passwordRecoveryCode.findMany({
      where: { ...where, last_sent_at: { gt: windowStart } }, orderBy: { last_sent_at: 'desc' }, take: maxOtpSends,
    });
    if (recent.reduce((total, row) => total + row.send_count, 0) >= maxOtpSends
      || recent[0] && current.now.getTime() - recent[0].last_sent_at.getTime() < otpCooldown) return;

    const previous = identity ? null : await tx.passwordRecoveryCode.findUnique({ where: { id: request.id } });
    if (!identity && (!previous || previous.account_id !== accountId || previous.email_key !== email
      || previous.created_at <= windowStart || previous.consumed_at || previous.revoked_at)) return;

    let code: string;
    do {
      code = otpCode();
    } while (recent.some(row => matchesOtp(
      otpDigest(delivery.key, codePurpose, row.id, accountId, row.email_key, code), row.code_digest,
    )));
    const digest = Uint8Array.from(otpDigest(delivery.key, codePurpose, request.id, accountId, email, code));
    const state = {
      code_digest: digest, last_sent_at: current.now, expires_at: new Date(current.now.getTime() + otpLifetime),
    };
    if (previous) {
      await tx.passwordRecoveryCode.update({
        where: { id: request.id }, data: { ...state, send_count: { increment: 1 } },
      });
    } else {
      await tx.passwordRecoveryCode.updateMany({
        where: { ...where, consumed_at: null, revoked_at: null }, data: { revoked_at: current.now },
      });
      await tx.passwordRecoveryCode.create({ data: {
        ...state, ...where, id: request.id, email_key: email, created_at: current.now, attempt_count: 0, send_count: 1,
      } });
    }
    return { email, code, digest };
  });
  if (!message) return;

  return async () => {
    try {
      await delivery.send({ email: message.email, code: message.code, signal: AbortSignal.timeout(10_000) });
    } catch {
      await db.passwordRecoveryCode.updateMany({
        where: { id: request.id, code_digest: message.digest, consumed_at: null, revoked_at: null },
        data: { revoked_at: new Date() },
      });
    }
  };
}

export async function verifyRecoveryCode(db: Database, delivery: RecoveryCodeDelivery, id: string, code: string) {
  const lookup = await db.passwordRecoveryCode.findUnique({ where: { id }, select: { account_id: true } });
  if (!lookup) return;
  return withUserLock(db, lookup.account_id, async (tx, current) => {
    if (!current?.eligible) return;
    const row = await tx.passwordRecoveryCode.findUnique({ where: { id } });
    if (!row || row.consumed_at || row.revoked_at || row.expires_at <= current.now
      || row.attempt_count >= maxOtpAttempts || row.email_key !== current.registered_email_key) return;
    const account = await tx.userAccount.findUniqueOrThrow({ where: { id: current.id }, select: { verified_email_key: true } });
    if (account.verified_email_key !== row.email_key) return;
    const matches = matchesOtp(otpDigest(delivery.key, codePurpose, id, current.id, row.email_key, code), row.code_digest);
    if (!matches) {
      await tx.passwordRecoveryCode.update({ where: { id }, data: { attempt_count: { increment: 1 } } });
      return;
    }
    await tx.passwordRecoveryCode.update({ where: { id }, data: { consumed_at: current.now } });
    await tx.passwordResetToken.updateMany({
      where: { account_id: current.id, consumed_at: null, revoked_at: null }, data: { revoked_at: current.now },
    });
    const token = createSessionToken();
    await tx.passwordResetToken.create({ data: {
      id: randomUUID(), account_id: current.id, email_key: row.email_key, token_digest: Uint8Array.from(tokenDigest(token)),
      created_at: current.now, expires_at: new Date(current.now.getTime() + otpLifetime),
    } });
    return token;
  });
}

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
    await tx.passwordRecoveryCode.updateMany({
      where: { account_id: current.id, consumed_at: null, revoked_at: null }, data: { revoked_at: current.now },
    });
    await tx.authChallenge.updateMany({
      where: { purpose: 'login', account_id: current.id, consumed_at: null, revoked_at: null },
      data: { revoked_at: current.now },
    });
    return true;
  });
}
