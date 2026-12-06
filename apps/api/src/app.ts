import express from 'express';
import swaggerUi from 'swagger-ui-express';
import { adminAuthRouter } from './admin-auth/routes.js';
import { adminUsersRouter } from './admin-users/routes.js';
import type { CatalogMediaReadiness } from './catalog/lifecycle.js';
import { publicCatalogRouter } from './catalog/public.js';
import { createAdminCatalogRouter } from './catalog/routes.js';
import { handleHttpError } from './http-error.js';
import { openApiDocument } from './openapi.js';
import { createRecoveryRouter } from './password-recovery/routes.js';
import type { RecoveryDelivery } from './password-recovery/service.js';
import { createRegistrationRouter } from './registration/routes.js';
import type { RegistrationDelivery } from './registration/sms.js';
import type { EmailChangeDelivery } from './user-auth/email-change.js';
import { createUserAuthRouter } from './user-auth/routes.js';
import { userProfileRouter } from './user-profile/routes.js';

export function createApp(
  registrationDelivery?: RegistrationDelivery, recoveryDelivery?: RecoveryDelivery, emailChangeDelivery?: EmailChangeDelivery, catalogMedia?: CatalogMediaReadiness,
) {
  const app = express();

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

  app.use('/admin/auth', adminAuthRouter);
  app.use('/admin/users', adminUsersRouter);
  app.use('/admin/catalog', createAdminCatalogRouter(catalogMedia));
  app.use('/catalog', publicCatalogRouter);
  app.use('/auth', createUserAuthRouter(registrationDelivery, emailChangeDelivery));
  app.use('/auth/registration', createRegistrationRouter(registrationDelivery));
  app.use('/auth/password-recovery', createRecoveryRouter(recoveryDelivery));
  app.use('/me/profile', userProfileRouter);
  app.use(handleHttpError);
  return app;
}

export const app = createApp();
