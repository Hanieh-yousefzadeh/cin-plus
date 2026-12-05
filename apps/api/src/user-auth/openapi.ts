const authError = { $ref: '#/components/responses/AuthError' } as const;
const noStore = { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } } as const;

export const userAuthPaths = {
  '/auth/login': {
    post: {
      summary: 'ورود کاربر عادی با نام کاربری، موبایل ثبت‌شده و رمز',
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              required: ['username', 'mobile', 'password'],
              properties: {
                username: { type: 'string', maxLength: 254 },
                mobile: { type: 'string', example: '+989120000000' },
                password: { type: 'string', format: 'password', description: 'حداکثر ۱۰۲۴ بایت.' },
                email: { type: 'string', description: 'اختیاری. مقدار غیرخالی باید با ایمیل تأییدشدهٔ همین حساب مطابق باشد.' },
              },
            },
          },
        },
      },
      responses: {
        '200': {
          description: 'نشست کاربر عادی ایجاد شد. توکن در همین پاسخ برگردانده می‌شود.',
          headers: noStore,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['token', 'expiresAt'],
                properties: {
                  token: { type: 'string', pattern: '^[A-Za-z0-9_-]{43}$' },
                  expiresAt: { type: 'string', format: 'date-time' },
                },
              },
            },
          },
        },
        '400': authError,
        '401': authError,
        '413': authError,
        '415': authError,
        '500': authError,
        '503': authError,
      },
    },
  },
  '/auth/logout': {
    post: {
      summary: 'ابطال نشست جاری کاربر عادی',
      security: [{ userBearer: [] }],
      responses: {
        '204': { description: 'نشست جاری باطل شد.', headers: noStore },
        '401': authError,
        '500': authError,
        '503': authError,
      },
    },
  },
} as const;
