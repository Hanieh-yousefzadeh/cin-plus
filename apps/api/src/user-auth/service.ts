import { randomUUID } from 'node:crypto';
import type { AuthConfig } from '../auth-config.js';
import type { getDatabase } from '../database.js';
import { dummyPasswordHash, verifyPassword } from '../password.js';
import { createSessionToken, tokenDigest } from '../session-token.js';
import type { UserLoginInput } from './input.js';

type Database = ReturnType<typeof getDatabase>;
type LockedUser = {
  username_key: string;
  mobile_key: string;
  verified_email_key: string | null;
  password_hash: string;
  eligible: boolean;
  lock_deadline: string | null;
};

type UserSession = { id: string; user_id: string };

async function recordUnknownAttempt(db: Pick<Database, '$executeRaw'>): Promise<void> {
  await db.$executeRaw`
    INSERT INTO "LoginAttempt" (id, domain, occurred_at, outcome)
    VALUES (${randomUUID()}::uuid, 'user', clock_timestamp(), 'failure')
  `;
}

export async function loginUser(db: Database, config: AuthConfig, input: UserLoginInput) {
  const user = await db.userAccount.findUnique({
    where: { username_key: input.usernameKey }, select: { id: true, password_hash: true },
  });
  // Always perform password verification, including for an unknown username.
  // Argon2 runs before acquiring any row lock.
  const passwordMatches = await verifyPassword(user?.password_hash ?? dummyPasswordHash, input.password);
  if (!user) {
    await recordUnknownAttempt(db);
    return null;
  }

  return db.$transaction(async tx => {
    const [current] = await tx.$queryRaw<LockedUser[]>`
      SELECT username_key, mobile_key, verified_email_key, password_hash,
        status = 'active' AND blocked_at IS NULL AND deleted_at IS NULL AS eligible,
        login_locked_until::text AS lock_deadline
      FROM "UserAccount" WHERE id = ${user.id}::uuid FOR UPDATE
    `;
    if (!current || current.username_key !== input.usernameKey) {
      await recordUnknownAttempt(tx);
      return null;
    }

    // Compare the deadline at PostgreSQL precision, using the clock after the lock.
    const [{ locked, checked_at }] = await tx.$queryRaw<{ locked: boolean; checked_at: string }[]>`
      SELECT COALESCE(${current.lock_deadline}::timestamptz > instant, false) AS locked, instant::text AS checked_at
      FROM (SELECT clock_timestamp() AS instant) AS now
    `;
    if (locked || !current.eligible) {
      await tx.$executeRaw`
        INSERT INTO "LoginAttempt" (id, user_id, domain, occurred_at, outcome)
        VALUES (${randomUUID()}::uuid, ${user.id}::uuid, 'user', ${checked_at}::timestamptz, 'failure')
      `;
      return null;
    }

    const matches = passwordMatches && current.password_hash === user.password_hash
      && current.mobile_key === input.mobileKey
      && (input.emailKey === undefined || current.verified_email_key === input.emailKey);
    const attemptId = randomUUID();
    await tx.$executeRaw`
      INSERT INTO "LoginAttempt" (id, user_id, domain, occurred_at, outcome)
      SELECT ${attemptId}::uuid, ${user.id}::uuid, 'user',
        GREATEST(clock_timestamp(), max(occurred_at) + interval '1 microsecond'),
        ${matches ? 'success' : 'failure'}
      FROM "LoginAttempt" WHERE user_id = ${user.id}::uuid AND domain = 'user'
    `;
    if (!matches) {
      const [{ reached }] = await tx.$queryRaw<{ reached: boolean }[]>`
        SELECT count(*) = ${config.failureThreshold} AND bool_and(outcome = 'failure') AS reached
        FROM (
          SELECT outcome FROM "LoginAttempt"
          WHERE user_id = ${user.id}::uuid AND domain = 'user'
            AND occurred_at >= COALESCE(${current.lock_deadline}::timestamptz, '-infinity')
          ORDER BY occurred_at DESC LIMIT ${config.failureThreshold}
        ) AS recent
      `;
      if (reached) {
        await tx.$executeRaw`
          UPDATE "UserAccount" SET login_locked_until =
            (SELECT occurred_at FROM "LoginAttempt" WHERE id = ${attemptId}::uuid)
            + make_interval(secs => ${config.lockSeconds}::double precision)
          WHERE id = ${user.id}::uuid
        `;
      }
      return null;
    }

    if (current.lock_deadline) {
      await tx.userAccount.update({ where: { id: user.id }, data: { login_locked_until: null } });
    }
    const token = createSessionToken();
    const [{ expires_at: expiresAt }] = await tx.$queryRaw<{ expires_at: Date }[]>`
      INSERT INTO "AuthSession" (id, user_id, domain, token_digest, created_at, expires_at)
      SELECT ${randomUUID()}::uuid, ${user.id}::uuid, 'user', ${tokenDigest(token)}, instant,
        instant + make_interval(secs => ${config.sessionSeconds}::double precision)
      FROM (SELECT clock_timestamp() AS instant) AS now
      RETURNING expires_at
    `;
    return { token, expiresAt };
  }, { isolationLevel: 'ReadCommitted' });
}

export async function findUserSession(db: Database, token: string) {
  const [session] = await db.$queryRaw<UserSession[]>`
    SELECT s.id, s.user_id FROM "AuthSession" AS s JOIN "UserAccount" AS u ON u.id = s.user_id
    WHERE s.token_digest = ${tokenDigest(token)} AND s.domain = 'user' AND s.admin_id IS NULL
      AND s.revoked_at IS NULL AND s.expires_at > clock_timestamp()
      AND u.status = 'active' AND u.blocked_at IS NULL AND u.deleted_at IS NULL
  `;
  return session;
}

export async function revokeUserSession(db: Database, session: UserSession): Promise<boolean> {
  return (await db.$executeRaw`
    UPDATE "AuthSession" AS s SET revoked_at = clock_timestamp()
    FROM "UserAccount" AS u
    WHERE s.id = ${session.id}::uuid AND s.user_id = ${session.user_id}::uuid
      AND s.domain = 'user' AND s.admin_id IS NULL AND u.id = s.user_id
      AND s.revoked_at IS NULL AND s.expires_at > clock_timestamp()
      AND u.status = 'active' AND u.blocked_at IS NULL AND u.deleted_at IS NULL
  `) === 1;
}
