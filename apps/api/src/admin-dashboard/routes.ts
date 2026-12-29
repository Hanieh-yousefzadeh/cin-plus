import express from 'express';
import { requireAdminSession } from '../admin-auth/routes.ts';
import { fields, invalid } from '../catalog/input.ts';
import { endpoint } from '../catalog/routes.ts';
import { requireActiveAdminSession } from '../catalog/service.ts';
import { noStore, rejectBody } from '../interactions/routes.ts';
import { dashboardOverview, growthRanges, revenueMonths } from './overview.ts';

export const adminDashboardRouter = express.Router();

adminDashboardRouter.get('/', noStore, requireAdminSession, endpoint(async (db, request, response) => {
  rejectBody(request);
  const params = fields(request.query, ['range', 'month']);
  const range = growthRanges.find(value => value === (params.range ?? '30d'));
  const month = revenueMonths.find(value => value === (params.month ?? 'current'));
  if (!range || !month) invalid();
  const session = response.locals.adminSession;
  const overview = await db.$transaction(async tx => {
    await requireActiveAdminSession(tx, session);
    return dashboardOverview(tx, session.admin_id, range, month);
  }, { isolationLevel: 'RepeatableRead' });
  response.json(overview);
}));
