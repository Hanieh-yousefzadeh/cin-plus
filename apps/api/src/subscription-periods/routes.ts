import { Router } from 'express';
import { endpoint } from '../catalog/routes.js';
import { favoritePage } from '../interactions/input.js';
import { noStore, rejectBody } from '../interactions/routes.js';
import { requireUserSession } from '../user-auth/routes.js';
import { listSubscriptionPeriods } from './history.js';

export const subscriptionPeriodRouter = Router();

subscriptionPeriodRouter.get('/', noStore, requireUserSession, endpoint(async (db, request, response) => {
  rejectBody(request);
  response.json(await listSubscriptionPeriods(db, response.locals.userSession, favoritePage(request.query)));
}));
