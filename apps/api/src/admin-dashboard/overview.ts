import { publicVisible } from '../catalog/discovery.ts';
import type { Transaction } from '../user-auth/service.ts';

export const growthRanges = ['30d', '3m', '6m', '1y'] as const;
export const revenueMonths = ['current', 'previous'] as const;
export type GrowthRange = typeof growthRanges[number];
export type RevenueMonth = typeof revenueMonths[number];

const growthIntervals = { '30d': '30 days', '3m': '3 months', '6m': '6 months', '1y': '1 year' } as const;
const publishedTitles = { AND: [publicVisible, { kind: { in: ['movie', 'series'] } }] };

async function registrationTrend(tx: Transaction, range: GrowthRange) {
  const rows = await tx.$queryRaw<{ date: string; registrations: bigint }[]>`
    WITH date_range AS (
      SELECT ((d + 1)::timestamp - ${growthIntervals[range]}::interval)::date AS first_day, d + 1 AS end_day
      FROM (SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Tehran')::date AS d) today
    ), buckets AS (
      SELECT first_day + ((end_day - first_day) * n / 6) AS starts,
        first_day + ((end_day - first_day) * (n + 1) / 6) AS ends
      FROM date_range CROSS JOIN generate_series(0, 5) AS n
    ), registration_days AS (
      SELECT (completed_at AT TIME ZONE 'Asia/Tehran')::date AS day, count(*) AS registrations
      FROM "RegistrationAttempt" CROSS JOIN date_range
      WHERE completed_at >= (first_day::timestamp AT TIME ZONE 'Asia/Tehran')
        AND completed_at <= CURRENT_TIMESTAMP
      GROUP BY 1
    )
    SELECT to_char(buckets.starts, 'YYYY-MM-DD') AS date,
      COALESCE(sum(registration_days.registrations), 0)::bigint AS registrations
    FROM buckets LEFT JOIN registration_days ON day >= starts AND day < ends
    GROUP BY starts ORDER BY starts
  `;
  return rows.map(row => ({ date: row.date, registrations: Number(row.registrations) }));
}

async function revenueSummary(tx: Transaction, month: RevenueMonth) {
  const [result] = await tx.$queryRaw<{
    gross: string; net: string; previous: string; name: string | null; share: number | null;
  }[]>`
    WITH month_bounds AS (
      SELECT date_trunc('month', CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Tehran')
        - (${month === 'previous' ? 1 : 0}::int * interval '1 month') AS starts
    ), bounds AS (
      SELECT (starts - interval '1 month') AT TIME ZONE 'Asia/Tehran' AS previous_start,
        starts AT TIME ZONE 'Asia/Tehran' AS current_start,
        least((starts + interval '1 month') AT TIME ZONE 'Asia/Tehran', CURRENT_TIMESTAMP) AS current_end
      FROM month_bounds
    ), payments AS (
      SELECT orders.plan_id, orders.plan_name_snapshot, receipt.amount,
        coalesce(receipt.gateway_paid_at, receipt.verified_at) AS paid_at,
        refund.refunded_at, refund.amount AS refund_amount
      FROM "SubscriptionOrder" orders
      JOIN "PaymentReceipt" receipt ON receipt.id = orders.selected_receipt_id
      LEFT JOIN "PaymentRefund" refund ON refund.receipt_id = receipt.id AND refund.unit = 'toman'
      WHERE receipt.unit = 'toman'
    ), totals AS (
      SELECT
        coalesce(sum(amount) FILTER (WHERE paid_at >= current_start AND paid_at < current_end), 0) AS gross,
        coalesce(sum(refund_amount) FILTER (WHERE refunded_at >= current_start AND refunded_at < current_end), 0) AS refunds,
        coalesce(sum(amount) FILTER (WHERE paid_at >= previous_start AND paid_at < current_start), 0) AS previous_gross,
        coalesce(sum(refund_amount) FILTER (WHERE refunded_at >= previous_start AND refunded_at < current_start), 0) AS previous_refunds
      FROM payments CROSS JOIN bounds
    ), plans AS (
      SELECT plan_id, (array_agg(plan_name_snapshot ORDER BY paid_at DESC, plan_name_snapshot))[1] AS name,
        count(*) AS orders
      FROM payments CROSS JOIN bounds
      WHERE paid_at >= current_start AND paid_at < current_end AND (refunded_at IS NULL OR refunded_at >= current_end)
      GROUP BY plan_id
    ), top_plan AS (
      SELECT name, round(100 * orders / sum(orders) OVER ())::int AS share
      FROM plans ORDER BY orders DESC, plan_id LIMIT 1
    )
    SELECT gross::text, (gross - refunds)::text AS net, (previous_gross - previous_refunds)::text AS previous,
      top_plan.name, top_plan.share
    FROM totals LEFT JOIN top_plan ON true
  `;
  return { grossToman: result.gross, netToman: result.net, previousNetToman: result.previous,
    topPlan: result.name && result.share !== null ? { name: result.name, share: result.share } : null };
}

async function mostLiked(tx: Transaction) {
  const top = await tx.contentLike.groupBy({
    by: ['catalog_item_id'],
    where: { reaction: 'like', item: publishedTitles },
    _count: { catalog_item_id: true },
    orderBy: [{ _count: { catalog_item_id: 'desc' } }, { catalog_item_id: 'asc' }],
    take: 5,
  });
  if (!top.length) return [];
  const items = await tx.catalogItem.findMany({
    where: { id: { in: top.map(row => row.catalog_item_id) } },
    select: { id: true, title: true, title_fa: true, kind: true, image_key: true,
      genres: { orderBy: { genre: { name: 'asc' } }, select: { genre: { select: { name: true } } } } },
  });
  const byId = new Map(items.map(item => [item.id, item]));
  return top.flatMap(row => {
    const item = byId.get(row.catalog_item_id);
    if (!item || (item.kind !== 'movie' && item.kind !== 'series')) return [];
    return [{ id: item.id, title: item.title_fa || item.title, kind: item.kind,
      posterPath: item.image_key ? `/catalog/items/${item.id}/image` : null,
      genres: item.genres.map(({ genre }) => genre.name), likes: row._count.catalog_item_id, views: null }];
  });
}

export async function dashboardOverview(tx: Transaction, adminId: string, range: GrowthRange, month: RevenueMonth) {
  const admin = await tx.adminAccount.findUniqueOrThrow({ where: { id: adminId }, select: { username_key: true } });
  const [content, subscriptions, trend, revenue, ranked] = await Promise.all([
    tx.catalogItem.count({ where: publishedTitles }),
    tx.$queryRaw<{ active: bigint; expired: bigint }[]>`
      WITH subscription_status AS (
        SELECT period.user_id,
          bool_or(period.starts_at <= CURRENT_TIMESTAMP AND period.ends_at > CURRENT_TIMESTAMP) AS active,
          bool_or(period.ends_at <= CURRENT_TIMESTAMP) AS expired
        FROM "SubscriptionPeriod" period JOIN "UserAccount" account ON account.id = period.user_id
        WHERE account.status = 'active' AND account.blocked_at IS NULL AND account.deleted_at IS NULL
          AND period.revoked_at IS NULL AND period.starts_at <= CURRENT_TIMESTAMP
        GROUP BY period.user_id
      )
      SELECT count(*) FILTER (WHERE active) AS active,
        count(*) FILTER (WHERE expired AND active IS NOT TRUE) AS expired
      FROM subscription_status
    `,
    registrationTrend(tx, range), revenueSummary(tx, month), mostLiked(tx),
  ]);
  return {
    admin: { username: admin.username_key },
    metrics: { siteVisits: null, activeSubscriptions: Number(subscriptions[0].active),
      expiredSubscriptions: Number(subscriptions[0].expired),
      newMembers: trend.reduce((sum, point) => sum + point.registrations, 0), publishedTitles: content },
    growth: { points: trend, visits: null }, revenue, mostLiked: ranked,
  };
}
