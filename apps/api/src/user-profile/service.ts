import type { getDatabase } from '../database.js';
import type { ProfileUpdates } from './input.js';

type Database = ReturnType<typeof getDatabase>;
type ProfileOwnerSession = { id: string; user_id: string };
const profileFields = { first_name: true, last_name: true, birth_date: true } as const;

type ProfileFields = { first_name: string | null; last_name: string | null; birth_date: Date | null };

export function readUserProfile(db: Database, session: ProfileOwnerSession) {
  return db.$transaction(async tx => {
    // Hold a shared lock on the account through the session check and profile read.
    const [owner] = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "UserAccount" WHERE id = ${session.user_id}::uuid AND status = 'active'
        AND blocked_at IS NULL AND deleted_at IS NULL FOR SHARE
    `;
    if (!owner) return;

    // Check expiry after acquiring the session lock, then read the profile under both locks.
    const [profile] = await tx.$queryRaw<ProfileFields[]>`
      WITH locked_session AS MATERIALIZED (
        SELECT user_id, expires_at FROM "AuthSession"
        WHERE id = ${session.id}::uuid AND user_id = ${owner.id}::uuid
          AND domain = 'user' AND admin_id IS NULL AND revoked_at IS NULL
        FOR SHARE
      )
      SELECT p.first_name, p.last_name, p.birth_date
      FROM locked_session AS s
      LEFT JOIN "UserProfile" AS p ON p.account_id = s.user_id
      WHERE s.expires_at > clock_timestamp()
    `;
    return profile;
  }, { isolationLevel: 'ReadCommitted' });
}

export function updateUserProfile(db: Database, session: ProfileOwnerSession, data: ProfileUpdates) {
  return db.$transaction(async tx => {
    // Coordinate writes with account state transitions and concurrent profile creation.
    const [owner] = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "UserAccount" WHERE id = ${session.user_id}::uuid AND status = 'active'
        AND blocked_at IS NULL AND deleted_at IS NULL FOR UPDATE
    `;
    if (!owner) return;
    const [activeSession] = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "AuthSession" WHERE id = ${session.id}::uuid AND user_id = ${owner.id}::uuid
        AND domain = 'user' AND admin_id IS NULL AND revoked_at IS NULL AND expires_at > clock_timestamp()
    `;
    if (!activeSession) return;

    return tx.userProfile.upsert({
      where: { account_id: owner.id },
      create: { account_id: owner.id, ...data },
      update: data,
      select: profileFields,
    });
  }, { isolationLevel: 'ReadCommitted' });
}

export function publicProfile(profile: ProfileFields) {
  return {
    firstName: profile.first_name,
    lastName: profile.last_name,
    birthDate: profile.birth_date?.toISOString().slice(0, 10) ?? null,
    gender: null,
  };
}
