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

export const adminUsersPaths = {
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
    delete: userStatusOperation(
      'حذف نرم حساب کاربر عادی توسط مدیر',
      'حساب حذف‌شده علامت خورد و نشست‌های فعال آن باطل شدند. داده‌ها و شناسه‌ها حفظ می‌شوند.',
    ),
  },
} as const;
