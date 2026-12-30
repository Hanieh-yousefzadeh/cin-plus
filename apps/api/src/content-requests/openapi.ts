import { adminSecurity, jsonBody, jsonResponse, pathId } from '../catalog/openapi.ts';
import { requestDescriptionLimit, requestTitleLimit } from './input.ts';

const error = { $ref: '#/components/responses/AuthError' };
const errors = { '400': error, '401': error, '500': error, '503': error };
const bodyErrors = { '413': error, '415': error };
const id = { type: 'string', format: 'uuid' };
const kind = { type: 'string', enum: ['movie', 'series'] };
const year = { type: 'integer', minimum: 1, maximum: 9999, nullable: true };
const title = { type: 'string', minLength: 1, maxLength: requestTitleLimit };
const description = { type: 'string', minLength: 1, maxLength: requestDescriptionLimit, nullable: true };
const receipt = { type: 'object', additionalProperties: false, required: ['id'], properties: { id } };

const status = { type: 'string', enum: ['pending', 'accepted', 'rejected'] };
const decision = { type: 'string', enum: ['accepted', 'rejected'] };
const timestamp = { type: 'string', format: 'date-time' };
const groupId = pathId('groupId');
const limit = { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } };
const after = { name: 'after', in: 'query', schema: { type: 'string' }, description: 'نشانگر nextCursor صفحهٔ قبلی.' };
const adminErrors = { ...errors, '404': error };
const group = {
  type: 'object', required: ['id', 'normalized_title', 'kind', 'year', 'status', 'created_at', 'decided_at', 'requestCount'],
  properties: {
    id, normalized_title: title, kind, year, status, created_at: timestamp, decided_at: { ...timestamp, nullable: true },
    requestCount: { type: 'integer', minimum: 0 },
  },
};
const requester = { oneOf: [
  { type: 'object', additionalProperties: false, required: ['username'], properties: { username: { type: 'string' } } },
  { type: 'object', additionalProperties: false, required: ['label'], properties: { label: { type: 'string', enum: ['حساب حذف‌شده'] } } },
] };
const requestEntry = {
  type: 'object', required: ['id', 'title', 'description', 'created_at', 'requester'],
  properties: { id, title, description, created_at: timestamp, requester },
};

export const feedbackPageParameters = [
  { name: 'kind', in: 'query', schema: kind, description: 'Requires page.' },
  { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 999999999 },
    description: 'Use numbered pagination instead of after.' },
  ...['from', 'to'].map(name => ({ name, in: 'query', schema: { type: 'string', format: 'date' },
    description: 'Inclusive UTC calendar date. Requires page.' })),
];
export const feedbackPageProperties = {
  page: { type: 'integer', minimum: 1 }, pageCount: { type: 'integer', minimum: 0 }, total: { type: 'integer', minimum: 0 },
};

function page(items: typeof group | typeof requestEntry) {
  return {
    type: 'object', required: ['items', 'nextCursor'],
    properties: { items: { type: 'array', items }, nextCursor: { type: 'string', nullable: true } },
  };
}

export const contentRequestPaths = {
  '/me/content-requests': { post: {
    summary: 'ثبت درخواست فیلم یا سریال',
    security: [{ userBearer: [] }],
    requestBody: jsonBody({ title, kind, year, description }, ['title', 'kind']),
    responses: { ...errors, ...bodyErrors, '409': error,
      '201': jsonResponse('رسید ثبت تازه', receipt),
      '200': jsonResponse('رسید ثبت قبلی همین کاربر در گروه در انتظار', receipt),
    },
  } },
  '/admin/content-requests': { get: {
    summary: 'فهرست گروه‌های درخواست برای مدیر',
    description: 'ترتیب از شمار بیشتر به کمتر، سپس شناسهٔ صعودی است. شمار و رتبه با ثبت تازه تغییر می‌کند.',
    security: adminSecurity, parameters: [after, limit, ...feedbackPageParameters,
      { name: 'status', in: 'query', schema: { type: 'string', enum: ['pending', 'accepted', 'rejected'] }, description: 'Requires page.' }],
    responses: { ...errors, '200': jsonResponse('صفحهٔ گروه‌ها', { ...page(group), properties: { ...page(group).properties, ...feedbackPageProperties } }) },
  } },
  '/admin/content-requests/{groupId}/requests': { get: {
    summary: 'فهرست درخواست‌دهندگان یک گروه برای مدیر',
    security: adminSecurity, parameters: [groupId, after, limit],
    responses: { ...adminErrors, '200': jsonResponse('صفحهٔ درخواست‌های گروه', page(requestEntry)) },
  } },
  '/admin/content-requests/{groupId}/status': { patch: {
    summary: 'پذیرش یا رد گروه در انتظار',
    description: 'گروه نهایی دوباره باز نمی‌شود و تصمیم آن تغییر نمی‌کند. پذیرش، کاتالوگ را تغییر نمی‌دهد.',
    security: adminSecurity, parameters: [groupId], requestBody: jsonBody({ status: decision }, ['status']),
    responses: { ...adminErrors, ...bodyErrors, '409': error, '204': { description: 'تصمیم ثبت شد.' } },
  } },
};
