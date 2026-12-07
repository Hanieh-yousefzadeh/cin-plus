import express from 'express';
import { requireAdminSession } from '../admin-auth/routes.js';
import { fields, uuid } from '../catalog/input.js';
import { endpoint } from '../catalog/routes.js';
import { catalogWrite } from '../catalog/service.js';
import { favoritePage } from '../interactions/input.js';
import { handleBodyError, noStore, rejectBody } from '../interactions/routes.js';
import { asUser } from '../interactions/service.js';
import { requireUserSession } from '../user-auth/routes.js';
import { supportMessageInput } from './input.js';
import { closeTicket, createTicket, listMessages, listTickets, readTicket, reopenTicket, sendMessage } from './service.js';

const json = express.json({ limit: '64kb', inflate: false });
const ticket = '/tickets/:ticketId';
const messages = ticket + '/messages';
export const userSupportRouter = express.Router();
export const adminSupportRouter = express.Router();
userSupportRouter.use(noStore, requireUserSession);
adminSupportRouter.use(noStore, requireAdminSession);

userSupportRouter.post('/tickets', json, endpoint(async (db, req, res) => {
  fields(req.query, []);
  const body = supportMessageInput(req.body);
  res.status(201).json(await asUser(db, res.locals.userSession, (tx, owner) => createTicket(tx, owner, body)));
}));

userSupportRouter.get('/tickets', endpoint(async (db, req, res) => {
  rejectBody(req);
  const page = favoritePage(req.query);
  res.json(await asUser(db, res.locals.userSession, (tx, owner) => listTickets(tx, page, owner)));
}));
adminSupportRouter.get('/tickets', endpoint(async (db, req, res) => {
  rejectBody(req);
  const page = favoritePage(req.query);
  res.json(await catalogWrite(db, res.locals.adminSession, tx => listTickets(tx, page)));
}));

userSupportRouter.get(ticket, endpoint(async (db, req, res) => {
  rejectBody(req);
  fields(req.query, []);
  const id = uuid(req.params.ticketId);
  res.json(await asUser(db, res.locals.userSession, (tx, owner) => readTicket(tx, id, owner)));
}));
adminSupportRouter.get(ticket, endpoint(async (db, req, res) => {
  rejectBody(req);
  fields(req.query, []);
  const id = uuid(req.params.ticketId);
  res.json(await catalogWrite(db, res.locals.adminSession, tx => readTicket(tx, id)));
}));

userSupportRouter.get(messages, endpoint(async (db, req, res) => {
  rejectBody(req);
  const id = uuid(req.params.ticketId);
  const page = favoritePage(req.query);
  res.json(await asUser(db, res.locals.userSession, (tx, owner) => listMessages(tx, id, page, owner)));
}));
adminSupportRouter.get(messages, endpoint(async (db, req, res) => {
  rejectBody(req);
  const id = uuid(req.params.ticketId);
  const page = favoritePage(req.query);
  res.json(await catalogWrite(db, res.locals.adminSession, tx => listMessages(tx, id, page)));
}));

userSupportRouter.post(messages, json, endpoint(async (db, req, res) => {
  fields(req.query, []);
  const id = uuid(req.params.ticketId);
  const body = supportMessageInput(req.body);
  res.status(201).json(await asUser(db, res.locals.userSession, (tx, user) => sendMessage(tx, id, { user }, body)));
}));
adminSupportRouter.post(messages, json, endpoint(async (db, req, res) => {
  fields(req.query, []);
  const id = uuid(req.params.ticketId);
  const body = supportMessageInput(req.body);
  const session = res.locals.adminSession;
  res.status(201).json(await catalogWrite(db, session, tx => sendMessage(tx, id, { admin: session.admin_id }, body)));
}));

userSupportRouter.post(ticket + '/reopen', endpoint(async (db, req, res) => {
  rejectBody(req);
  fields(req.query, []);
  const id = uuid(req.params.ticketId);
  await asUser(db, res.locals.userSession, (tx, owner) => reopenTicket(tx, id, owner));
  res.status(204).end();
}));
adminSupportRouter.post(ticket + '/close', endpoint(async (db, req, res) => {
  rejectBody(req);
  fields(req.query, []);
  const id = uuid(req.params.ticketId);
  await catalogWrite(db, res.locals.adminSession, tx => closeTicket(tx, id));
  res.status(204).end();
}));
userSupportRouter.use(handleBodyError);
adminSupportRouter.use(handleBodyError);
