import express from 'express';
import swaggerUi from 'swagger-ui-express';
import { adminAuthRouter } from './admin-auth/routes.js';
import { handleHttpError } from './http-error.js';
import { openApiDocument } from './openapi.js';
import { createRegistrationRouter } from './registration/routes.js';
import type { RegistrationDelivery } from './registration/sms.js';
import { userAuthRouter } from './user-auth/routes.js';

export function createApp(registrationDelivery?: RegistrationDelivery) {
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
  app.use('/auth', userAuthRouter);
  app.use('/auth/registration', createRegistrationRouter(registrationDelivery));
  app.use(handleHttpError);
  return app;
}

export const app = createApp();
