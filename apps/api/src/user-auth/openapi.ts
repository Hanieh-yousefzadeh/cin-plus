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

function requestBody(required: string[], properties: Record<string, object>, additionalProperties?: false) {
  return {
    required: true,
    content: { 'application/json': { schema: { type: 'object', required, properties,
      ...(additionalProperties === false && { additionalProperties }),
    } } },
  };
}

function loginBody(
  alternative: Record<string, object>, required: string[], fields: Record<string, object> = {},
) {
  const legacy = requestBody(['username', 'email', ...required], { ...identity, ...fields });
  const current = requestBody([...Object.keys(alternative), ...required], { ...alternative, ...fields }, false);
  return { required: true, content: { 'application/json': { schema: {
    oneOf: [legacy.content['application/json'].schema, current.content['application/json'].schema],
  } } } };
}

const mobileIdentity = { mobile: { type: 'string', maxLength: 64 } };

export const userAuthPaths = {
  '/auth/login': {
    post: {
      summary: 'ورود با نام کاربری یا ایمیل ثبت‌شده و رمز عبور',
      requestBody: loginBody({ identifierType: { type: 'string', enum: ['username', 'email'] },
        identifier: { type: 'string', maxLength: 254 } }, ['password'], {
        password: { type: 'string', format: 'password' },
      }),
      responses: sessionResponses,
    },
  },
  '/auth/login/otp': {
    post: {
      summary: 'درخواست یا ارسال مجدد OTP ورود به موبایل ثبت‌شده',
      requestBody: loginBody(mobileIdentity, []),
      responses: { '202': accepted, '400': authError, '413': authError, '415': authError, '503': authError },
    },
  },
  '/auth/login/otp/verify': {
    post: {
      summary: 'تأیید OTP ورود و صدور نشست کاربر',
      requestBody: loginBody(mobileIdentity, ['code'], {
        code: { type: 'string', pattern: '^[0-9]{6}$' },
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
  '/auth/mobile/change': {
    post: {
      summary: 'ارسال کد تأیید به شمارهٔ موبایل جدید کاربر',
      description: 'شمارهٔ فعلی تا تأیید موفق فعال می‌ماند. کد ۵ دقیقه اعتبار دارد. فاصلهٔ ارسال ۶۰ ثانیه و سقف آن ۳ ارسال در ۱۵ دقیقهٔ متحرک برای حساب و شمارهٔ مقصد است.',
      security: [{ userBearer: [] }],
      requestBody: requestBody(['mobile'], { mobile: { type: 'string', maxLength: 64 } }, false),
      responses: {
        '202': {
          description: 'فرستنده درخواست پیامک را پذیرفت.',
          headers: noStore,
          content: { 'application/json': { schema: {
            type: 'object', required: ['challengeId'], properties: { challengeId: { type: 'string', format: 'uuid' } },
          } } },
        },
        '429': {
          description: 'سقف یا فاصلهٔ زمانی ارسال رعایت نشده است.',
          headers: { ...noStore, 'Retry-After': { schema: { type: 'integer', minimum: 1 } } },
          content: { 'application/json': { schema: { $ref: '#/components/schemas/AuthError' } } },
        },
        '400': authError, '401': authError, '413': authError, '415': authError, '500': authError, '503': authError,
      },
    },
  },
  '/auth/mobile/change/verify': {
    post: {
      summary: 'تأیید کد و فعال‌سازی شمارهٔ موبایل جدید',
      description: 'فقط جدیدترین چالش فعال همان حساب قابل تأیید است. هر چالش حداکثر ۵ تلاش تأیید دارد.',
      security: [{ userBearer: [] }],
      requestBody: requestBody(['challengeId', 'code'], {
        challengeId: { type: 'string', format: 'uuid' }, code: { type: 'string', pattern: '^[0-9]{6}$' },
      }, false),
      responses: {
        '204': { description: 'شمارهٔ موبایل تغییر کرد.', headers: noStore },
        '400': authError, '401': authError, '413': authError, '415': authError, '500': authError, '503': authError,
      },
    },
  },
  '/auth/email/change': {
    post: {
      summary: 'درخواست تغییر ایمیل با رمز فعلی',
      description: 'ایمیل فعلی تا تأیید آدرس جدید فعال است. لینک ۳۰ دقیقه اعتبار دارد. فاصلهٔ ارسال ۶۰ ثانیه و سقف آن ۳ ارسال در ۱۵ دقیقهٔ متحرک برای هر حساب است.',
      security: [{ userBearer: [] }],
      requestBody: requestBody(['email', 'currentPassword'], {
        email: { type: 'string', format: 'email', maxLength: 254 },
        currentPassword: { type: 'string', format: 'password', minLength: 1, description: 'حداکثر ۱۰۲۴ بایت.' },
      }, false),
      responses: {
        '202': { ...accepted, description: 'فرستنده درخواست ارسال لینک را پذیرفت.' },
        '429': {
          description: 'سقف یا فاصلهٔ زمانی ارسال رعایت نشده است.',
          headers: { ...noStore, 'Retry-After': { schema: { type: 'integer', minimum: 1 } } },
          content: { 'application/json': { schema: { $ref: '#/components/schemas/AuthError' } } },
        },
        '400': authError, '401': authError, '413': authError, '415': authError, '500': authError, '503': authError,
      },
    },
  },
  '/auth/email/change/verify': {
    post: {
      summary: 'تأیید لینک یک‌بارمصرف و فعال‌سازی ایمیل جدید',
      security: [{ userBearer: [] }],
      requestBody: requestBody(['token'], { token: { type: 'string', pattern: '^[A-Za-z0-9_-]{43}$' } }, false),
      responses: {
        '204': { description: 'ایمیل ثبت‌شده تغییر کرد.', headers: noStore },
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
  '/auth/password-recovery/challenge': {
    post: {
      summary: 'دریافت تصویر کد امنیتی بازیابی',
      responses: {
        '200': {
          description: 'تصویر PNG و شناسهٔ چالش', headers: noStore,
          content: { 'application/json': { schema: { type: 'object', required: ['id', 'png', 'delivery'], properties: {
            id: { type: 'string' }, png: { type: 'string', format: 'byte' },
            delivery: { type: 'string', enum: ['email', 'outbox'] },
          } } } },
        },
        '503': authError,
      },
    },
  },
  '/auth/password-recovery/code': {
    post: {
      summary: 'درخواست کد بازیابی برای ایمیل تأییدشده',
      requestBody: requestBody(['identifierType', 'identifier', 'challengeId', 'answer'], {
        identifierType: { type: 'string', enum: ['username', 'email'] },
        identifier: { type: 'string' }, challengeId: { type: 'string' }, answer: { type: 'string', pattern: '^[0-9]{4}$' },
      }),
      responses: {
        '202': {
          description: 'پاسخ یکسان برای حساب‌های موجود و ناموجود', headers: noStore,
          content: { 'application/json': { schema: { type: 'object', required: ['status', 'recoveryId'], properties: {
            status: { type: 'string', enum: ['accepted'] }, recoveryId: { type: 'string', format: 'uuid' },
          } } } },
        },
        '400': authError, '413': authError, '415': authError, '503': authError,
      },
    },
  },
  '/auth/password-recovery/resend': {
    post: {
      summary: 'درخواست ارسال دوبارهٔ کد بازیابی با رعایت محدودیت ارسال',
      requestBody: requestBody(['recoveryId'], { recoveryId: { type: 'string', format: 'uuid' } }),
      responses: { '202': accepted, '400': authError, '413': authError, '415': authError, '503': authError },
    },
  },
  '/auth/password-recovery/verify': {
    post: {
      summary: 'تأیید کد شش‌رقمی و دریافت توکن یک‌بارمصرف تغییر رمز',
      requestBody: requestBody(['recoveryId', 'code'], {
        recoveryId: { type: 'string', format: 'uuid' }, code: { type: 'string', pattern: '^[0-9]{6}$' },
      }),
      responses: {
        '204': {
          description: 'مجوز کوتاه‌مدت تغییر رمز در کوکی HttpOnly',
          headers: { ...noStore, 'Set-Cookie': { schema: { type: 'string' } } },
        },
        '400': authError, '413': authError, '415': authError, '503': authError,
      },
    },
  },
  '/auth/password-recovery/reset': {
    post: {
      summary: 'مصرف توکن بازیابی، تغییر رمز و ابطال نشست‌های حساب عادی',
      requestBody: requestBody(['password', 'passwordConfirmation'], {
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
