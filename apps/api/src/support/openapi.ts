import { adminSecurity, errors, jsonBody, jsonResponse, pathId } from '../catalog/openapi.js';
import { messageLimit } from './input.js';

const userSecurity = [{ userBearer: [] }];
const ticketId = pathId('ticketId');
const id = { type: 'string', format: 'uuid' };
const date = { type: 'string', format: 'date-time' };
const after = { name: 'after', in: 'query', schema: id, description: 'نشانگر صفحهٔ قبلی' };
const limit = { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } };
const body = { type: 'string', minLength: 1, maxLength: messageLimit };
const messageInput = jsonBody({ body }, ['body']);
const ticket = { type: 'object', required: ['id', 'status', 'created_at', 'closed_at'], properties: {
  id, status: { type: 'string', enum: ['OPEN', 'CLOSED'] }, created_at: date, closed_at: { ...date, nullable: true },
} };
const message = { type: 'object', required: ['id', 'body', 'created_at', 'sender'], properties: {
  id, body, created_at: date, sender: { type: 'string', enum: ['user', 'admin'] },
} };
const adminTicket = { ...ticket, required: [...ticket.required, 'requester'], properties: {
  ...ticket.properties, requester: { oneOf: [
    { type: 'object', required: ['username'], additionalProperties: false, properties: { username: { type: 'string' } } },
    { type: 'object', required: ['label'], additionalProperties: false, properties: { label: { type: 'string', enum: ['حساب حذف‌شده'] } } },
  ] },
} };
const page = (entry: object) => ({ type: 'object', required: ['items', 'nextCursor'], properties: {
  items: { type: 'array', items: entry }, nextCursor: { ...id, nullable: true },
} });
const ok = (entry: object) => ({ ...errors, '200': jsonResponse('نتیجه', entry) });
const created = (entry: object) => ({ ...errors, '201': jsonResponse('ثبت شد', entry) });
const done = { ...errors, '204': { description: 'انجام شد.' } };

export const supportPaths = {
  '/me/support/tickets': {
    get: { summary: 'تیکت‌های کاربر', security: userSecurity, parameters: [after, limit], responses: ok(page(ticket)) },
    post: { summary: 'ثبت تیکت و پیام اول', security: userSecurity, requestBody: messageInput,
      responses: created({ ...ticket, required: [...ticket.required, 'message'], properties: { ...ticket.properties, message } }) },
  },
  '/me/support/tickets/{ticketId}': {
    get: { summary: 'جزئیات تیکت کاربر', security: userSecurity, parameters: [ticketId], responses: ok(ticket) },
  },
  '/me/support/tickets/{ticketId}/messages': {
    get: { summary: 'تاریخچهٔ تیکت کاربر', security: userSecurity, parameters: [ticketId, after, limit], responses: ok(page(message)) },
    post: { summary: 'پیام تازه در تیکت باز', security: userSecurity, parameters: [ticketId], requestBody: messageInput,
      responses: created(message) },
  },
  '/me/support/tickets/{ticketId}/reopen': {
    post: { summary: 'بازگشایی تیکت توسط صاحب آن', security: userSecurity, parameters: [ticketId], responses: done },
  },
  '/admin/support/tickets': {
    get: { summary: 'فهرست تیکت‌ها برای مدیر', security: adminSecurity, parameters: [after, limit], responses: ok(page(adminTicket)) },
  },
  '/admin/support/tickets/{ticketId}': {
    get: { summary: 'جزئیات تیکت برای مدیر', security: adminSecurity, parameters: [ticketId], responses: ok(adminTicket) },
  },
  '/admin/support/tickets/{ticketId}/messages': {
    get: { summary: 'تاریخچهٔ تیکت برای مدیر', security: adminSecurity, parameters: [ticketId, after, limit], responses: ok(page(message)) },
    post: { summary: 'پاسخ مدیر در تیکت باز', security: adminSecurity, parameters: [ticketId], requestBody: messageInput,
      responses: created(message) },
  },
  '/admin/support/tickets/{ticketId}/close': {
    post: { summary: 'بستن تیکت توسط مدیر', security: adminSecurity, parameters: [ticketId], responses: done },
  },
};
