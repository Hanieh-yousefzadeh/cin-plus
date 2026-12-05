import type { getDatabase } from '../database.js';
import type { ProfileUpdates } from './input.js';

type Database = ReturnType<typeof getDatabase>;
type ProfileOwnerSession = { id: string; user_id: string };
const profileFields = { first_name: true, last_name: true, birth_date: true } as const;

export function readUserProfile(db: Database, accountId: string) {
  return db.userProfile.findUnique({ where: { account_id: accountId }, select: profileFields });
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

export function publicProfile(profile: Awaited<ReturnType<typeof readUserProfile>>) {
  return {
    firstName: profile?.first_name ?? null,
    lastName: profile?.last_name ?? null,
    birthDate: profile?.birth_date?.toISOString().slice(0, 10) ?? null,
    gender: null,
  };
}
