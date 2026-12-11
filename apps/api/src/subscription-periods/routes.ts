import { Router } from 'express';
import { endpoint } from '../catalog/routes.ts';
import { favoritePage } from '../interactions/input.ts';
import { noStore, rejectBody } from '../interactions/routes.ts';
import { requireUserSession } from '../user-auth/routes.ts';
import { listSubscriptionPeriods } from './history.ts';

export const subscriptionPeriodRouter = Router();

subscriptionPeriodRouter.get('/', noStore, requireUserSession, endpoint(async (db, request, response) => {
  rejectBody(request);
  response.json(await listSubscriptionPeriods(db, response.locals.userSession, favoritePage(request.query)));
}));
