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
    description: 'این عملیات بدنه ندارد. ایجاد نشست درگاه به معنای تأیید پرداخت نیست. نتیجهٔ نامعلوم سفارش را منقضی می‌کند. برای تلاش تازه سفارش تازه لازم است.',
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
  '/me/subscription-orders/{orderId}/payment-attempts/{attemptId}/verify': { post: {
    summary: 'استعلام نتیجهٔ تلاش پرداخت اشتراک',
    description: 'درخواست بدنه ندارد. نتیجه مستقل از بازگشت مرورگر از درگاه استعلام می‌شود. لغو درگاه، انقضای تلاش یا نتیجهٔ نامعلوم سفارش را منقضی می‌کند. رسید معتبر دیرهنگام به بررسی پشتیبانی می‌رود. در صورت رفع مسدودی، بازپخش می‌تواند رسیدِ در انتظار رفع مسدودی را با بررسی دوبارهٔ شرایط تحویل دهد.',
    security: [{ userBearer: [] }],
    parameters: [pathId('orderId'), pathId('attemptId')],
    responses: {
      ...errors,
      '200': jsonResponse('نتیجهٔ ثبت و تحویل پرداخت.', {
        type: 'object', additionalProperties: false, required: ['attemptId', 'status'],
        properties: { attemptId: uuid, status: { type: 'string', enum: [
          'unverified', 'failed', 'cancelled', 'expired', 'waiting_for_unblock', 'support_review', 'delivered',
        ] } },
      }),
      '404': jsonResponse('تلاش پرداخت به این سفارش تعلق ندارد یا قابل مشاهده نیست.', error),
      '409': jsonResponse('شواهد درگاه با تلاش پرداخت تطبیق ندارد.', error),
      '503': jsonResponse('استعلام درگاه موقتاً در دسترس نیست.', error),
    },
  } },
};
