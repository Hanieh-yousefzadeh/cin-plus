import express from 'express';
import { requireAdminSession } from '../admin-auth/routes.js';
import { fields, invalid, number, text, uuid } from '../catalog/input.js';
import { endpoint } from '../catalog/routes.js';
import { handleBodyError, noStore } from '../interactions/routes.js';
import { subscriptionIdempotencyKey } from '../subscription-orders/input.js';
import { grantManualSubscription } from './admin.js';

export const adminSubscriptionPeriodRouter = express.Router();
const json = express.json({ limit: '8kb', inflate: false });

for (const [path, operation] of [['grants', 'grant'], ['extensions', 'extend']] as const) {
  adminSubscriptionPeriodRouter.post('/:userId/subscription-' + path, noStore, requireAdminSession, json,
    endpoint(async (db, request, response) => {
      fields(request.query, []);
      const userId = uuid(request.params.userId);
      const body = fields(request.body, ['duration', 'reason', 'ticketId']);
      const { value, unit } = fields(body.duration, ['value', 'unit']);
      if (unit !== 'month' && unit !== 'year') invalid();
      const result = await grantManualSubscription(db, response.locals.adminSession, userId, operation, {
        duration: { value: number(value, 1), unit },
        reason: text(body.reason, 1000),
        key: subscriptionIdempotencyKey(request.get('Idempotency-Key')),
        ticketId: body.ticketId === undefined ? undefined : uuid(body.ticketId),
      });
      response.status(result.created ? 201 : 200).json(result.body);
    }));
}

adminSubscriptionPeriodRouter.use(handleBodyError);
