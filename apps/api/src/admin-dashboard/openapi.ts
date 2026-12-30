import { growthRanges, revenueMonths } from './overview.ts';

const error = { $ref: '#/components/responses/AuthError' };
const count = { type: 'integer', minimum: 0 };
const unavailable = { type: 'integer', nullable: true, enum: [null] };
const money = { type: 'string', pattern: '^-?[0-9]+$' };
const record = (properties: Record<string, object>) => ({
  type: 'object', required: Object.keys(properties), properties,
});

export const adminDashboardPaths = {
  '/admin/dashboard': {
    get: {
      summary: 'Read the admin dashboard aggregates',
      description: 'Periods use the Asia/Tehran timezone. Revenue is selected, verified subscription payments less confirmed refunds in the selected period. Visit tracking is unavailable.',
      security: [{ adminBearer: [] }],
      parameters: [
        { name: 'range', in: 'query', schema: { type: 'string', enum: growthRanges, default: '30d' } },
        { name: 'month', in: 'query', schema: { type: 'string', enum: revenueMonths, default: 'current' } },
      ],
      responses: {
        200: { description: 'Live dashboard aggregates.', content: { 'application/json': { schema: record({
          admin: record({ username: { type: 'string' } }),
          metrics: record({ siteVisits: unavailable, activeSubscriptions: count,
            expiredSubscriptions: { ...count, description: 'Eligible accounts with an ended, non-revoked subscription and no active subscription.' },
            newMembers: count, publishedTitles: count }),
          growth: record({
            points: { type: 'array', items: record({ date: { type: 'string', format: 'date' }, registrations: count }) },
            visits: unavailable,
          }),
          revenue: record({ grossToman: money, netToman: money, previousNetToman: money,
            topPlan: { ...record({ name: { type: 'string' }, share: { ...count, maximum: 100 } }), nullable: true } }),
          mostLiked: { type: 'array', maxItems: 5, items: record({
            id: { type: 'string', format: 'uuid' }, title: { type: 'string' }, kind: { type: 'string', enum: ['movie', 'series'] },
            posterPath: { type: 'string', nullable: true }, genres: { type: 'array', items: { type: 'string' } },
            likes: count, views: unavailable,
          }) },
        }) } } },
        400: error, 401: error, 500: error, 503: error,
      },
    },
  },
} as const;
