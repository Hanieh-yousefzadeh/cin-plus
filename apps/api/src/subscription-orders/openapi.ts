import { errors, jsonBody, jsonResponse } from '../catalog/openapi.js';
import { SubscriptionOrderStatus, SubscriptionPlanTerm } from '../generated/prisma/enums.js';
import { visibleOrderStatuses } from './history.js';

const uuid = { type: 'string', format: 'uuid' };
const timestamp = { type: 'string', format: 'date-time' };
const errorSchema = { $ref: '#/components/schemas/AuthError' };
const properties = {
  id: uuid,
  planId: uuid,
  planName: { type: 'string' },
  term: { type: 'string', enum: Object.values(SubscriptionPlanTerm) },
  priceToman: { type: 'string', pattern: '^[1-9][0-9]*$', description: 'مبلغ ثابت سفارش به تومان، به‌شکل رشتهٔ ده‌دهی.' },
  unit: { type: 'string', enum: ['toman'] },
  status: { type: 'string', enum: Object.values(SubscriptionOrderStatus) },
  createdAt: timestamp,
  paymentStartDeadline: { ...timestamp, description: 'مهلت آغاز تلاش پرداخت، ۱۵ دقیقه پس از ثبت سفارش.' },
};
const receipt = { type: 'object', additionalProperties: false, required: Object.keys(properties), properties };
const historyProperties = {
  id: uuid, planName: properties.planName, term: properties.term,
  paidAmountToman: { ...properties.priceToman, nullable: true,
    description: 'مبلغ پرداخت‌شده به تومان، به‌شکل رشتهٔ ده‌دهی. از رسید منتخب یا مبلغ یکتای تأییدشده به‌دست می‌آید. برای سفارش لغوشده یا مبلغ نامشخص، null است.' },
  createdAt: timestamp, status: { type: 'string', enum: visibleOrderStatuses },
};
const historyItem = { type: 'object', additionalProperties: false, required: Object.keys(historyProperties), properties: historyProperties };
const privateReadErrors = { '400': errors['400'], '401': errors['401'], '500': errors['500'], '503': errors['503'] };

export const subscriptionOrderPaths = {
  '/me/subscription-orders/{orderId}/cancel': { post: {
    summary: 'لغو سفارش پیش از آغاز پرداخت قابل پیگیری',
    description: 'تلاش‌های ناموفق قبلی حفظ می‌شوند. تلاش در جریان یا با نتیجهٔ نامعلوم از این مسیر لغو نمی‌شود.',
    security: [{ userBearer: [] }],
    parameters: [{ name: 'orderId', in: 'path', required: true, schema: uuid }],
    responses: { ...privateReadErrors, '204': { description: 'سفارش لغو شده است.' },
      '404': errors['404'], '409': errors['409'] },
  } },
  '/me/subscription-orders': { post: {
    summary: 'ثبت سفارش اشتراک',
    security: [{ userBearer: [] }],
    parameters: [{
      name: 'Idempotency-Key', in: 'header', required: true, schema: uuid,
      description: 'شناسهٔ UUID درخواست ثبت سفارش در محدودهٔ همین حساب.',
    }],
    requestBody: jsonBody({ planId: uuid }, ['planId']),
    responses: {
      ...errors,
      '200': jsonResponse('بازپخش سفارش موجود با همان کلید و همان پلن. پس از رفع مسدودی، بازپخش به نشست تازه نیاز دارد.', receipt),
      '201': jsonResponse('سفارش در انتظار پرداخت ثبت شد.', receipt),
      '401': jsonResponse('نشست کاربری معتبر لازم است. حساب مسدود یا حذف‌شده و نشست مدیر پذیرفته نمی‌شوند.', errorSchema),
      '404': jsonResponse('پلن انتخابی وجود ندارد.', errorSchema),
      '409': jsonResponse('کلید با پلن دیگری استفاده شده، پلن غیرفعال است یا صف خریداری‌شده پر است.', errorSchema),
    },
  }, get: {
    summary: 'تاریخچهٔ سفارش‌های اشتراک کاربر',
    security: [{ userBearer: [] }],
    parameters: [
      { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } },
      { name: 'after', in: 'query', schema: uuid, description: 'مقدار nextCursor صفحهٔ قبل.' },
    ],
    responses: {
      ...privateReadErrors,
      '200': jsonResponse('سفارش‌های قابل نمایش به ترتیب ثبت از تازه به قدیم.', {
        type: 'object', additionalProperties: false, required: ['items', 'nextCursor'],
        properties: { items: { type: 'array', items: historyItem }, nextCursor: { ...uuid, nullable: true } },
      }),
    },
  } },
  '/me/subscription-orders/{orderId}': { get: {
    summary: 'جزئیات سفارش اشتراک متعلق به کاربر',
    security: [{ userBearer: [] }],
    parameters: [{ name: 'orderId', in: 'path', required: true, schema: uuid }],
    responses: {
      ...privateReadErrors, '404': jsonResponse('سفارش قابل نمایش یافت نشد.', errorSchema),
      '200': jsonResponse('جزئیات سفارش اشتراک.', historyItem),
    },
  } },
};
