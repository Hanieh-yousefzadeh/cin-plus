import { createHash, randomUUID } from 'node:crypto';
import { CatalogError } from '../catalog/input.js';
import type { SubscriptionOrder, SubscriptionPlan } from '../generated/prisma/client.js';
import { purchasedQueueCapacity } from '../subscription-periods/service.js';
import { withUserLock, type Database, type Transaction, type UserSession } from '../user-auth/service.js';
import type { subscriptionOrderInput } from './input.js';

const operation = 'create_subscription_order';
const startWindowMs = 15 * 60 * 1000;
type OrderInput = ReturnType<typeof subscriptionOrderInput>;

export function subscriptionOrderReceipt(order: SubscriptionOrder) {
  return {
    id: order.id, planId: order.plan_id, planName: order.plan_name_snapshot, term: order.term_snapshot,
    priceToman: order.amount_snapshot.toString(), unit: order.unit_snapshot, status: order.status,
    createdAt: order.created_at.toISOString(), paymentStartDeadline: order.payment_start_deadline.toISOString(),
  };
}

export function createSubscriptionOrder(db: Database, session: UserSession, input: OrderInput) {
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
    return persistSubscriptionOrder(tx, account.id, input);
  });
}

async function persistSubscriptionOrder(tx: Transaction, userId: string, input: OrderInput) {
  const scope = { scope_key: userId, operation, request_key: input.key };
  const digest = createHash('sha256').update(JSON.stringify({ planId: input.planId })).digest();
  const findReplay = () => tx.idempotencyRecord.findUnique({
    where: { scope_key_operation_request_key: scope }, include: { order: true },
  });

  function replay(record: NonNullable<Awaited<ReturnType<typeof findReplay>>>) {
    if (!digest.equals(record.request_digest)) throw new CatalogError(409, 'Idempotency-Key was already used with a different subscription order.');
    if (record.status !== 'completed' || record.order?.user_id !== userId) {
      throw new Error('Subscription order idempotency record has no completed order for its owner.');
    }
    return { created: false, order: record.order };
  }

  const previous = await findReplay();
  if (previous) return replay(previous);

  // The manager's UPDATE takes a conflicting row lock before invalidating pending orders.
  const [plan] = await tx.$queryRaw<Pick<SubscriptionPlan, 'id' | 'name' | 'term' | 'price_toman' | 'is_active'>[]>`
    SELECT id, name, term, price_toman, is_active
    FROM "SubscriptionPlan" WHERE id = ${input.planId}::uuid FOR SHARE
  `;
  if (!plan) throw new CatalogError(404, 'Subscription plan not found.');
  if (!plan.is_active) throw new CatalogError(409, 'Subscription plan is inactive.');
  const [clock] = await tx.$queryRaw<{ now: Date; now_us: bigint }[]>`
    SELECT instant AS now, (extract(epoch FROM instant) * 1000000)::bigint AS now_us
    FROM (SELECT clock_timestamp() AS instant) AS clock
  `;
  if (await purchasedQueueCapacity(tx, userId, clock.now_us) === 'queue_full') {
    throw new CatalogError(409, 'Purchased subscription queue is full.');
  }

  // Reserve before inserting the order so a concurrent uniqueness conflict cannot orphan an order.
  const recordId = randomUUID();
  const reserved = await tx.$executeRaw`
    INSERT INTO "IdempotencyRecord" (id, scope_key, operation, request_key, request_digest, status)
    VALUES (${recordId}::uuid, ${userId}, ${operation}, ${input.key}, ${digest}, 'processing')
    ON CONFLICT (scope_key, operation, request_key) DO NOTHING
  `;
  if (!reserved) {
    const winner = await findReplay();
    if (!winner) throw new Error('Conflicting subscription idempotency record missing.');
    return replay(winner);
  }

  const order = await tx.subscriptionOrder.create({ data: {
    id: randomUUID(), user_id: userId, plan_id: plan.id, plan_name_snapshot: plan.name,
    term_snapshot: plan.term, amount_snapshot: plan.price_toman, unit_snapshot: 'toman', status: 'pending',
    created_at: clock.now, payment_start_deadline: new Date(clock.now.getTime() + startWindowMs),
  } });
  await tx.idempotencyRecord.update({ where: { id: recordId }, data: { status: 'completed', order_id: order.id } });
  return { created: true, order };
}
