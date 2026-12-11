import type { ErrorRequestHandler } from 'express';
import { DatabaseUnavailableError } from './database-error.ts';

export const handleHttpError: ErrorRequestHandler = (error: unknown, _request, response, _next) => {
  if (response.headersSent) {
    response.destroy();
    return;
  }
  if (error instanceof DatabaseUnavailableError) {
    response.status(503).json({ error: 'Service temporarily unavailable.' });
    return;
  }
  response.status(500).json({ error: 'Internal server error.' });
};
