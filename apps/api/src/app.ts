import { financeRouter } from './finance/routes.js';
import type { SupportReplySenders } from './support/delivery.js';
import { createSupportRouters } from './support/routes.js';
import express from 'express';
import swaggerUi from 'swagger-ui-express';
import { adminAuthRouter } from './admin-auth/routes.js';
import { adminUsersRouter } from './admin-users/routes.js';
import { adminSubscriptionPlanRouter, subscriptionPlanRouter } from './subscription-plans/routes.js';
import { subscriptionOrderRouter } from './subscription-orders/routes.js';
import { subscriptionPeriodRouter } from './subscription-periods/routes.js';
import { adminSubscriptionPeriodRouter } from './subscription-periods/admin-routes.js';
import type { PaymentGateway } from './subscription-payments/gateway.js';
import { createSubscriptionPaymentRouter } from './subscription-payments/routes.js';
import type { CatalogMediaReadiness } from './catalog/lifecycle.js';
import { createCatalogAssetRouters } from './catalog/assets.js';
import { publicCatalogRouter } from './catalog/public.js';
import { createAdminCatalogRouter } from './catalog/routes.js';
import { adminContentRequestRouter, userContentRequestRouter } from './content-requests/routes.js';
import { createMediaRouter, createNotificationsRouter } from './media/routes.js';
import { createMediaDeliveryRouter } from './media/delivery-routes.js';
import type { MediaStorage } from './media/storage.js';
import { adminCommentRouter, catalogCommentRouter } from './interactions/comment-routes.js';
import { catalogInteractionRouter, favoriteRouter } from './interactions/routes.js';
import { adminHomepageRouter, homepageRouter } from './homepage/routes.js';
import { handleHttpError } from './http-error.js';
import { openApiDocument } from './openapi.js';
import { createRecoveryRouter } from './password-recovery/routes.js';
import type { RecoveryDelivery } from './password-recovery/service.js';
import { createRegistrationRouter } from './registration/routes.js';
import type { RegistrationDelivery } from './registration/sms.js';
import type { EmailChangeDelivery } from './user-auth/email-change.js';
import { createUserAuthRouter } from './user-auth/routes.js';
import { adminStaticPagesRouter, staticPagesRouter } from './static-pages/routes.js';
import { createProfileImageRouter } from './user-profile/image.js';
import { userProfileRouter } from './user-profile/routes.js';

export function createApp(
  registrationDelivery?: RegistrationDelivery, recoveryDelivery?: RecoveryDelivery, emailChangeDelivery?: EmailChangeDelivery, catalogMedia?: CatalogMediaReadiness, mediaStorage?: MediaStorage,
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
  app.use('/admin/homepage', adminHomepageRouter);
  app.use('/pages', staticPagesRouter);
  app.use('/admin/pages', adminStaticPagesRouter);
  app.use('/admin/auth', adminAuthRouter);
  app.use('/admin/users', adminUsersRouter);
  app.use('/admin/users', adminSubscriptionPeriodRouter);
  app.use('/admin/subscription-plans', adminSubscriptionPlanRouter);
  app.use('/subscription-plans', subscriptionPlanRouter);
  app.use('/admin/finance', financeRouter);
  app.use('/admin/comments', adminCommentRouter);
  app.use('/admin/content-requests', adminContentRequestRouter);
  app.use('/admin/catalog', catalogAssets.admin);
  app.use('/admin/catalog', createAdminCatalogRouter(catalogMedia));
  app.use('/catalog', catalogInteractionRouter);
  app.use('/catalog', catalogCommentRouter);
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
