import { adminSecurity, errors, jsonBody, jsonResponse, pathId } from '../catalog/openapi.js';
import { maxAttachments, maxMessageBytes } from './attachments.js';
import { formats } from './file-content.js';
import { messageLimit } from './input.js';

const userSecurity = [{ userBearer: [] }];
const ticketId = pathId('ticketId');
const idempotencyKey = { name: 'Idempotency-Key', in: 'header', required: true,
  schema: { type: 'string', format: 'uuid' },
  description: 'برای هر پیام یک UUID بسازید و در تکرار همان درخواست آن را دوباره بفرستید. تکرار همان متن، کانال و پیوست‌ها پیام قبلی را با ۲۰۰ برمی‌گرداند، حتی پس از بسته شدن تیکت. تغییر ورودی با همان کلید ۴۰۹ است.',
};
const id = { type: 'string', format: 'uuid' };
const date = { type: 'string', format: 'date-time' };
const after = { name: 'after', in: 'query', schema: id, description: 'نشانگر صفحهٔ قبلی' };
const limit = { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } };
const body = { type: 'string', minLength: 1, maxLength: messageLimit };
const jsonMessage = jsonBody({ body }, ['body']);
const messageInput = { ...jsonMessage, content: { ...jsonMessage.content, 'multipart/form-data': { schema: {
  type: 'object', additionalProperties: false, required: ['body'],
  properties: { body, attachments: { type: 'array', maxItems: maxAttachments, items: { type: 'string', format: 'binary' },
    description: 'مجموع حداکثر ۳۰٬۰۰۰٬۰۰۰ بایت. سقف هر پیوست و قالب‌های مجاز تابع تنظیمات مدیر است. TXT باید UTF-8 باشد. BOM آغاز فایل مجاز است و فایل خالی یا فقط شامل BOM پذیرفته نمی‌شود. PDF باید ایستا و دارای یک جدول ارجاع کلاسیک باشد.' } },
} } } };
const ticket = { type: 'object', required: ['id', 'status', 'created_at', 'closed_at'], properties: {
  id, status: { type: 'string', enum: ['OPEN', 'CLOSED'] }, created_at: date, closed_at: { ...date, nullable: true },
} };
const format = { type: 'string', enum: formats };
const attachment = { type: 'object', required: ['id', 'format', 'mime_type', 'size_bytes'], properties: {
  id, format, mime_type: { type: 'string' }, size_bytes: { type: 'integer', minimum: 1, maximum: maxMessageBytes },
} };
const message = { type: 'object', required: ['id', 'body', 'created_at', 'sender', 'attachments'], properties: {
  id, body, created_at: date, sender: { type: 'string', enum: ['user', 'admin'] },
  attachments: { type: 'array', items: attachment },
} };
const channel = { type: 'string', enum: ['email', 'sms'] };
const jsonReply = jsonBody({ body, deliveryChannel: channel }, ['body']);
const multipartReply = messageInput.content['multipart/form-data'].schema;
const adminReplyInput = { ...jsonReply, content: { ...jsonReply.content, 'multipart/form-data': {
  schema: { ...multipartReply, properties: { ...multipartReply.properties, deliveryChannel: channel } },
} } };
const adminMessage = { ...message, required: [...message.required, 'delivery'], properties: {
  ...message.properties, delivery: { type: 'object', nullable: true, required: ['channel', 'status'],
    properties: { channel, status: { type: 'string', enum: ['PENDING', 'UNAVAILABLE', 'INELIGIBLE', 'SENT', 'FAILED'] } },
    description: 'پاسخ داخلی مستقل از ارسال ذخیره می‌شود. SENT یعنی سرویس، پذیرش ارسال را تأیید کرده است. پس از توقف فرایند، نتیجه ممکن است PENDING بماند. تکرار همان کلید ارسال تازه‌ای آغاز نمی‌کند.',
  },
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
const posted = (entry: object) => ({
  ...created(entry), '200': jsonResponse('پیام قبلی همان درخواست، بدون ثبت یا ارسال دوباره', entry),
});
const done = { ...errors, '204': { description: 'انجام شد.' } };

const allowedFormats = { type: 'array', uniqueItems: true, maxItems: formats.length, items: format };
const maxFileBytes = { type: 'integer', minimum: 1, maximum: maxMessageBytes, default: 10_000_000 };
const settingsSchema = { type: 'object', required: ['formats', 'max_file_bytes'],
  properties: { formats: allowedFormats, max_file_bytes: maxFileBytes } };
const downloadResponse = { ...errors, '200': {
  description: 'دریافت خصوصی پیوست با Content-Disposition: attachment',
  content: Object.fromEntries(['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'text/plain'].map(type =>
    [type, { schema: { type: 'string', format: 'binary' } }])),
} };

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
    post: { summary: 'پیام تازه در تیکت باز', security: userSecurity, parameters: [ticketId, idempotencyKey], requestBody: messageInput,
      responses: posted(message) },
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
    get: { summary: 'تاریخچهٔ تیکت برای مدیر', security: adminSecurity, parameters: [ticketId, after, limit], responses: ok(page(adminMessage)) },
    post: { summary: 'پاسخ مدیر در تیکت باز با ارسال بیرونی اختیاری', security: adminSecurity, parameters: [ticketId, idempotencyKey], requestBody: adminReplyInput,
      responses: posted(adminMessage) },
  },
  '/admin/support/tickets/{ticketId}/close': {
    post: { summary: 'بستن تیکت توسط مدیر', security: adminSecurity, parameters: [ticketId], responses: done },
  },
  '/me/support/tickets/{ticketId}/attachments/{attachmentId}': {
    get: { summary: 'دریافت خصوصی پیوست توسط مالک تیکت', security: userSecurity,
      parameters: [ticketId, pathId('attachmentId')], responses: downloadResponse },
  },
  '/admin/support/tickets/{ticketId}/attachments/{attachmentId}': {
    get: { summary: 'دریافت خصوصی پیوست توسط مدیر', security: adminSecurity,
      parameters: [ticketId, pathId('attachmentId')], responses: downloadResponse },
  },
  '/admin/support/attachment-settings': {
    get: { summary: 'تنظیمات پیوست پشتیبانی', security: adminSecurity, responses: ok(settingsSchema) },
    patch: { summary: 'تغییر قالب‌ها یا اندازهٔ مجاز پیوست', security: adminSecurity,
      requestBody: jsonBody({ formats: allowedFormats, max_file_bytes: maxFileBytes }), responses: ok(settingsSchema) },
  },
};
