import express from 'express';
import { fields } from '../catalog/input.js';
import { endpoint } from '../catalog/routes.js';
import { handleBodyError, noStore } from '../interactions/routes.js';
import { requireUserSession } from '../user-auth/routes.js';
import { subscriptionOrderInput } from './input.js';
import { createSubscriptionOrder, subscriptionOrderReceipt } from './service.js';

export const subscriptionOrderRouter = express.Router();
const json = express.json({ limit: '8kb', inflate: false });

subscriptionOrderRouter.post('/', noStore, requireUserSession, json, endpoint(async (db, request, response) => {
  fields(request.query, []);
  const input = subscriptionOrderInput(request.body, request.get('Idempotency-Key'));
  const result = await createSubscriptionOrder(db, response.locals.userSession, input);
  response.status(result.created ? 201 : 200).json(subscriptionOrderReceipt(result.order));
}));
subscriptionOrderRouter.use(handleBodyError);
