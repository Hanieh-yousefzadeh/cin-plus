const authError = { $ref: '#/components/responses/AuthError' } as const;

function userStatusOperation(summary: string, description: string) {
  return {
    summary,
    security: [{ adminBearer: [] }],
    parameters: [{
      name: 'userId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' },
    }],
    responses: {
      '204': { description, headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } } },
      '400': authError, '401': authError, '404': authError, '409': authError, '500': authError, '503': authError,
    },
  } as const;
}

const userId = { name: 'userId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } } as const;
const users = { type: 'object', additionalProperties: false, required: ['id', 'status', 'identity', 'blockedAt', 'deletedAt'],
  properties: {
    id: userId.schema, status: { type: 'string', enum: ['active', 'blocked', 'deleted'] },
    identity: { oneOf: [
      { type: 'object', additionalProperties: false, required: ['username'], properties: { username: { type: 'string' } } },
      { type: 'object', additionalProperties: false, required: ['label'], properties: { label: { type: 'string', enum: ['حساب حذف‌شده'] } } },
    ] },
    blockedAt: { type: 'string', format: 'date-time', nullable: true },
    deletedAt: { type: 'string', format: 'date-time', nullable: true },
  },
} as const;

function readUsers(summary: string, parameters: readonly object[], schema: object) {
  return { summary, security: [{ adminBearer: [] }], parameters, responses: {
    '200': { description: 'اطلاعات حساب برای مدیریت وضعیت.', content: { 'application/json': { schema } } },
    '400': authError, '401': authError, '404': authError, '500': authError, '503': authError,
  } };
}

export const adminUsersPaths = {
  '/admin/users': { get: readUsers('فهرست حساب‌های عادی برای مدیر', [
    { name: 'status', in: 'query', schema: users.properties.status },
    { name: 'after', in: 'query', schema: userId.schema },
    { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } },
  ], { type: 'object', additionalProperties: false, required: ['items', 'nextCursor'], properties: {
    items: { type: 'array', items: users }, nextCursor: { ...userId.schema, nullable: true },
  } }) },
  '/admin/users/{userId}/block': {
    post: userStatusOperation(
      'مسدودسازی حساب کاربر عادی توسط مدیر',
      'حساب مسدود است و نشست‌های فعال آن باطل شدند. تکرار مسدودسازی زمان آغاز آن را تغییر نمی‌دهد.',
    ),
  },
  '/admin/users/{userId}/unblock': {
    post: userStatusOperation(
      'رفع مسدودی حساب کاربر عادی توسط مدیر',
      'حساب رفع مسدودی شده یا از قبل فعال بوده است. نشست‌های قبلی باطل می‌مانند.',
    ),
  },
  '/admin/users/{userId}': {
    get: readUsers('وضعیت حساب عادی برای مدیر', [userId], users),
    delete: userStatusOperation(
      'حذف نرم حساب کاربر عادی توسط مدیر',
      'حساب حذف‌شده علامت خورد و نشست‌های فعال آن باطل شدند. داده‌ها و شناسه‌ها حفظ می‌شوند.',
    ),
  },
} as const;
