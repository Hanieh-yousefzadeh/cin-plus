import { randomUUID } from 'node:crypto';
import express from 'express';
import { requireAdminSession } from '../admin-auth/routes.ts';
import { CatalogError, fields, uuid } from '../catalog/input.ts';
import { endpoint } from '../catalog/routes.ts';
import { catalogWrite } from '../catalog/service.ts';
import type { Prisma, SubscriptionPlan } from '../generated/prisma/client.ts';
import { handleBodyError, noStore, rejectBody } from '../interactions/routes.ts';
import { createPlanInput, updatePlanInput, validateDiscount } from './input.ts';

const publicFields = { id: true, name: true, term: true, price_toman: true,
  discount_price_toman: true, features: true, badge: true, icon: true, icon_svg: true } as const;
const planOrder = [{ term: 'asc' }, { name: 'asc' }, { id: 'asc' }] satisfies Prisma.SubscriptionPlanOrderByWithRelationInput[];

function serializePublicPlan(plan: Pick<SubscriptionPlan, keyof typeof publicFields>) {
  return {
    id: plan.id, name: plan.name, term: plan.term, priceToman: plan.price_toman.toString(),
    ...(plan.discount_price_toman !== null ? { discountPriceToman: plan.discount_price_toman.toString() } : {}),
    ...(plan.features.length ? { features: plan.features } : {}),
    ...(plan.badge !== null ? { badge: plan.badge } : {}),
    ...(plan.icon !== null ? { icon: plan.icon } : {}),
    ...(plan.icon_svg !== null ? { iconSvg: Buffer.from(plan.icon_svg).toString('base64') } : {}),
  };
}

export const subscriptionPlanRouter = express.Router();
subscriptionPlanRouter.get('/', noStore, endpoint(async (db, request, response) => {
  rejectBody(request);
  fields(request.query, []);
  const plans = await db.subscriptionPlan.findMany({
    where: { is_active: true }, orderBy: planOrder,
    select: publicFields,
  });
  response.json(plans.map(serializePublicPlan));
}));

const json = express.json({ limit: '32kb', inflate: false });
export const adminSubscriptionPlanRouter = express.Router();
adminSubscriptionPlanRouter.use(noStore, requireAdminSession);

function serializePlan(plan: SubscriptionPlan) {
  return { ...serializePublicPlan(plan), isActive: plan.is_active };
}

adminSubscriptionPlanRouter.get('/', endpoint(async (db, request, response) => {
  rejectBody(request);
  fields(request.query, []);
  const plans = await catalogWrite(db, response.locals.adminSession, tx =>
    tx.subscriptionPlan.findMany({ orderBy: planOrder }),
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
      if (input.price_toman !== undefined || input.discount_price_toman !== undefined) {
        const [prices] = await tx.$queryRaw<Pick<SubscriptionPlan, 'price_toman' | 'discount_price_toman'>[]>`
          SELECT price_toman, discount_price_toman FROM "SubscriptionPlan" WHERE id = ${id}::uuid FOR UPDATE
        `;
        if (!prices) throw new CatalogError(404, 'Subscription plan not found.');
        validateDiscount(input.price_toman ?? prices.price_toman,
          input.discount_price_toman === undefined ? prices.discount_price_toman : input.discount_price_toman);
      }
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

adminSubscriptionPlanRouter.delete('/:id', endpoint(async (db, request, response) => {
  rejectBody(request);
  fields(request.query, []);
  const id = uuid(request.params.id);
  try {
    await catalogWrite(db, response.locals.adminSession, tx => tx.subscriptionPlan.delete({ where: { id }, select: { id: true } }));
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error) {
      if (error.code === 'P2025') throw new CatalogError(404, 'Subscription plan not found.');
      if (error.code === 'P2003') throw new CatalogError(409, 'Subscription plans with orders cannot be deleted.');
    }
    throw error;
  }
  response.status(204).end();
}));

adminSubscriptionPlanRouter.use(handleBodyError);
