import { errors, jsonResponse, pathId } from '../catalog/openapi.js';
import { PaymentAttemptStatus } from '../generated/prisma/enums.js';

const uuid = { type: 'string', format: 'uuid' };
const properties = {
  id: uuid,
  orderId: uuid,
  status: { type: 'string', enum: Object.values(PaymentAttemptStatus) },
  startedAt: { type: 'string', format: 'date-time' },
  checkoutUrl: { type: 'string', format: 'uri', nullable: true },
};
const attempt = { type: 'object', additionalProperties: false, required: Object.keys(properties), properties };
const error = { $ref: '#/components/schemas/AuthError' };

export const subscriptionPaymentPaths = {
  '/me/subscription-orders/{orderId}/payment-attempts': { post: {
    summary: 'آغاز تلاش پرداخت سفارش اشتراک',
    description: 'این عملیات بدنه ندارد. ایجاد نشست درگاه به معنای تأیید پرداخت نیست. نتیجهٔ نامعلوم از شروع تلاش دیگری برای همین سفارش جلوگیری می‌کند.',
    security: [{ userBearer: [] }],
    parameters: [pathId('orderId'), {
      name: 'Idempotency-Key', in: 'header', required: true, schema: uuid,
      description: 'بازپخش کلید در محدودهٔ حساب، همین تلاش را برمی‌گرداند.',
    }],
    responses: {
      ...errors,
      '200': jsonResponse('وضعیت فعلی تلاش قبلی با همان کلید و سفارش.', attempt),
      '201': jsonResponse('تلاش ثبت شد. در صورت نامعلوم بودن نتیجه یا نبود نشست درگاه، نشانی پرداخت تهی است.', attempt),
      '404': jsonResponse('سفارش قابل مشاهده نیست.', error),
      '409': jsonResponse('کلید برای سفارش دیگری استفاده شده، تلاش حل‌نشده وجود دارد یا سفارش قابل پرداخت نیست.', error),
      '503': jsonResponse('درگاه قابل استفاده نیست.', error),
    },
  } },
};
