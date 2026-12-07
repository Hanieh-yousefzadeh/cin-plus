import express from 'express';
import { fields, uuid } from '../catalog/input.js';
import { endpoint } from '../catalog/routes.js';
import { catalogWrite } from '../catalog/service.js';
import { requireAdminSession } from '../admin-auth/routes.js';
import { noStore, rejectBody } from '../interactions/routes.js';
import { option, optionalId, orderQuery, page, pageKeys } from './input.js';
import { listConflicts, listOrders, orderActivity, orderExists, readConflict, readOrder } from './queries.js';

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
financeRouter.get('/orders/:id/actions', endpoint(async (db, req, res) => {
  rejectBody(req);
  page(fields(req.query, pageKeys));
  await catalogWrite(db, res.locals.adminSession, tx => orderExists(tx, uuid(req.params.id)));
  res.json({ items: [], nextCursor: null });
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
