import express, { type ErrorRequestHandler, type RequestHandler } from 'express';
import { readAuthConfig } from '../auth-config.js';
import { bearerToken } from '../session-token.js';
import { userLoginInput } from './input.js';
import { findUserSession, loginUser, revokeUserSession } from './service.js';

const unauthorized = { error: 'Authentication failed.' };
const invalid = { error: 'Invalid authentication request.' };

async function database() {
  const { getDatabase } = await import('../database.js');
  return getDatabase();
}

const noStore: RequestHandler = (_request, response, next) => {
  response.set('Cache-Control', 'no-store');
  next();
};

export const requireUserSession: RequestHandler = async (request, response, next) => {
  const token = bearerToken(request.get('authorization'));
  const session = token ? await findUserSession(await database(), token) : undefined;
  if (!session) {
    response.status(401).json(unauthorized);
    return;
  }
  response.locals.userSession = session;
  next();
};

const handleBodyError: ErrorRequestHandler = (error: unknown, _request, response, next) => {
  if (typeof error === 'object' && error && 'type' in error) {
    if (error.type === 'entity.parse.failed') {
      response.status(400).json(invalid);
      return;
    }
    if (error.type === 'entity.too.large') {
      response.status(413).json(invalid);
      return;
    }
    if (error.type === 'encoding.unsupported' || error.type === 'charset.unsupported') {
      response.status(415).json(invalid);
      return;
    }
  }
  next(error);
};

export const userAuthRouter = express.Router();

userAuthRouter.post('/login', noStore, express.json({ limit: '8kb', inflate: false }), async (request, response) => {
  const input = userLoginInput(request.body);
  if (!input) {
    response.status(400).json(invalid);
    return;
  }
  const session = await loginUser(await database(), readAuthConfig('USER'), input);
  if (!session) {
    response.status(401).json(unauthorized);
    return;
  }
  response.json(session);
});

userAuthRouter.post('/logout', noStore, requireUserSession, async (_request, response) => {
  if (!await revokeUserSession(await database(), response.locals.userSession)) {
    response.status(401).json(unauthorized);
    return;
  }
  response.status(204).end();
});

userAuthRouter.use(handleBodyError);
