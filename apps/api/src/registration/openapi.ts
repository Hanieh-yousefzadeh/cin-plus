const registrationId = { type: 'string', format: 'uuid' } as const;
const registrationIdParameter = { in: 'path', name: 'registrationId', required: true, schema: registrationId } as const;
const invalid = { $ref: '#/components/responses/AuthError' } as const;
const dispatchResponses = {
  '202': {
    description: 'درخواست ارسال کد پذیرفته شد.',
    content: {
      'application/json': {
        schema: { type: 'object', required: ['registrationId'], properties: { registrationId } },
      },
    },
  },
  '400': invalid,
  '429': {
    description: 'ارسال در حال حاضر مجاز نیست.',
    headers: { 'Retry-After': { schema: { type: 'integer', minimum: 1 }, description: 'زمان انتظار برحسب ثانیه.' } },
  },
  '503': {
    description: 'ارسال در دسترس نیست. در خطای ارسال، شناسهٔ تلاش برای درخواست مجدد برگردانده می‌شود.',
    content: {
      'application/json': {
        schema: { type: 'object', required: ['error'], properties: { error: { type: 'string' }, registrationId } },
      },
    },
  },
} as const;

export const registrationPaths = {
  '/auth/registration': {
    post: {
      summary: 'شروع ثبت‌نام و ارسال کد تأیید موبایل',
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              required: ['username', 'mobile', 'email', 'password', 'passwordConfirmation'],
              properties: {
                username: { type: 'string', maxLength: 254 },
                mobile: { type: 'string', example: '+989120000000' },
                password: { type: 'string', format: 'password' },
                passwordConfirmation: { type: 'string', format: 'password' },
                email: { type: 'string', format: 'email' },
              },
            },
          },
        },
      },
      responses: { ...dispatchResponses, '413': invalid, '415': invalid },
    },
  },
  '/auth/registration/{registrationId}/resend': {
    post: {
      summary: 'درخواست دوبارهٔ کد تأیید موبایل',
      parameters: [registrationIdParameter],
      responses: dispatchResponses,
    },
  },
  '/auth/registration/{registrationId}/verify': {
    post: {
      summary: 'تأیید موبایل و ساخت حساب کاربر',
      parameters: [registrationIdParameter],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: { type: 'object', required: ['code'], properties: { code: { type: 'string', pattern: '^[0-9]{6}$' } } },
          },
        },
      },
      responses: {
        '201': {
          description: 'حساب ساخته شد.',
          content: {
            'application/json': {
              schema: { type: 'object', required: ['status'], properties: { status: { type: 'string', enum: ['registered'] } } },
            },
          },
        },
        '400': invalid,
        '409': invalid,
        '413': invalid,
        '415': invalid,
        '503': invalid,
      },
    },
  },
} as const;
