import express from 'express';
import { fields, uuid } from '../catalog/input.js';
import { endpoint } from '../catalog/routes.js';
import { noStore, rejectBody } from '../interactions/routes.js';
import { withSubscriptionUser } from '../subscription-orders/session.js';
import { verifySubscriptionPayment } from './verification.js';
import { subscriptionIdempotencyKey } from '../subscription-orders/input.js';
import { requireUserSession } from '../user-auth/routes.js';
import type { PaymentGateway } from './gateway.js';
import { startSubscriptionPayment, subscriptionPaymentResponse } from './service.js';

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
