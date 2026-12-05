import { maxProfileNameLength } from './input.js';

const authError = { $ref: '#/components/responses/AuthError' } as const;
const name = { type: 'string', minLength: 1, maxLength: maxProfileNameLength, nullable: true } as const;
const gender = { type: 'string', nullable: true, enum: [null], description: 'در نسخهٔ فعلی فقط null مجاز است.' } as const;
const editable = {
  firstName: name,
  lastName: name,
  birthDate: { type: 'string', format: 'date', nullable: true, description: 'تاریخ میلادی معتبر تا امروز به وقت تهران.' },
} as const;
const profile = {
  description: 'پروفایل خصوصی کاربر. اگر پروفایل هنوز ساخته نشده باشد، همهٔ فیلدها خالی‌اند.',
  headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } },
  content: {
    'application/json': {
      schema: {
        type: 'object',
        required: ['firstName', 'lastName', 'birthDate', 'gender'],
        properties: { ...editable, gender },
        additionalProperties: false,
      },
    },
  },
} as const;

export const userProfilePaths = {
  '/me/profile': {
    get: {
      summary: 'خواندن پروفایل خصوصی کاربر واردشده',
      security: [{ userBearer: [] }],
      responses: { '200': profile, '400': authError, '401': authError, '500': authError, '503': authError },
    },
    patch: {
      summary: 'به‌روزرسانی بخشی از پروفایل خصوصی و ایجاد آن در اولین ویرایش',
      security: [{ userBearer: [] }],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              additionalProperties: false,
              minProperties: 1,
              properties: { ...editable, gender },
            },
          },
        },
      },
      responses: {
        '200': profile, '400': authError, '401': authError, '413': authError, '415': authError,
        '500': authError, '503': authError,
      },
    },
  },
} as const;
