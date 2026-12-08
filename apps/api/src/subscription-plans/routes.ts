import { randomUUID } from 'node:crypto';
import express from 'express';
import { requireAdminSession } from '../admin-auth/routes.js';
import { CatalogError, fields, uuid } from '../catalog/input.js';
import { endpoint } from '../catalog/routes.js';
import { catalogWrite } from '../catalog/service.js';
import { handleBodyError, noStore, rejectBody } from '../interactions/routes.js';
import { createPlanInput, updatePlanInput } from './input.js';

export const subscriptionPlanRouter = express.Router();
subscriptionPlanRouter.get('/', noStore, endpoint(async (db, request, response) => {
  rejectBody(request);
  fields(request.query, []);
  const plans = await db.subscriptionPlan.findMany({
    where: { is_active: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }],
    select: { id: true, name: true, term: true, price_toman: true },
  });
  response.json(plans.map(({ id, name, term, price_toman }) => ({ id, name, term, priceToman: price_toman.toString() })));
}));

const json = express.json({ limit: '8kb', inflate: false });
export const adminSubscriptionPlanRouter = express.Router();
adminSubscriptionPlanRouter.use(noStore, requireAdminSession);

function serializePlan(plan: { id: string; name: string; term: string; price_toman: bigint; is_active: boolean }) {
  return { id: plan.id, name: plan.name, term: plan.term, priceToman: plan.price_toman.toString(), isActive: plan.is_active };
}

adminSubscriptionPlanRouter.get('/', endpoint(async (db, request, response) => {
  rejectBody(request);
  fields(request.query, []);
  const plans = await catalogWrite(db, response.locals.adminSession, tx =>
    tx.subscriptionPlan.findMany({ orderBy: [{ name: 'asc' }, { id: 'asc' }] }),
  );
  response.json(plans.map(serializePlan));
}));

adminSubscriptionPlanRouter.post('/', json, endpoint(async (db, request, response) => {
  fields(request.query, []);
  const input = createPlanInput(request.body);
  const plan = await catalogWrite(db, response.locals.adminSession, tx =>
    tx.subscriptionPlan.create({ data: { id: randomUUID(), ...input } }),
  );
  response.status(201).json(serializePlan(plan));
}));

adminSubscriptionPlanRouter.patch('/:id', json, endpoint(async (db, request, response) => {
  fields(request.query, []);
  const id = uuid(request.params.id);
  const input = updatePlanInput(request.body);
  const plan = await catalogWrite(db, response.locals.adminSession, async tx => {
    try {
      const updated = await tx.subscriptionPlan.update({ where: { id }, data: input });
      if (input.is_active === false) {
        await tx.$executeRaw`
          WITH reference AS MATERIALIZED (SELECT clock_timestamp() AS instant)
          UPDATE "SubscriptionOrder"
          SET nonpayable_at = reference.instant, nonpayable_reason = 'plan_deactivated'
          FROM reference
          WHERE plan_id = ${id}::uuid AND status = 'pending' AND nonpayable_at IS NULL
        `;
      }
      return updated;
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'P2025') {
        throw new CatalogError(404, 'Subscription plan not found.');
      }
      throw error;
    }
  });
  response.json(serializePlan(plan));
}));

adminSubscriptionPlanRouter.use(handleBodyError);
