import express from 'express';
import { fields, uuid } from '../catalog/input.ts';
import { endpoint } from '../catalog/routes.ts';
import { noStore, rejectBody } from '../interactions/routes.ts';
import { withSubscriptionUser } from '../subscription-orders/session.ts';
import { verifySubscriptionPayment } from './verification.ts';
import { subscriptionIdempotencyKey } from '../subscription-orders/input.ts';
import { requireUserSession } from '../user-auth/routes.ts';
import type { PaymentGateway } from './gateway.ts';
import { startSubscriptionPayment, subscriptionPaymentResponse } from './service.ts';

export function createSubscriptionPaymentRouter(gateway?: PaymentGateway) {
  const router = express.Router();
  router.post('/:orderId/payment-attempts', noStore, requireUserSession, endpoint(async (db, request, response) => {
    rejectBody(request);
    fields(request.query, []);
    const input = {
      orderId: uuid(request.params.orderId),
      key: subscriptionIdempotencyKey(request.get('Idempotency-Key')),
    };
    const result = await startSubscriptionPayment(db, response.locals.userSession, input, gateway);
    response.status(result.created ? 201 : 200).json(subscriptionPaymentResponse(result.attempt, gateway));
  }));
  router.post('/:orderId/payment-attempts/:attemptId/verify', noStore, requireUserSession, endpoint(async (db, request, response) => {
    rejectBody(request);
    fields(request.query, []);
    const orderId = uuid(request.params.orderId);
    const attemptId = uuid(request.params.attemptId);
    const session = response.locals.userSession;
    const status = await verifySubscriptionPayment(db, { userId: session.user_id, orderId, attemptId }, gateway);
    // Verified financial evidence still commits if the session changed during the gateway query.
    await withSubscriptionUser(db, session, async () => {});
    response.json({ attemptId, status });
  }));
  return router;
}
