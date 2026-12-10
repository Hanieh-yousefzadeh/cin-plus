import express from 'express';
import { requireAdminSession } from '../admin-auth/routes.ts';
import { fields, uuid } from '../catalog/input.ts';
import { endpoint } from '../catalog/routes.ts';
import { catalogWrite } from '../catalog/service.ts';
import { favoritePage } from '../interactions/input.ts';
import { handleBodyError, noStore, rejectBody } from '../interactions/routes.ts';
import { asUser } from '../interactions/service.ts';
import { requireUserSession } from '../user-auth/routes.ts';
import type { MediaStorage } from '../media/storage.ts';
import { type AttachmentInput, attachmentSettings, attachmentSettingsInput, findAttachment, setAttachmentSettings,
  streamAttachment, supportAttachmentErrors, withMessageInput } from './attachments.ts';
import { deliverSupportReply, type SupportReplySenders } from './delivery.ts';
import { messageIdempotencyKey, supportMessageInput, supportReplyInput } from './input.ts';
import { closeTicket, createTicket, listMessages, listTickets, messageSubmission, prepareMessageUpload, readTicket, reopenTicket, sendMessage } from './service.ts';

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
    const result = await withMessageInput(db, req, storage, (input, files, finishWrite) =>
      asUser(db, res.locals.userSession, (tx, owner) => finishWrite(createTicket(tx, owner, supportMessageInput(input), files))));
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
    const key = messageIdempotencyKey(req.get('Idempotency-Key'));
    const session = res.locals.userSession;
    if (req.is('multipart/form-data')) await asUser(db, session, (tx, owner) => readTicket(tx, id, owner));
    const submission = (user: string, input: unknown, files: AttachmentInput[]) =>
      messageSubmission({ user }, key, supportMessageInput(input), files);
    const result = await withMessageInput(db, req, storage, (input, files, finishWrite) =>
      asUser(db, session, (tx, user) => finishWrite(sendMessage(tx, id, submission(user, input, files)), result => result.created)), {
      replay: (input, files) => asUser(db, session, (tx, user) => prepareMessageUpload(tx, id, submission(user, input, files))),
      discard: result => !result.created,
    });
    res.status(result.created ? 201 : 200).json(result.message);
  }));
  adminSupportRouter.post(messages, json, endpoint(async (db, req, res) => {
    fields(req.query, []);
    const id = uuid(req.params.ticketId);
    const key = messageIdempotencyKey(req.get('Idempotency-Key'));
    const session = res.locals.adminSession;
    if (req.is('multipart/form-data')) await catalogWrite(db, session, tx => readTicket(tx, id));
    const submission = (input: unknown, files: AttachmentInput[]) => {
      const { body, deliveryChannel } = supportReplyInput(input);
      return messageSubmission({ admin: session.admin_id }, key, body, files, deliveryChannel);
    };
    const result = await withMessageInput(db, req, storage, async (input, files, finishWrite) => {
      const request = submission(input, files);
      const result = await catalogWrite(db, session, tx => finishWrite(sendMessage(tx, id, request), result => result.created));
      return { ...result, channel: request.channel };
    }, {
      allowedFields: ['body', 'deliveryChannel'],
      replay: async (input, files) => {
        const request = submission(input, files);
        const result = await catalogWrite(db, session, tx => prepareMessageUpload(tx, id, request));
        if (result) return { ...result, channel: request.channel };
      },
      discard: result => !result.created,
    });
    const { message, created, channel, deliveryStatus } = result;
    const delivery = !channel ? null : created
      ? await deliverSupportReply(db, senders, channel, message, id)
      : { channel, status: deliveryStatus };
    res.status(created ? 201 : 200).json({ ...message, delivery });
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
