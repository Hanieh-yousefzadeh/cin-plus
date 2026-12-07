import express from 'express';
import { requireAdminSession } from '../admin-auth/routes.js';
import { CatalogError, fields, uuid } from '../catalog/input.js';
import { endpoint } from '../catalog/routes.js';
import { catalogWrite } from '../catalog/service.js';
import { favoritePage } from '../interactions/input.js';
import { handleBodyError, noStore, rejectBody } from '../interactions/routes.js';
import { asUser } from '../interactions/service.js';
import { requireUserSession } from '../user-auth/routes.js';
import type { MediaStorage } from '../media/storage.js';
import { attachmentSettings, attachmentSettingsInput, findAttachment, setAttachmentSettings,
  streamAttachment, supportAttachmentErrors, withMessageInput } from './attachments.js';
import { deliverSupportReply, type SupportReplySenders } from './delivery.js';
import { supportMessageInput, supportReplyInput } from './input.js';
import { closeTicket, createTicket, listMessages, listTickets, readTicket, reopenTicket, sendMessage } from './service.js';

const json = express.json({ limit: '64kb', inflate: false });
const ticket = '/tickets/:ticketId';
const messages = ticket + '/messages';
export function createSupportRouters(storage?: MediaStorage, senders?: SupportReplySenders) {
  const userSupportRouter = express.Router();
  const adminSupportRouter = express.Router();
  userSupportRouter.use(noStore, requireUserSession);
  adminSupportRouter.use(noStore, requireAdminSession);

  userSupportRouter.post('/tickets', json, endpoint(async (db, req, res) => {
    fields(req.query, []);
    const result = await withMessageInput(db, req, storage, (input, files) =>
      asUser(db, res.locals.userSession, (tx, owner) => createTicket(tx, owner, supportMessageInput(input), files)));
    res.status(201).json(result);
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
    const session = res.locals.userSession;
    if (req.is('multipart/form-data')) {
      const current = await asUser(db, session, (tx, owner) => readTicket(tx, id, owner));
      if (current.status === 'CLOSED') throw new CatalogError(409, 'Support ticket is closed.');
    }
    const result = await withMessageInput(db, req, storage, (input, files) =>
      asUser(db, session, (tx, user) => sendMessage(tx, id, { user }, supportMessageInput(input), files)));
    res.status(201).json(result);
  }));
  adminSupportRouter.post(messages, json, endpoint(async (db, req, res) => {
    fields(req.query, []);
    const id = uuid(req.params.ticketId);
    const session = res.locals.adminSession;
    if (req.is('multipart/form-data')) {
      const current = await catalogWrite(db, session, tx => readTicket(tx, id));
      if (current.status === 'CLOSED') throw new CatalogError(409, 'Support ticket is closed.');
    }
    const { message, channel } = await withMessageInput(db, req, storage, async (input, files) => {
      const { body, deliveryChannel } = supportReplyInput(input);
      const message = await catalogWrite(db, session, tx =>
        sendMessage(tx, id, { admin: session.admin_id }, body, files, deliveryChannel));
      return { message, channel: deliveryChannel };
    }, ['body', 'deliveryChannel']);
    const delivery = channel ? await deliverSupportReply(db, senders, channel, message, id) : null;
    res.status(201).json({ ...message, delivery });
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
  const download = ticket + '/attachments/:attachmentId';
  userSupportRouter.get(download, endpoint(async (db, req, res) => {
    rejectBody(req);
    fields(req.query, []);
    const ticketId = uuid(req.params.ticketId);
    const attachmentId = uuid(req.params.attachmentId);
    const attachment = await asUser(db, res.locals.userSession, (tx, owner) => findAttachment(tx, ticketId, attachmentId, owner));
    await streamAttachment(res, storage, attachment);
  }));
  adminSupportRouter.get(download, endpoint(async (db, req, res) => {
    rejectBody(req);
    fields(req.query, []);
    const ticketId = uuid(req.params.ticketId);
    const attachmentId = uuid(req.params.attachmentId);
    const attachment = await catalogWrite(db, res.locals.adminSession, tx => findAttachment(tx, ticketId, attachmentId));
    await streamAttachment(res, storage, attachment);
  }));
  adminSupportRouter.get('/attachment-settings', endpoint(async (db, req, res) => {
    rejectBody(req);
    fields(req.query, []);
    res.json(await catalogWrite(db, res.locals.adminSession, attachmentSettings));
  }));
  adminSupportRouter.patch('/attachment-settings', json, endpoint(async (db, req, res) => {
    fields(req.query, []);
    const input = attachmentSettingsInput(req.body);
    res.json(await catalogWrite(db, res.locals.adminSession, tx => setAttachmentSettings(tx, input)));
  }));
  userSupportRouter.use(supportAttachmentErrors, handleBodyError);
  adminSupportRouter.use(supportAttachmentErrors, handleBodyError);
  return { userSupportRouter, adminSupportRouter };
}
