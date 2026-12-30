import { decideDelivery } from './delivery.ts';
import { resolveConflict } from './actions.ts';
import { FinancialConflictResolution } from '../generated/prisma/enums.ts';
import { subscriptionIdempotencyKey } from '../subscription-orders/input.ts';
import express from 'express';
import { fields, invalid, uuid } from '../catalog/input.ts';
import { endpoint } from '../catalog/routes.ts';
import { catalogWrite, requireActiveAdminSession } from '../catalog/service.ts';
import { requireAdminSession } from '../admin-auth/routes.ts';
import { handleBodyError, noStore, rejectBody } from '../interactions/routes.ts';
import { actionInput, option, optionalId, orderQuery, page, pageKeys } from './input.ts';
import { listConflicts, listOrders, orderActions, orderActivity, orderRefunds, readConflict, readOrder } from './queries.ts';

export const financeRouter = express.Router();
financeRouter.use(noStore, requireAdminSession);
financeRouter.get('/orders', endpoint(async (db, req, res) => {
  rejectBody(req);
  const input = orderQuery(req.query);
  if (input.requestedPage !== undefined) {
    const session = res.locals.adminSession;
    res.json(await db.$transaction(async tx => {
      await requireActiveAdminSession(tx, session);
      return listOrders(tx, input);
    }, { isolationLevel: 'RepeatableRead' }));
    return;
  }
  res.json(await catalogWrite(db, res.locals.adminSession, tx => listOrders(tx, input)));
}));
financeRouter.get('/orders/:id', endpoint(async (db, req, res) => {
  rejectBody(req);
  fields(req.query, []);
  res.json(await catalogWrite(db, res.locals.adminSession, tx => readOrder(tx, uuid(req.params.id))));
}));
for (const kind of ['attempts', 'receipts', 'periods'] as const) {
  financeRouter.get('/orders/:id/' + kind, endpoint(async (db, req, res) => {
    rejectBody(req);
    const paging = page(fields(req.query, pageKeys));
    res.json(await catalogWrite(db, res.locals.adminSession, tx => orderActivity(tx, uuid(req.params.id), kind, paging)));
  }));
}
for (const [path, evidence] of [['refunds', false], ['refund-evidence', true]] as const) {
  financeRouter.get('/orders/:id/' + path, endpoint(async (db, req, res) => {
    rejectBody(req);
    const paging = page(fields(req.query, pageKeys));
    res.json(await catalogWrite(db, res.locals.adminSession, tx => orderRefunds(tx, uuid(req.params.id), paging, evidence)));
  }));
}
financeRouter.get('/orders/:id/actions', endpoint(async (db, req, res) => {
  rejectBody(req);
  const paging = page(fields(req.query, pageKeys));
  res.json(await catalogWrite(db, res.locals.adminSession, tx => orderActions(tx, uuid(req.params.id), paging)));
}));
financeRouter.get('/receipt-conflicts', endpoint(async (db, req, res) => {
  rejectBody(req);
  const query = fields(req.query, [...pageKeys, 'open', 'orderId']);
  const open = option(query.open, ['true', 'false'] as const);
  res.json(await catalogWrite(db, res.locals.adminSession, tx =>
    listConflicts(tx, page(query), open === undefined ? undefined : open === 'true', optionalId(query.orderId))));
}));
financeRouter.get('/receipt-conflicts/:id', endpoint(async (db, req, res) => {
  rejectBody(req);
  fields(req.query, []);
  res.json(await catalogWrite(db, res.locals.adminSession, tx => readConflict(tx, uuid(req.params.id))));
}));


const json = express.json({ limit: '8kb', inflate: false });
financeRouter.post('/receipt-conflicts/:id/resolutions', json, endpoint(async (db, req, res) => {
  fields(req.query, []);
  const { target, reason, ticketId } = actionInput(req.body, 'outcome');
  const outcome = option(target.outcome, Object.values(FinancialConflictResolution));
  if (!outcome) invalid();
  const response = await resolveConflict(db, res.locals.adminSession, uuid(req.params.id), outcome, {
    reason, ticketId, key: subscriptionIdempotencyKey(req.get('Idempotency-Key')),
  });
  res.status(response.status).json(response.body);
}));
for (const [path, approve] of [['delivery-approvals', true], ['delivery-declines', false]] as const) {
  financeRouter.post('/orders/:id/' + path, json, endpoint(async (db, req, res) => {
    fields(req.query, []);
    const { target, reason, ticketId } = actionInput(req.body, 'receiptId');
    const result = await decideDelivery(db, res.locals.adminSession, uuid(req.params.id), uuid(target.receiptId), approve, {
      reason, ticketId, key: subscriptionIdempotencyKey(req.get('Idempotency-Key')),
    });
    res.status(result.status).json(result.body);
  }));
}
financeRouter.use(handleBodyError);
