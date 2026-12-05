import { createHmac, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import type { getDatabase } from '../database.js';
import { hashPassword } from '../password.js';
import type { RegistrationInput } from './input.js';
import type { RegistrationDelivery } from './sms.js';

type Database = ReturnType<typeof getDatabase>;
type Transaction = Parameters<Parameters<Database['$transaction']>[0]>[0];

const purpose = 'registration';
const otpLifetime = 5 * 60_000;
const registrationLifetime = 30 * 60_000;
const cooldown = 60_000;
const sendWindow = 15 * 60_000;
const maxSends = 3;
const maxAttempts = 5;

type Reservation =
  | { status: 'invalid' }
  | { status: 'limited'; retryAfter: number }
  | { status: 'reserved'; registrationId: string; challengeId: string; mobile: string; code: string };

function codeDigest(key: Uint8Array, challengeId: string, registrationId: string, mobile: string, code: string) {
  return createHmac('sha256', key).update(JSON.stringify([purpose, challengeId, registrationId, mobile, code])).digest();
}

function withMobileLock<T>(db: Database, mobile: string, operation: (tx: Transaction, now: Date) => Promise<T>) {
  return db.$transaction(async (tx) => {
    // The same lock applies to starts, resends and verification across API processes.
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${`registration:${mobile}`}, 0))`;
    const [{ now }] = await tx.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS now`;
    return operation(tx, now);
  }, { isolationLevel: 'ReadCommitted' });
}

async function reserve(
  db: Database, key: Uint8Array, mobile: string, registrationId: string,
  initial?: { usernameKey: string; emailKey?: string; passwordHash: string },
): Promise<Reservation> {
  return withMobileLock(db, mobile, async (tx, now) => {
    if (!initial) {
      const attempt = await tx.registrationAttempt.findUnique({ where: { id: registrationId } });
      if (!attempt || attempt.mobile_key !== mobile || attempt.completed_at || attempt.expires_at <= now) {
        return { status: 'invalid' };
      }
    }

    // Each reservation is its own challenge. Revoked and failed deliveries
    // still count, including reservations made under different attempt IDs.
    const recent = await tx.authChallenge.findMany({
      where: { purpose, mobile_key: mobile, last_sent_at: { gt: new Date(now.getTime() - sendWindow) } },
      orderBy: { last_sent_at: 'desc' },
      take: maxSends,
      select: { last_sent_at: true },
    });
    const latest = recent[0]?.last_sent_at?.getTime() ?? 0;
    const earliest = recent[maxSends - 1]?.last_sent_at?.getTime();
    const allowedAt = Math.max(latest + cooldown, earliest === undefined ? 0 : earliest + sendWindow);
    if (allowedAt > now.getTime()) {
      return { status: 'limited', retryAfter: Math.ceil((allowedAt - now.getTime()) / 1000) };
    }

    const expiresAt = new Date(now.getTime() + registrationLifetime);
    let previous;
    if (initial) {
      await tx.registrationAttempt.create({ data: {
        id: registrationId, username_key: initial.usernameKey, mobile_key: mobile,
        password_hash: initial.passwordHash, pending_email_key: initial.emailKey, expires_at: expiresAt,
      } });
    } else {
      previous = await tx.authChallenge.findFirst({
        where: { registration_id: registrationId, purpose }, orderBy: { last_sent_at: 'desc' },
        select: { id: true, code_digest: true, resend_count: true },
      });
      await tx.authChallenge.updateMany({
        where: { registration_id: registrationId, purpose, consumed_at: null, revoked_at: null },
        data: { revoked_at: now },
      });
      await tx.registrationAttempt.update({ where: { id: registrationId }, data: { expires_at: expiresAt } });
    }

    const challengeId = randomUUID();
    let code: string;
    do {
      code = randomInt(1_000_000).toString().padStart(6, '0');
    } while (previous && codeDigest(key, previous.id, registrationId, mobile, code).equals(previous.code_digest));
    await tx.authChallenge.create({ data: {
      id: challengeId, registration_id: registrationId, purpose, mobile_key: mobile,
      code_digest: codeDigest(key, challengeId, registrationId, mobile, code),
      expires_at: new Date(now.getTime() + otpLifetime), attempt_count: 0,
      resend_count: previous ? previous.resend_count + 1 : 0, last_sent_at: now,
    } });
    return { status: 'reserved', registrationId, challengeId, mobile, code };
  });
}

async function deliver(db: Database, delivery: RegistrationDelivery, reservation: Reservation) {
  if (reservation.status !== 'reserved') return reservation;
  const { registrationId, challengeId, mobile, code } = reservation;
  try {
    await delivery.sender.send({ mobile, code, signal: AbortSignal.timeout(10_000) });
  } catch {
    // Delivery may have occurred before the provider reported an error.
    // Revoke this specific code and retain the send in the rolling window.
    await withMobileLock(db, mobile, async (tx, now) => {
      await tx.authChallenge.updateMany({
        where: { id: challengeId, consumed_at: null, revoked_at: null }, data: { revoked_at: now },
      });
    });
    return { status: 'unavailable', registrationId } as const;
  }
  return { status: 'sent', registrationId } as const;
}

export async function startRegistration(db: Database, delivery: RegistrationDelivery, input: RegistrationInput) {
  const { usernameKey, mobileKey, emailKey, password } = input;
  const passwordHash = await hashPassword(password);
  return deliver(db, delivery, await reserve(db, delivery.otpKey, mobileKey, randomUUID(), {
    usernameKey, emailKey, passwordHash,
  }));
}

export async function resendRegistration(db: Database, delivery: RegistrationDelivery, registrationId: string) {
  const attempt = await db.registrationAttempt.findUnique({
    where: { id: registrationId }, select: { mobile_key: true },
  });
  if (!attempt) return { status: 'invalid' } as const;
  return deliver(db, delivery, await reserve(db, delivery.otpKey, attempt.mobile_key, registrationId));
}

export async function verifyRegistration(db: Database, key: Uint8Array, registrationId: string, code: string) {
  const owner = await db.registrationAttempt.findUnique({
    where: { id: registrationId }, select: { mobile_key: true },
  });
  if (!owner) return 'invalid';
  const mobile = owner.mobile_key;
  try {
    return await withMobileLock(db, mobile, async (tx, now) => {
      const attempt = await tx.registrationAttempt.findUnique({ where: { id: registrationId } });
      if (!attempt || attempt.mobile_key !== mobile || attempt.completed_at || attempt.expires_at <= now) return 'invalid';
      const challenge = await tx.authChallenge.findFirst({
        where: { registration_id: registrationId, purpose, mobile_key: mobile, consumed_at: null, revoked_at: null },
        orderBy: { last_sent_at: 'desc' },
      });
      if (!challenge || challenge.expires_at <= now || challenge.attempt_count >= maxAttempts) return 'invalid';

      const digest = codeDigest(key, challenge.id, registrationId, mobile, code);
      if (challenge.code_digest.length !== digest.length || !timingSafeEqual(challenge.code_digest, digest)) {
        await tx.authChallenge.update({ where: { id: challenge.id }, data: { attempt_count: { increment: 1 } } });
        return 'invalid';
      }

      await tx.authChallenge.update({ where: { id: challenge.id }, data: { consumed_at: now } });
      await tx.registrationAttempt.update({ where: { id: registrationId }, data: { completed_at: now } });
      await tx.userAccount.create({ data: {
        id: randomUUID(), username_key: attempt.username_key, mobile_key: mobile, mobile_verified_at: now,
        password_hash: attempt.password_hash, pending_email_key: attempt.pending_email_key, status: 'active',
      } });
      return 'created';
    });
  } catch (error) {
    // The uniqueness constraints include deleted accounts and are authoritative
    // even when separate mobiles race to register the same username.
    if (error instanceof Error && 'code' in error && error.code === 'P2002') return 'conflict';
    throw error;
  }
}
