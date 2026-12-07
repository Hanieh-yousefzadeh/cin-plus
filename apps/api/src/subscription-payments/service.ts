import { createHash, randomUUID } from 'node:crypto';
import { CatalogError } from '../catalog/input.js';
import type { PaymentAttempt, SubscriptionOrder } from '../generated/prisma/client.js';
import { withSubscriptionUser } from '../subscription-orders/session.js';
import { purchasedQueueCapacity } from '../subscription-periods/service.js';
import type { Database, Transaction, UserSession } from '../user-auth/service.js';
import type { GatewaySession, PaymentGateway } from './gateway.js';

const operation = 'start_subscription_payment';
const dispatchTimeoutMs = 5000;
type PaymentInput = { orderId: string; key: string };

async function reserveAttempt(
  tx: Transaction, userId: string, sessionId: string, input: PaymentInput, gateway?: PaymentGateway,
) {
  const scope = { scope_key: userId, operation, request_key: input.key };
  const digest = createHash('sha256').update(JSON.stringify({ orderId: input.orderId })).digest();
  // The account lock serializes reservations and key lookup for the same owner.
  const previous = await tx.idempotencyRecord.findUnique({
    where: { scope_key_operation_request_key: scope }, include: { order: true, paymentAttempt: true },
  });
  if (previous) {
    if (!digest.equals(previous.request_digest)) {
      throw new CatalogError(409, 'Idempotency-Key was already used for a different subscription payment request.');
    }
    if (previous.status !== 'completed' || previous.order?.user_id !== userId || !previous.paymentAttempt) {
      throw new Error('Subscription payment idempotency record is incomplete.');
    }
    return { created: false as const, attempt: previous.paymentAttempt };
  }

  const candidate = await tx.subscriptionOrder.findFirst({
    where: { id: input.orderId, user_id: userId }, select: { plan_id: true },
  });
  if (!candidate) throw new CatalogError(404, 'Subscription order not found.');
  if (!gateway) throw new CatalogError(503, 'Payment gateway is unavailable.');

  // Deactivation takes the plan lock before it modifies orders, attempts and holds.
  const [plan] = await tx.$queryRaw<{ is_active: boolean }[]>`
    SELECT is_active FROM "SubscriptionPlan" WHERE id = ${candidate.plan_id}::uuid FOR SHARE
  `;
  const [order] = await tx.$queryRaw<Pick<SubscriptionOrder, 'id' | 'status' | 'nonpayable_at' |
    'selected_receipt_id' | 'amount_snapshot'>[]>`
    SELECT id, status, nonpayable_at, selected_receipt_id, amount_snapshot FROM "SubscriptionOrder"
    WHERE id = ${input.orderId}::uuid AND user_id = ${userId}::uuid AND plan_id = ${candidate.plan_id}::uuid FOR UPDATE
  `;
  if (!order) throw new CatalogError(404, 'Subscription order not found.');
  if (!plan?.is_active || order.status !== 'pending' || order.nonpayable_at || order.selected_receipt_id) {
    throw new CatalogError(409, 'Subscription order is not payable.');
  }

  const outstanding = await tx.paymentAttempt.findFirst({
    where: { order_id: order.id, status: { in: ['in_progress', 'unknown', 'confirmed'] } }, select: { id: true },
  });
  if (outstanding) throw new CatalogError(409, 'An unresolved or confirmed payment attempt already exists.');

  const [{ now_us }] = await tx.$queryRaw<{ now_us: bigint }[]>`
    SELECT (extract(epoch FROM clock_timestamp()) * 1000000)::bigint AS now_us
  `;
  if (await purchasedQueueCapacity(tx, userId, now_us) === 'queue_full') {
    throw new CatalogError(409, 'Purchased subscription queue is full.');
  }

  // Use one database timestamp for the deadline check, attempt start and dispatch claim.
  const [clock] = await tx.$queryRaw<{ now: Date; payable: boolean; authenticated: boolean }[]>`
    WITH reference AS MATERIALIZED (SELECT clock_timestamp() AS instant)
    SELECT instant AS now, instant < purchase.payment_start_deadline AS payable,
           instant < session.expires_at AS authenticated
    FROM reference, "SubscriptionOrder" AS purchase, "AuthSession" AS session
    WHERE purchase.id = ${order.id}::uuid AND session.id = ${sessionId}::uuid
  `;
  if (!clock.authenticated) throw new CatalogError(401, 'Authentication failed.');
  if (!clock.payable) throw new CatalogError(409, 'Subscription order is expired.');

  const attempt = await tx.paymentAttempt.create({ data: {
    id: randomUUID(), order_id: order.id, provider: gateway.provider, merchant_scope: gateway.merchantScope,
    status: 'in_progress', started_at: clock.now, dispatch_claimed_at: clock.now,
  } });
  await tx.idempotencyRecord.create({ data: {
    id: randomUUID(), ...scope, request_digest: digest, status: 'completed',
    order_id: order.id, payment_attempt_id: attempt.id,
  } });
  return { created: true as const, attempt, amountToman: order.amount_snapshot, gateway };
}

async function createGatewaySession(gateway: PaymentGateway, attempt: PaymentAttempt, amountToman: bigint) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        // Settle the timeout first: an abort handler may synchronously settle the adapter's promise.
        reject(new Error('Payment dispatch timed out.'));
        controller.abort();
      }, dispatchTimeoutMs);
    });
    return await Promise.race([
      gateway.createSession({ attemptId: attempt.id, amountToman, signal: controller.signal }),
      timeout,
    ]);
  } catch {
    // The provider may already have accepted the dispatch. Leave it for verification.
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

export async function startSubscriptionPayment(
  db: Database, session: UserSession, input: PaymentInput, gateway?: PaymentGateway,
) {
  const result = await withSubscriptionUser(db, session, (tx, userId) =>
    reserveAttempt(tx, userId, session.id, input, gateway),
  );
  if (!result.created) return result;

  // A replay never dispatches. A process that loses the result after claiming the
  // attempt must not open another session, even if no gateway reference was saved.
  const outcome = await createGatewaySession(result.gateway, result.attempt, result.amountToman);
  const update = gatewaySessionUpdate(outcome);
  await db.paymentAttempt.updateMany({
    where: {
      id: result.attempt.id, dispatch_claimed_at: result.attempt.dispatch_claimed_at,
      status: 'in_progress', gateway_ref: null,
    },
    data: update,
  });
  const attempt = await db.paymentAttempt.findUniqueOrThrow({ where: { id: result.attempt.id } });
  return { created: true as const, attempt };
}

function gatewaySessionUpdate(outcome: GatewaySession | undefined) {
  if (outcome?.kind === 'rejected') return { status: 'failed' as const };
  if (outcome?.kind === 'created' && typeof outcome.reference === 'string' &&
      outcome.reference.length <= 512 && outcome.reference.trim()) {
    return { gateway_ref: outcome.reference };
  }
  return { status: 'unknown' as const };
}

export function subscriptionPaymentResponse(attempt: PaymentAttempt, gateway?: PaymentGateway) {
  const status = attempt.status === 'in_progress' && !attempt.gateway_ref ? 'unknown' : attempt.status;
  const checkoutUrl = gateway && gateway.provider === attempt.provider && gateway.merchantScope === attempt.merchant_scope &&
    status === 'in_progress' && attempt.gateway_ref ? gateway.checkoutUrl(attempt.gateway_ref) : null;
  return { id: attempt.id, orderId: attempt.order_id, status, startedAt: attempt.started_at.toISOString(), checkoutUrl };
}
