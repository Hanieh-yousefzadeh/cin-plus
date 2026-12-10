import express from 'express';
import { fields, uuid } from '../catalog/input.ts';
import { endpoint } from '../catalog/routes.ts';
import { favoritePage } from '../interactions/input.ts';
import { handleBodyError, noStore, rejectBody } from '../interactions/routes.ts';
import { requireUserSession } from '../user-auth/routes.ts';
import { cancelSubscriptionOrder } from './cancellation.ts';
import { subscriptionOrderInput } from './input.ts';
import { createSubscriptionOrder, subscriptionOrderReceipt } from './service.ts';
import { getSubscriptionOrder, listSubscriptionOrders } from './history.ts';

export const subscriptionOrderRouter = express.Router();
const json = express.json({ limit: '8kb', inflate: false });

subscriptionOrderRouter.get('/', noStore, requireUserSession, endpoint(async (db, request, response) => {
  rejectBody(request);
  response.json(await listSubscriptionOrders(db, response.locals.userSession, favoritePage(request.query)));
}));

subscriptionOrderRouter.get('/:orderId', noStore, requireUserSession, endpoint(async (db, request, response) => {
  rejectBody(request);
  fields(request.query, []);
  response.json(await getSubscriptionOrder(db, response.locals.userSession, uuid(request.params.orderId)));
}));

subscriptionOrderRouter.post('/', noStore, requireUserSession, json, endpoint(async (db, request, response) => {
  fields(request.query, []);
  const input = subscriptionOrderInput(request.body, request.get('Idempotency-Key'));
  const result = await createSubscriptionOrder(db, response.locals.userSession, input);
  response.status(result.created ? 201 : 200).json(subscriptionOrderReceipt(result.order));
}));
subscriptionOrderRouter.post('/:orderId/cancel', noStore, requireUserSession, endpoint(async (db, request, response) => {
  rejectBody(request);
  fields(request.query, []);
  await cancelSubscriptionOrder(db, response.locals.userSession, uuid(request.params.orderId));
  response.status(204).end();
}));
subscriptionOrderRouter.use(handleBodyError);
