import { feedbackPageParameters, feedbackPageProperties } from '../content-requests/openapi.ts';
import { adminSecurity, jsonBody, jsonResponse, pathId } from '../catalog/openapi.ts';
import { commentBodyLimit, commentPageSize } from './comment-input.ts';

const error = { $ref: '#/components/responses/AuthError' };
const publicErrors = { '400': error, '404': error, '500': error, '503': error };
const privateErrors = { ...publicErrors, '401': error, '409': error };
const bodyErrors = { '413': error, '415': error };
const id = { type: 'string', format: 'uuid' };
const time = { type: 'string', format: 'date-time' };
const decision = { type: 'string', enum: ['approved', 'rejected'] };
const status = { type: 'string', enum: ['pending', 'approved', 'rejected'] };
const after = { name: 'after', in: 'query', schema: { type: 'string' }, description: 'مقدار nextCursor پاسخ قبلی.' };
const itemId = pathId('itemId');
const commentId = pathId('commentId');
const userSecurity = [{ userBearer: [] }];
const noContent = { description: 'درخواست انجام شد.' };

const baseEntry = {
  type: 'object', required: ['id', 'body', 'created_at'],
  properties: { id, body: { type: 'string', maxLength: commentBodyLimit }, created_at: time },
};
const publicEntry = {
  ...baseEntry, required: [...baseEntry.required, 'commentLikeCount'],
  properties: { ...baseEntry.properties, commentLikeCount: { type: 'integer', minimum: 0 } },
};
const rootEntry = {
  ...publicEntry, required: [...publicEntry.required, 'replies'],
  properties: { ...publicEntry.properties, replies: { type: 'array', items: publicEntry } },
};
const adminEntry = { type: 'object', properties: {
  ...baseEntry.properties, catalog_item_id: id, account_id: id, parent_id: { ...id, nullable: true },
  moderation_status: status, deleted_at: { ...time, nullable: true },
  moderationEvents: { type: 'array', items: { type: 'object', properties: {
    admin_id: id, previous: status, decision, created_at: time,
  } } },
} };
const page = { nextCursor: { type: 'string', nullable: true } };

export const commentPaths = {
  '/catalog/items/{itemId}/comments': {
    get: {
      summary: 'نظرهای تأییدشده و پاسخ‌های قابل مشاهده',
      description: 'هر صفحه حداکثر پنج نظر اصلی از جدیدترین دارد. شمار کل، پاسخ‌های قابل مشاهده را نیز در بر می‌گیرد.',
      parameters: [itemId, after],
      responses: { ...publicErrors, '200': jsonResponse('صفحهٔ نظرها', {
        type: 'object', required: ['items', 'nextCursor', 'commentCount'], properties: {
          ...page, items: { type: 'array', maxItems: commentPageSize, items: rootEntry },
          commentCount: { type: 'integer', minimum: 0 },
        },
      }) },
    },
    post: {
      summary: 'ثبت نظر اصلی یا پاسخ به نظر اصلی قابل مشاهده', security: userSecurity, parameters: [itemId],
      requestBody: jsonBody({ body: { type: 'string', minLength: 1, maxLength: commentBodyLimit }, parentId: id }, ['body']),
      responses: { ...privateErrors, ...bodyErrors, '201': jsonResponse('نظر در انتظار بررسی', {
        type: 'object', required: ['id', 'moderation_status'], properties: { id, moderation_status: { type: 'string', enum: ['pending'] } },
      }) },
    },
  },
  '/catalog/items/{itemId}/comments/{commentId}': { delete: {
    summary: 'حذف نرم نظر توسط نویسنده', security: userSecurity, parameters: [itemId, commentId],
    responses: { ...privateErrors, '204': noContent },
  } },
  '/catalog/items/{itemId}/comments/{commentId}/like': {
    put: { summary: 'پسندیدن نظر قابل مشاهدهٔ کاربر دیگر', security: userSecurity, parameters: [itemId, commentId],
      responses: { ...privateErrors, '204': noContent } },
    delete: { summary: 'برداشتن پسند از نظر قابل مشاهدهٔ کاربر دیگر', security: userSecurity, parameters: [itemId, commentId],
      responses: { ...privateErrors, '204': noContent } },
  },
  '/admin/comments': { get: {
    summary: 'فهرست مدیریتی نظرها و سابقهٔ تصمیم‌ها', security: adminSecurity, parameters: [after, ...feedbackPageParameters,
      { name: 'status', in: 'query', schema: { type: 'string', enum: ['pending', 'approved', 'rejected'] },
        description: 'Requires page. Excludes deleted comments.' }],
    responses: { ...privateErrors, '200': jsonResponse('صفحهٔ نظرها برای مدیر', {
      type: 'object', required: ['items', 'nextCursor'],
      properties: { ...page, ...feedbackPageProperties, items: { type: 'array', maxItems: commentPageSize, items: adminEntry } },
    }) },
  } },
  '/admin/comments/{commentId}/moderation': { patch: {
    summary: 'تأیید یا رد نظر و ثبت هر تغییر در سابقه', security: adminSecurity, parameters: [commentId],
    requestBody: jsonBody({ status: decision }, ['status']),
    responses: { ...privateErrors, ...bodyErrors, '204': noContent },
  } },
};
