import { decideDelivery } from './delivery.js';
import { resolveConflict } from './actions.js';
import { FinancialConflictResolution } from '../generated/prisma/enums.js';
import { subscriptionIdempotencyKey } from '../subscription-orders/input.js';
import express from 'express';
import { fields, invalid, uuid } from '../catalog/input.js';
import { endpoint } from '../catalog/routes.js';
import { catalogWrite } from '../catalog/service.js';
import { requireAdminSession } from '../admin-auth/routes.js';
import { handleBodyError, noStore, rejectBody } from '../interactions/routes.js';
import { actionInput, option, optionalId, orderQuery, page, pageKeys } from './input.js';
import { listConflicts, listOrders, orderActions, orderActivity, orderRefunds, readConflict, readOrder } from './queries.js';

export const financeRouter = express.Router();
financeRouter.use(noStore, requireAdminSession);
financeRouter.get('/orders', endpoint(async (db, req, res) => {
  rejectBody(req);
  const input = orderQuery(req.query);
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
