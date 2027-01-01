import { assetPaths } from './media/asset-openapi.ts';
import { financePaths } from './finance/openapi.ts';
import { supportPaths } from './support/openapi.ts';
import { commentPaths } from './interactions/comment-openapi.ts';
import { interactionPaths } from './interactions/openapi.ts';
import { adminUsersPaths } from './admin-users/openapi.ts';
import { adminDashboardPaths } from './admin-dashboard/openapi.ts';
import { subscriptionPlanPaths } from './subscription-plans/openapi.ts';
import { subscriptionOrderPaths } from './subscription-orders/openapi.ts';
import { subscriptionPaymentPaths } from './subscription-payments/openapi.ts';
import { subscriptionPeriodPaths } from './subscription-periods/openapi.ts';
import { adminSubscriptionPeriodPaths } from './subscription-periods/admin-openapi.ts';
import { catalogPaths, discoveryPaths, lifecyclePaths, metadataPaths, publicDetailPaths } from './catalog/openapi.ts';
import { collectionPaths } from './catalog/collections-openapi.ts';
import { contentRequestPaths } from './content-requests/openapi.ts';
import { mediaPaths } from './media/openapi.ts';
import { staticPagePaths } from './static-pages/openapi.ts';
import { homepagePaths } from './homepage/openapi.ts';
import { playbackSettingsPaths } from './playback-settings/openapi.ts';
import { mediaDeliveryPaths } from './media/delivery-openapi.ts';
import { registrationPaths } from './registration/openapi.ts';
import { userAuthPaths } from './user-auth/openapi.ts';
import { userProfilePaths } from './user-profile/openapi.ts';

export const openApiDocument = {
  openapi: '3.0.3',
  info: {
    title: 'CIN+ API',
    version: '0.1.0',
    description: 'مستندات رابط برنامه‌نویسی بک‌اند سین‌پلاس.',
  },
  components: {
    securitySchemes: {
      adminBearer: { type: 'http', scheme: 'bearer' },
      userBearer: { type: 'http', scheme: 'bearer' },
    },
    schemas: {
      AuthError: {
        type: 'object', required: ['error'], properties: { error: { type: 'string' } },
      },
    },
    responses: {
      AuthError: {
        description: 'خطای عمومی بدون جزئیات حساب یا زیرساخت.',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/AuthError' } } },
      },
    },
  },
  paths: {
    ...adminUsersPaths,
    ...adminDashboardPaths,
    ...subscriptionPlanPaths,
    ...financePaths,
    ...subscriptionOrderPaths,
    ...subscriptionPaymentPaths,
    ...subscriptionPeriodPaths,
    ...adminSubscriptionPeriodPaths,
    ...catalogPaths,
    ...collectionPaths,
    ...lifecyclePaths,
    ...metadataPaths,
    ...publicDetailPaths,
    ...discoveryPaths,
    ...interactionPaths,
    ...commentPaths,
    ...contentRequestPaths,
    ...supportPaths,
    ...mediaPaths,
    ...mediaDeliveryPaths,
    ...assetPaths,
    ...homepagePaths,
    ...playbackSettingsPaths,
    ...staticPagePaths,
    ...registrationPaths,
    ...userAuthPaths,
    ...userProfilePaths,
    '/admin/auth/login': {
      post: {
        summary: 'ورود مدیر مستقل فقط با نام کاربری و رمز عبور',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['identifier', 'password'],
                properties: {
                  identifier: { type: 'string', minLength: 1, maxLength: 254, description: 'نام کاربری مدیر.' },
                  password: { type: 'string', format: 'password', minLength: 1, description: 'حداکثر ۱۰۲۴ بایت.' },
                },
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'نشست مدیر ایجاد شد. توکن فقط در همین پاسخ برگردانده می‌شود.',
            headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } },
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
          '400': { $ref: '#/components/responses/AuthError' },
          '401': { $ref: '#/components/responses/AuthError' },
          '413': { $ref: '#/components/responses/AuthError' },
          '415': { $ref: '#/components/responses/AuthError' },
          '500': { $ref: '#/components/responses/AuthError' },
          '503': { $ref: '#/components/responses/AuthError' },
        },
      },
    },
    '/admin/auth/logout': {
      post: {
        summary: 'ابطال نشست جاری مدیر',
        security: [{ adminBearer: [] }],
        responses: {
          '204': {
            description: 'نشست جاری باطل شد.',
            headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } },
          },
          '401': { $ref: '#/components/responses/AuthError' },
          '500': { $ref: '#/components/responses/AuthError' },
          '503': { $ref: '#/components/responses/AuthError' },
        },
      },
    },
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
