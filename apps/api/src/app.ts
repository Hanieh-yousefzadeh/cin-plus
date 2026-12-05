import express from 'express';
import swaggerUi from 'swagger-ui-express';
import { adminAuthRouter } from './admin-auth/routes.js';
import { handleHttpError } from './http-error.js';
import { openApiDocument } from './openapi.js';

export const app = express();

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
app.use(handleHttpError);
