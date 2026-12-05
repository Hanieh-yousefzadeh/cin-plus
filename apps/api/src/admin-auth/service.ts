import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { getDatabase } from '../database.js';
import { dummyPasswordHash, hashPassword, verifyPassword } from '../password.js';
import type { AdminAuthConfig } from './config.js';

type Database = ReturnType<typeof getDatabase>;
type LockedAdmin = { username_key: string; email_key: string | null; password_hash: string; lock_deadline: string | null };

export function adminIdentifier(value: unknown): string | undefined {
  if (typeof value !== 'string') return;
  const key = value.trim().toLowerCase();
  if (key && key.length <= 254 && !/[\s\u0000-\u001f\u007f]/u.test(key)) return key;
}

export function validPassword(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && Buffer.byteLength(value) <= 1024;
}

function tokenDigest(token: string): Buffer {
  return createHash('sha256').update(token).digest();
}

export async function loginAdmin(db: Database, config: AdminAuthConfig, identifier: string, password: string) {
  const admin = await db.adminAccount.findFirst({
    where: { OR: [{ username_key: identifier }, { email_key: identifier }] },
    select: { id: true, password_hash: true },
  });
  const matches = await verifyPassword(admin?.password_hash ?? dummyPasswordHash, password);

  if (!admin) {
    await db.$executeRaw`
      INSERT INTO "LoginAttempt" (id, domain, occurred_at, outcome)
      VALUES (${randomUUID()}::uuid, 'admin', clock_timestamp(), 'failure')
    `;
    return null;
  }

  return db.$transaction(async (tx) => {
    const [current] = await tx.$queryRaw<LockedAdmin[]>`
      SELECT username_key, email_key, password_hash, login_locked_until::text AS lock_deadline
      FROM "AdminAccount" WHERE id = ${admin.id}::uuid FOR UPDATE
    `;
    if (!current || current.password_hash !== admin.password_hash
        || (current.username_key !== identifier && current.email_key !== identifier)) return null;

    // Read the wall clock after acquiring the row lock. Keep the recorded ordering
    // exact in SQL, including when two attempts have the same clock reading.
    const [{ locked, checked_at }] = await tx.$queryRaw<{ locked: boolean; checked_at: string }[]>`
      SELECT COALESCE(${current.lock_deadline}::timestamptz > instant, false) AS locked, instant::text AS checked_at
      FROM (SELECT clock_timestamp() AS instant) AS now
    `;
    if (locked) {
      await tx.$executeRaw`
        INSERT INTO "LoginAttempt" (id, admin_id, domain, occurred_at, outcome)
        VALUES (${randomUUID()}::uuid, ${admin.id}::uuid, 'admin', ${checked_at}::timestamptz, 'failure')
      `;
      return null;
    }

    const attemptId = randomUUID();
    await tx.$executeRaw`
      INSERT INTO "LoginAttempt" (id, admin_id, domain, occurred_at, outcome)
      SELECT ${attemptId}::uuid, ${admin.id}::uuid, 'admin',
        GREATEST(clock_timestamp(), max(occurred_at) + interval '1 microsecond'),
        ${matches ? 'success' : 'failure'}
      FROM "LoginAttempt" WHERE admin_id = ${admin.id}::uuid AND domain = 'admin'
    `;
    if (!matches) {
      // An expired deadline is the lower bound for the new failure sequence.
      const [{ reached }] = await tx.$queryRaw<{ reached: boolean }[]>`
        SELECT count(*) = ${config.failureThreshold} AND bool_and(outcome = 'failure') AS reached
        FROM (
          SELECT outcome FROM "LoginAttempt"
          WHERE admin_id = ${admin.id}::uuid AND domain = 'admin'
            AND occurred_at >= COALESCE(${current.lock_deadline}::timestamptz, '-infinity')
          ORDER BY occurred_at DESC LIMIT ${config.failureThreshold}
        ) AS recent
      `;
      if (reached) {
        await tx.$executeRaw`
          UPDATE "AdminAccount" SET login_locked_until =
            (SELECT occurred_at FROM "LoginAttempt" WHERE id = ${attemptId}::uuid)
            + make_interval(secs => ${config.lockSeconds}::double precision)
          WHERE id = ${admin.id}::uuid
        `;
      }
      return null;
    }

    if (current.lock_deadline) {
      await tx.adminAccount.update({ where: { id: admin.id }, data: { login_locked_until: null } });
    }
    const token = randomBytes(32).toString('base64url');
    const [{ expires_at: expiresAt }] = await tx.$queryRaw<{ expires_at: Date }[]>`
      INSERT INTO "AuthSession" (id, admin_id, domain, token_digest, created_at, expires_at)
      SELECT ${randomUUID()}::uuid, ${admin.id}::uuid, 'admin', ${tokenDigest(token)}, instant,
        instant + make_interval(secs => ${config.sessionSeconds}::double precision)
      FROM (SELECT clock_timestamp() AS instant) AS now
      RETURNING expires_at
    `;
    return { token, expiresAt };
  }, { isolationLevel: 'ReadCommitted' });
}

export async function findAdminSession(db: Database, token: string) {
  const [session] = await db.$queryRaw<{ id: string; admin_id: string }[]>`
    SELECT id, admin_id FROM "AuthSession" WHERE token_digest = ${tokenDigest(token)}
      AND domain = 'admin' AND admin_id IS NOT NULL AND user_id IS NULL
      AND revoked_at IS NULL AND expires_at > clock_timestamp()
  `;
  return session;
}

export async function revokeAdminSession(db: Database, session: { id: string; admin_id: string }): Promise<boolean> {
  return (await db.$executeRaw`
    UPDATE "AuthSession" SET revoked_at = clock_timestamp()
    WHERE id = ${session.id}::uuid AND admin_id = ${session.admin_id}::uuid AND domain = 'admin'
      AND revoked_at IS NULL AND expires_at > clock_timestamp()
  `) === 1;
}

export async function provisionAdmin(db: Database, username: string, email: string | undefined, password: string) {
  const passwordHash = await hashPassword(password);
  return (await db.$executeRaw`
    INSERT INTO "AdminAccount" (id, username_key, email_key, password_hash)
    VALUES (${randomUUID()}::uuid, ${username}, ${email ?? null}, ${passwordHash})
    ON CONFLICT ((1)) DO NOTHING
  `) === 1;
}
