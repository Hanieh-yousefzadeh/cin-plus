import { jsonBody, jsonResponse, pathId } from '../catalog/openapi.ts';

const error = { $ref: '#/components/responses/AuthError' };
const publicErrors = { '400': error, '404': error, '500': error, '503': error };
const userErrors = { ...publicErrors, '401': error, '409': error };
const userSecurity = [{ userBearer: [] }];
const itemId = pathId('itemId');
const identifier = { type: 'string', format: 'uuid' };
const count = { type: 'integer', minimum: 0 };

function mutation(summary: string) {
  return {
    summary, security: userSecurity, parameters: [itemId],
    responses: { ...userErrors, '204': { description: 'درخواست انجام شد.' } },
  };
}

export const interactionPaths = {
  '/me/favorites': { get: {
    summary: 'فهرست خصوصی علاقه‌مندی‌ها به ترتیب شناسهٔ اثر',
    security: userSecurity,
    parameters: [
      { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } },
      { name: 'after', in: 'query', schema: identifier, description: 'مقدار nextCursor صفحهٔ قبلی.' },
    ],
    responses: { ...userErrors, '200': jsonResponse('صفحهٔ علاقه‌مندی‌های قابل مشاهده', {
      type: 'object', required: ['items', 'nextCursor'], properties: {
        items: { type: 'array', items: { type: 'object', required: ['id', 'kind', 'title', 'createdAt'], properties: {
          id: identifier, kind: { type: 'string', enum: ['movie', 'series'] }, title: { type: 'string' },
          createdAt: { type: 'string', format: 'date-time' },
        } } },
        nextCursor: { ...identifier, nullable: true },
      },
    }) },
  } },
  '/me/favorites/{itemId}': {
    put: mutation('افزودن فیلم یا سریال به علاقه‌مندی‌ها'),
    delete: mutation('برداشتن فیلم یا سریال از علاقه‌مندی‌ها'),
  },
  '/catalog/items/{itemId}/like': {
    put: mutation('پسندیدن فیلم یا سریال'),
    delete: mutation('برداشتن پسند فیلم یا سریال'),
  },
  '/catalog/items/{itemId}/rating': { put: {
    ...mutation('ثبت یا ویرایش امتیاز صحیح یک تا چهار'),
    requestBody: jsonBody({ score: { type: 'integer', minimum: 1, maximum: 4 } }, ['score']),
    responses: { ...mutation('ثبت یا ویرایش امتیاز').responses, '413': error, '415': error },
  } },
  '/catalog/items/{itemId}/dislike': {
    put: mutation('نپسندیدن فیلم یا سریال'),
    delete: mutation('برداشتن نپسندیدن فیلم یا سریال'),
  },
  '/catalog/items/{itemId}/interactions/me': { get: {
    summary: 'آمار واکنش‌ها و واکنش کاربر به اثر', security: userSecurity, parameters: [itemId],
    responses: { ...userErrors, '200': jsonResponse('آمار واکنش‌ها و واکنش کاربر', {
      type: 'object', required: ['contentLikeCount', 'contentDislikeCount', 'viewerReaction'], properties: {
        contentLikeCount: count,
        contentDislikeCount: count,
        viewerReaction: { type: 'string', nullable: true, enum: ['like', 'dislike', null] },
      },
    }) },
  } },
  '/catalog/items/{itemId}/interactions': { get: {
    summary: 'آمار عمومی تعامل‌های اثر قابل مشاهده', parameters: [itemId],
    responses: { ...publicErrors, '200': jsonResponse('آمار اثر', {
      type: 'object', required: ['contentLikeCount', 'contentDislikeCount', 'ratingAverage', 'ratingCount'], properties: {
        contentLikeCount: count,
        contentDislikeCount: count,
        ratingAverage: { type: 'number', minimum: 1, maximum: 4, nullable: true, description: 'در نبود امتیاز، null برمی‌گردد.' },
        ratingCount: count,
      },
    }) },
  } },
};
