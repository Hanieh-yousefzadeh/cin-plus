import { CatalogError } from '../catalog/input.js';
import { withSubscriptionUser } from '../subscription-orders/session.js';
import type { Database, UserSession } from '../user-auth/service.js';
import { timestampFromUs } from './calendar.js';

export const periodHistoryStatuses = ['active', 'queued', 'expired'] as const;
type PeriodHistoryStatus = typeof periodHistoryStatuses[number];

export function periodHistoryStatus(starts: bigint | null, ends: bigint | null, asOf: bigint): PeriodHistoryStatus {
  if (starts === null || ends === null || starts > asOf) return 'queued';
  return ends <= asOf ? 'expired' : 'active';
}

type HistoryRow = { id: string; starts_us: bigint | null; ends_us: bigint | null; as_of_us: bigint };

export function listSubscriptionPeriods(db: Database, session: UserSession, page: { after?: string; limit: number }) {
  return withSubscriptionUser(db, session, async (tx, userId) => {
    const cursor = page.after ? await tx.subscriptionPeriod.findFirst({
      where: { id: page.after, user_id: userId, origin: 'purchased', revoked_at: null },
      select: { queue_position: true },
    }) : null;
    if (page.after && !cursor) throw new CatalogError(400, 'Invalid subscription period history cursor.');
    const before = cursor?.queue_position ?? null;

    // Classify every item against one database clock without truncating interval boundaries.
    const rows = await tx.$queryRaw<HistoryRow[]>`
      SELECT id, (extract(epoch FROM starts_at) * 1000000)::bigint AS starts_us,
        (extract(epoch FROM ends_at) * 1000000)::bigint AS ends_us,
        (extract(epoch FROM statement_timestamp()) * 1000000)::bigint AS as_of_us
      FROM "SubscriptionPeriod"
      WHERE user_id = ${userId}::uuid AND origin = 'purchased' AND revoked_at IS NULL
        AND (${before}::bigint IS NULL OR queue_position < ${before}::bigint)
      ORDER BY queue_position DESC
      LIMIT ${page.limit + 1}
    `;
    const items = rows.slice(0, page.limit).map(row => ({
      id: row.id,
      status: periodHistoryStatus(row.starts_us, row.ends_us, row.as_of_us),
      startsAt: row.starts_us === null ? null : timestampFromUs(row.starts_us),
      endsAt: row.ends_us === null ? null : timestampFromUs(row.ends_us),
    }));
    return { items, nextCursor: rows.length > page.limit ? items[items.length - 1].id : null };
  });
}
