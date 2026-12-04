export const openApiDocument = {
  openapi: '3.0.3',
  info: {
    title: 'CIN+ API',
    version: '0.1.0',
    description: 'مستندات رابط برنامه‌نویسی بک‌اند سین‌پلاس.',
  },
  paths: {
    '/health': {
      get: {
        summary: 'بررسی پاسخ‌گویی سرور HTTP',
        responses: {
          '200': {
            description: 'سرور HTTP در حال پاسخ‌گویی است.',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['status'],
                  properties: {
                    status: { type: 'string', enum: ['ok'] },
                  },
                },
                example: { status: 'ok' },
              },
            },
          },
        },
      },
    },
  },
} as const;
