import { errors, jsonResponse } from '../catalog/openapi.js';
import { periodHistoryStatuses } from './history.js';

const id = { type: 'string', format: 'uuid' };
const date = { type: 'string', format: 'date-time', nullable: true };
const properties = {
  id,
  status: { type: 'string', enum: periodHistoryStatuses },
  startsAt: date,
  endsAt: date,
};
const period = { type: 'object', additionalProperties: false, required: Object.keys(properties), properties };

export const subscriptionPeriodPaths = {
  '/me/subscription-periods': { get: {
    summary: 'تاریخچهٔ دوره‌های خریداری‌شدهٔ اشتراک',
    description: 'دوره‌های فعال، آتی و پایان‌یافتهٔ همین حساب، به ترتیب معکوس جایگاه صف. دوره‌های دستی و باطل‌شده در فهرست نمایش داده نمی‌شوند. تاریخ‌ها UTC هستند و برای دورهٔ فاقد زمان‌بندی نهایی null برمی‌گردند.',
    security: [{ userBearer: [] }],
    parameters: [
      { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } },
      { name: 'after', in: 'query', schema: id, description: 'مقدار nextCursor صفحهٔ قبلی.' },
    ],
    responses: {
      '400': errors['400'], '401': errors['401'], '500': errors['500'], '503': errors['503'],
      '200': jsonResponse('تاریخچهٔ خصوصی دوره‌های اشتراک.', {
        type: 'object', additionalProperties: false, required: ['items', 'nextCursor'],
        properties: { items: { type: 'array', items: period }, nextCursor: { ...id, nullable: true } },
      }),
    },
  } },
};
