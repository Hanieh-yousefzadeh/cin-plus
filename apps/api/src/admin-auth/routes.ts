import express, { type ErrorRequestHandler, type RequestHandler } from 'express';
import { accountIdentifier, validPassword } from '../account-input.js';
import { readAdminAuthConfig } from './config.js';
import { findAdminSession, loginAdmin, revokeAdminSession } from './service.js';

const unauthorized = { error: 'Authentication failed.' };
const invalidRequest = { error: 'Invalid authentication request.' };

async function database() {
  const { getDatabase } = await import('../database.js');
  return getDatabase();
}

const requireAdminSession: RequestHandler = async (request, response, next) => {
  const token = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(request.get('authorization') ?? '')?.[1];
  if (!token || Buffer.from(token, 'base64url').toString('base64url') !== token) {
    response.status(401).json(unauthorized);
    return;
  }
  const session = await findAdminSession(await database(), token);
  if (!session) {
    response.status(401).json(unauthorized);
    return;
  }
  response.locals.adminSession = session;
  next();
};

const handleBodyError: ErrorRequestHandler = (error: unknown, _request, response, next) => {
  if (typeof error === 'object' && error && 'type' in error) {
    if (error.type === 'entity.parse.failed') {
      response.status(400).json(invalidRequest);
      return;
    }
    if (error.type === 'entity.too.large') {
      response.status(413).json(invalidRequest);
      return;
    }
    if (error.type === 'encoding.unsupported' || error.type === 'charset.unsupported') {
      response.status(415).json(invalidRequest);
      return;
    }
  }
  next(error);
};

export const adminAuthRouter = express.Router();

adminAuthRouter.use((_request, response, next) => {
  response.set('Cache-Control', 'no-store');
  next();
});

adminAuthRouter.post('/login', express.json({ limit: '8kb', inflate: false }), async (request, response) => {
  const { identifier, password } = request.body ?? {};
  const key = accountIdentifier(identifier);
  if (!key || !validPassword(password)) {
    response.status(400).json(invalidRequest);
    return;
  }
  const session = await loginAdmin(await database(), readAdminAuthConfig(), key, password);
  if (!session) {
    response.status(401).json(unauthorized);
    return;
  }
  response.json(session);
});

adminAuthRouter.post('/logout', requireAdminSession, async (_request, response) => {
  if (!await revokeAdminSession(await database(), response.locals.adminSession)) {
    response.status(401).json(unauthorized);
    return;
  }
  response.status(204).end();
});

adminAuthRouter.use(handleBodyError);
