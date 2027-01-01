import { financeRouter } from './finance/routes.ts';
import type { SupportReplySenders } from './support/delivery.ts';
import { createSupportRouters } from './support/routes.ts';
import express from 'express';
import swaggerUi from 'swagger-ui-express';
import { adminAuthRouter } from './admin-auth/routes.ts';
import { adminPlaybackSettingsRouter, playbackSettingsRouter } from './playback-settings/routes.ts';
import { adminDashboardRouter } from './admin-dashboard/routes.ts';
import { adminUsersRouter } from './admin-users/routes.ts';
import { adminSubscriptionPlanRouter, subscriptionPlanRouter } from './subscription-plans/routes.ts';
import { subscriptionOrderRouter } from './subscription-orders/routes.ts';
import { subscriptionPeriodRouter } from './subscription-periods/routes.ts';
import { adminSubscriptionPeriodRouter } from './subscription-periods/admin-routes.ts';
import type { PaymentGateway } from './subscription-payments/gateway.ts';
import { createSubscriptionPaymentRouter } from './subscription-payments/routes.ts';
import { createCatalogAssetRouters } from './catalog/assets.ts';
import { adminCollectionsRouter, publicCollectionsRouter } from './catalog/collections.ts';
import { publicCatalogRouter } from './catalog/public.ts';
import { createAdminCatalogRouter } from './catalog/routes.ts';
import { adminContentRequestRouter, userContentRequestRouter } from './content-requests/routes.ts';
import { createMediaRouter, createNotificationsRouter } from './media/routes.ts';
import { createMediaDeliveryRouter } from './media/delivery-routes.ts';
import type { MediaStorage } from './media/storage.ts';
import { adminCommentRouter, catalogCommentRouter } from './interactions/comment-routes.ts';
import { catalogInteractionRouter, favoriteRouter } from './interactions/routes.ts';
import { adminHomepageRouter, homepageRouter } from './homepage/routes.ts';
import { handleHttpError } from './http-error.ts';
import { openApiDocument } from './openapi.ts';
import { createRecoveryRouter } from './password-recovery/routes.ts';
import type { RecoveryDelivery } from './password-recovery/service.ts';
import { createRegistrationRouter } from './registration/routes.ts';
import type { RegistrationDelivery } from './registration/sms.ts';
import type { EmailChangeDelivery } from './user-auth/email-change.ts';
import { createUserAuthRouter } from './user-auth/routes.ts';
import { adminStaticPagesRouter, staticPagesRouter } from './static-pages/routes.ts';
import { createProfileImageRouter } from './user-profile/image.ts';
import { userProfileRouter } from './user-profile/routes.ts';

export function createApp(
  registrationDelivery?: RegistrationDelivery, recoveryDelivery?: RecoveryDelivery, emailChangeDelivery?: EmailChangeDelivery, mediaStorage?: MediaStorage,
  supportSenders?: SupportReplySenders, paymentGateway?: PaymentGateway,
) {
  const app = express();
  const catalogAssets = createCatalogAssetRouters(mediaStorage);
  const { userSupportRouter, adminSupportRouter } = createSupportRouters(mediaStorage, supportSenders);

  app.disable('x-powered-by');

  app.get('/health', (_request, response) => {
    response.json({ status: 'ok' });
  });

  app.get('/openapi.json', (_request, response) => {
    response.json(openApiDocument);
  });

  app.use(
    '/docs',
    swaggerUi.serve,
    swaggerUi.setup(null, {
      swaggerOptions: {
        url: '/openapi.json',
        validatorUrl: null,
      },
    }),
  );

  app.use('/homepage', homepageRouter);
  app.use('/playback-settings', playbackSettingsRouter);
  app.use('/admin/playback-settings', adminPlaybackSettingsRouter);
  app.use('/admin/homepage', adminHomepageRouter);
  app.use('/pages', staticPagesRouter);
  app.use('/admin/pages', adminStaticPagesRouter);
  app.use('/admin/auth', adminAuthRouter);
  app.use('/admin/dashboard', adminDashboardRouter);
  app.use('/admin/users', adminUsersRouter);
  app.use('/admin/users', adminSubscriptionPeriodRouter);
  app.use('/admin/subscription-plans', adminSubscriptionPlanRouter);
  app.use('/subscription-plans', subscriptionPlanRouter);
  app.use('/admin/finance', financeRouter);
  app.use('/admin/comments', adminCommentRouter);
  app.use('/admin/content-requests', adminContentRequestRouter);
  app.use('/admin/catalog/collections', adminCollectionsRouter);
  app.use('/admin/catalog', catalogAssets.admin);
  app.use('/admin/catalog', createAdminCatalogRouter());
  app.use('/catalog', catalogInteractionRouter);
  app.use('/catalog', catalogCommentRouter);
  app.use('/catalog/collections', publicCollectionsRouter);
  app.use('/catalog', publicCatalogRouter);
  app.use('/catalog', catalogAssets.publicAssets);
  app.use('/admin/media', createMediaRouter(mediaStorage));
  app.use('/media', createMediaDeliveryRouter(mediaStorage));
  app.use('/admin/notifications', createNotificationsRouter());
  app.use('/auth', createUserAuthRouter(registrationDelivery, emailChangeDelivery));
  app.use('/auth/registration', createRegistrationRouter(registrationDelivery));
  app.use('/auth/password-recovery', createRecoveryRouter(recoveryDelivery));
  app.use('/me/profile', userProfileRouter);
  app.use('/me/profile', createProfileImageRouter(mediaStorage));
  app.use('/me/support', userSupportRouter);
  app.use('/admin/support', adminSupportRouter);
  app.use('/me/favorites', favoriteRouter);
  app.use('/me/content-requests', userContentRequestRouter);
  app.use('/me/subscription-orders', subscriptionOrderRouter);
  app.use('/me/subscription-orders', createSubscriptionPaymentRouter(paymentGateway));
  app.use('/me/subscription-periods', subscriptionPeriodRouter);
  app.use(handleHttpError);
  return app;
}

export const app = createApp();
