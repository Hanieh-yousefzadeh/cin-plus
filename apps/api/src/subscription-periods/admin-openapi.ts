import { adminSecurity, errors, jsonBody, jsonResponse, pathId } from '../catalog/openapi.ts';

const id = { type: 'string', format: 'uuid' };
const date = { type: 'string', format: 'date-time', nullable: true };
const duration = {
  type: 'object', additionalProperties: false, required: ['value', 'unit'],
  properties: {
    value: { type: 'integer', minimum: 1, maximum: 2147483647 },
    unit: { type: 'string', enum: ['month', 'year'] },
  },
  description: 'مدت تقویمی میلادی در تهران. مدت باید در بازهٔ تاریخ قابل نمایش جا شود.',
};

function operation(summary: string, action: 'grant' | 'extend') {
  const properties = {
    periodId: id, userId: id, operation: { type: 'string', enum: [action] }, duration, startsAt: date, endsAt: date,
  };
  const result = { type: 'object', additionalProperties: false, required: Object.keys(properties), properties };
  return { post: {
    summary, security: adminSecurity,
    parameters: [pathId('userId'), { name: 'Idempotency-Key', in: 'header', required: true, schema: id }],
    requestBody: jsonBody({
      duration, reason: { type: 'string', minLength: 1, maxLength: 1000 }, ticketId: id,
    }, ['duration', 'reason']),
    responses: {
      ...errors,
      '200': jsonResponse('بازپخش نتیجهٔ ثبت‌شده برای همان کلید و ورودی.', result),
      '201': jsonResponse('دوره ثبت شد. برای حساب مسدود، آغاز و پایان پس از رفع مسدودی تعیین می‌شوند.', result),
    },
  } };
}

export const adminSubscriptionPeriodPaths = {
  '/admin/users/{userId}/subscription-grants': operation('اعطای دورهٔ دستی اشتراک', 'grant'),
  '/admin/users/{userId}/subscription-extensions': operation('تمدید اشتراک با افزودن دورهٔ دستی به انتهای صف', 'extend'),
};
