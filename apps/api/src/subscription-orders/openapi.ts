import { errors, jsonBody, jsonResponse } from '../catalog/openapi.js';
import { SubscriptionOrderStatus, SubscriptionPlanTerm } from '../generated/prisma/enums.js';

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

export const subscriptionOrderPaths = {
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
  } },
};
