const authError = { $ref: '#/components/responses/AuthError' } as const;
const noStore = { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } } as const;
const identity = {
  username: { type: 'string', maxLength: 254 },
  email: { type: 'string', format: 'email' },
} as const;
const sessionResponses = {
  '200': {
    description: 'نشست کاربر عادی ایجاد شد. توکن در همین پاسخ برمی‌گردد.',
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
  '400': authError, '401': authError, '413': authError, '415': authError, '500': authError, '503': authError,
} as const;
const accepted = {
  description: 'درخواست پذیرفته شد.',
  headers: noStore,
  content: {
    'application/json': {
      schema: { type: 'object', required: ['status'], properties: { status: { type: 'string', enum: ['accepted'] } } },
    },
  },
} as const;

function requestBody(required: string[], properties: Record<string, object>) {
  return {
    required: true,
    content: { 'application/json': { schema: { type: 'object', required, properties } } },
  };
}

export const userAuthPaths = {
  '/auth/login': {
    post: {
      summary: 'ورود با نام کاربری، ایمیل ثبت‌شده و رمز همان حساب',
      requestBody: requestBody(['username', 'email', 'password'], {
        ...identity, password: { type: 'string', format: 'password' },
      }),
      responses: sessionResponses,
    },
  },
  '/auth/login/otp': {
    post: {
      summary: 'درخواست یا ارسال مجدد OTP ورود به موبایل ثبت‌شده',
      requestBody: requestBody(['username', 'email'], identity),
      responses: { '202': accepted, '400': authError, '413': authError, '415': authError, '503': authError },
    },
  },
  '/auth/login/otp/verify': {
    post: {
      summary: 'تأیید OTP ورود و صدور نشست کاربر',
      requestBody: requestBody(['username', 'email', 'code'], {
        ...identity, code: { type: 'string', pattern: '^[0-9]{6}$' },
      }),
      responses: sessionResponses,
    },
  },
  '/auth/logout': {
    post: {
      summary: 'ابطال نشست جاری کاربر عادی',
      security: [{ userBearer: [] }],
      responses: {
        '204': { description: 'نشست جاری باطل شد.', headers: noStore },
        '401': authError, '500': authError, '503': authError,
      },
    },
  },
  '/auth/password/change': {
    post: {
      summary: 'تغییر رمز حساب کاربر عادی با رمز فعلی',
      security: [{ userBearer: [] }],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              additionalProperties: false,
              required: ['currentPassword', 'newPassword'],
              properties: {
                currentPassword: { type: 'string', format: 'password', minLength: 1, description: 'حداکثر ۱۰۲۴ بایت.' },
                newPassword: { type: 'string', format: 'password', minLength: 1, description: 'حداکثر ۱۰۲۴ بایت.' },
              },
            },
          },
        },
      },
      responses: {
        '204': { description: 'رمز تغییر کرد و همهٔ نشست‌های حساب باطل شدند. ورود مجدد لازم است.', headers: noStore },
        '400': authError, '401': authError, '413': authError, '415': authError, '500': authError, '503': authError,
      },
    },
  },
  '/auth/password-recovery': {
    post: {
      summary: 'درخواست بازیابی رمز حساب عادی از طریق ایمیل ثبت‌شده',
      requestBody: requestBody(['identifierType', 'identifier', 'captcha'], {
        identifierType: { type: 'string', enum: ['username', 'email'] },
        identifier: { type: 'string' }, captcha: { type: 'string' },
      }),
      responses: { '202': accepted, '400': authError, '413': authError, '415': authError, '503': authError },
    },
  },
  '/auth/password-recovery/reset': {
    post: {
      summary: 'مصرف توکن بازیابی، تغییر رمز و ابطال نشست‌های حساب عادی',
      requestBody: requestBody(['token', 'password', 'passwordConfirmation'], {
        token: { type: 'string', pattern: '^[A-Za-z0-9_-]{43}$' },
        password: { type: 'string', format: 'password' }, passwordConfirmation: { type: 'string', format: 'password' },
      }),
      responses: {
        '204': { description: 'رمز تغییر کرد.', headers: noStore },
        '400': authError, '413': authError, '415': authError, '503': authError,
      },
    },
  },
} as const;
