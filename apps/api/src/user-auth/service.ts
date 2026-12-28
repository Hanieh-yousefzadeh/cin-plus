import { randomUUID } from 'node:crypto';
import type { AuthConfig } from '../auth-config.ts';
import type { getDatabase } from '../database.ts';
import { dummyPasswordHash, verifyPassword } from '../password.ts';
import { createSessionToken, tokenDigest } from '../session-token.ts';
import type { UserLoginInput } from './input.ts';

export type Database = ReturnType<typeof getDatabase>;
export type Transaction = Parameters<Parameters<Database['$transaction']>[0]>[0];
type UserRow = {
  id: string;
  username_key: string;
  mobile_key: string;
  mobile_verified_at: Date;
  registered_email_key: string;
  password_hash: string;
  eligible: boolean;
  status: string;
  lock_deadline: string | null;
};
type LockedUser = UserRow & { locked: boolean; checked_at: string; now: Date; now_us: bigint };
export type UserSession = { id: string; user_id: string };

export async function recordUnknownAttempt(db: Pick<Database, '$executeRaw'>): Promise<void> {
  await db.$executeRaw`
    INSERT INTO "LoginAttempt" (id, domain, occurred_at, outcome)
    VALUES (${randomUUID()}::uuid, 'user', clock_timestamp(), 'failure')
  `;
}

// All ordinary-user authentication transitions lock the same row first.
export function withUserLock<T>(
  db: Database, id: string, operation: (tx: Transaction, current: LockedUser | undefined) => Promise<T>,
) {
  return db.$transaction(async tx => {
    const [current] = await tx.$queryRaw<UserRow[]>`
      SELECT id, username_key, mobile_key, mobile_verified_at, registered_email_key, password_hash, status,
        status = 'active' AND blocked_at IS NULL AND deleted_at IS NULL AS eligible,
        login_locked_until::text AS lock_deadline
      FROM "UserAccount" WHERE id = ${id}::uuid FOR UPDATE
    `;
    if (!current) return operation(tx, undefined);
    const [time] = await tx.$queryRaw<{ locked: boolean; checked_at: string; now: Date; now_us: bigint }[]>`
      SELECT COALESCE(${current.lock_deadline}::timestamptz > instant, false) AS locked,
        instant::text AS checked_at, instant AS now,
        (extract(epoch FROM instant) * 1000000)::bigint AS now_us
      FROM (SELECT clock_timestamp() AS instant) AS clock
    `;
    return operation(tx, { ...current, ...time });
  }, { isolationLevel: 'ReadCommitted' });
}

export async function loginUser(db: Database, config: AuthConfig, input: UserLoginInput) {
  const user = await db.userAccount.findUnique({
    where: input.usernameKey !== undefined ? { username_key: input.usernameKey } : { registered_email_key: input.emailKey },
    select: { id: true, password_hash: true },
  });
  const passwordMatches = await verifyPassword(user?.password_hash ?? dummyPasswordHash, input.password);
  if (!user) {
    await recordUnknownAttempt(db);
    return null;
  }

  return withUserLock(db, user.id, async (tx, current) => {
    if (!current || (input.usernameKey !== undefined
      ? current.username_key !== input.usernameKey : current.registered_email_key !== input.emailKey)) {
      await recordUnknownAttempt(tx);
      return null;
    }
    const matches = passwordMatches && current.password_hash === user.password_hash
      && (input.emailKey === undefined || current.registered_email_key === input.emailKey);
    return finishUserLogin(tx, config, current, matches);
  });
}

export async function finishUserLogin(tx: Transaction, config: AuthConfig, current: LockedUser, matches: boolean) {
  if (current.locked || !current.eligible) {
    await tx.$executeRaw`
      INSERT INTO "LoginAttempt" (id, user_id, domain, occurred_at, outcome)
      VALUES (${randomUUID()}::uuid, ${current.id}::uuid, 'user', ${current.checked_at}::timestamptz, 'failure')
    `;
    return null;
  }

  const attemptId = randomUUID();
  await tx.$executeRaw`
    INSERT INTO "LoginAttempt" (id, user_id, domain, occurred_at, outcome)
    SELECT ${attemptId}::uuid, ${current.id}::uuid, 'user',
      GREATEST(clock_timestamp(), max(occurred_at) + interval '1 microsecond'),
      ${matches ? 'success' : 'failure'}
    FROM "LoginAttempt" WHERE user_id = ${current.id}::uuid AND domain = 'user'
  `;
  if (!matches) {
    const [{ reached }] = await tx.$queryRaw<{ reached: boolean }[]>`
      SELECT count(*) = ${config.failureThreshold} AND bool_and(outcome = 'failure') AS reached
      FROM (
        SELECT outcome FROM "LoginAttempt"
        WHERE user_id = ${current.id}::uuid AND domain = 'user'
          AND occurred_at >= COALESCE(${current.lock_deadline}::timestamptz, '-infinity')
        ORDER BY occurred_at DESC LIMIT ${config.failureThreshold}
      ) AS recent
    `;
    if (reached) {
      await tx.$executeRaw`
        UPDATE "UserAccount" SET login_locked_until =
          (SELECT occurred_at FROM "LoginAttempt" WHERE id = ${attemptId}::uuid)
          + make_interval(secs => ${config.lockSeconds}::double precision)
        WHERE id = ${current.id}::uuid
      `;
    }
    return null;
  }

  if (current.lock_deadline) {
    await tx.userAccount.update({ where: { id: current.id }, data: { login_locked_until: null } });
  }
  const token = createSessionToken();
  const [{ expires_at: expiresAt }] = await tx.$queryRaw<{ expires_at: Date }[]>`
    INSERT INTO "AuthSession" (id, user_id, domain, token_digest, created_at, expires_at)
    SELECT ${randomUUID()}::uuid, ${current.id}::uuid, 'user', ${tokenDigest(token)}, instant,
      instant + make_interval(secs => ${config.sessionSeconds}::double precision)
    FROM (SELECT clock_timestamp() AS instant) AS now
    RETURNING expires_at
  `;
  return { token, expiresAt };
}

export async function findUserSession(db: Database, token: string) {
  const session = await findCurrentUserSession(db, token);
  return session ? { id: session.id, user_id: session.user_id } : undefined;
}

export async function findCurrentUserSession(db: Pick<Transaction, '$queryRaw'>, token: string) {
  const [session] = await db.$queryRaw<(UserSession & { expires_us: bigint })[]>`
    SELECT s.id, s.user_id, (extract(epoch FROM s.expires_at) * 1000000)::bigint AS expires_us
    FROM "AuthSession" AS s JOIN "UserAccount" AS u ON u.id = s.user_id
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
