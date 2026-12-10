import type { AdminSession } from './admin-auth/service.ts';
import { requireActiveAdminSession } from './catalog/service.ts';
import type { Database, Transaction } from './user-auth/service.ts';

const writeLocks = { homepage: 62717002, about: 62717003, contact: 62717004 } as const;

export function siteContentWrite<T>(
  db: Database, session: AdminSession, resource: keyof typeof writeLocks, write: (tx: Transaction) => Promise<T>,
) {
  return db.$transaction(async tx => {
    // Wait without holding the session lock, then check revocation and expiry before writing.
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(${writeLocks[resource]}::bigint)`;
    await requireActiveAdminSession(tx, session);
    return write(tx);
  }, { isolationLevel: 'ReadCommitted' });
}
