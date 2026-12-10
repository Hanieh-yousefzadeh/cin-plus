import { CatalogError } from '../catalog/input.ts';
import { withUserLock, type Database, type Transaction, type UserSession } from '../user-auth/service.ts';

export function withSubscriptionUser<T>(
  db: Database, session: UserSession, operation: (tx: Transaction, userId: string) => Promise<T>,
) {
  return withUserLock(db, session.user_id, async (tx, account) => {
    if (!account?.eligible) throw new CatalogError(401, 'Authentication failed.');
    const [activeSession] = await tx.$queryRaw<{ id: string }[]>`
      WITH locked_session AS MATERIALIZED (
        SELECT id, expires_at FROM "AuthSession"
        WHERE id = ${session.id}::uuid AND user_id = ${account.id}::uuid
          AND domain = 'user' AND admin_id IS NULL AND revoked_at IS NULL FOR SHARE
      )
      SELECT id FROM locked_session WHERE expires_at > clock_timestamp()
    `;
    if (!activeSession) throw new CatalogError(401, 'Authentication failed.');
    return operation(tx, account.id);
  });
}
