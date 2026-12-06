import express, { type ErrorRequestHandler, type RequestHandler } from 'express';
import { readAuthConfig } from '../auth-config.js';
import { bearerToken } from '../session-token.js';
import type { RegistrationDelivery } from '../registration/sms.js';
import { passwordChangeInput, userIdentity, userLoginInput } from './input.js';
import { reserveLoginOtp, verifyLoginOtp } from './otp.js';
import { changeUserPassword } from './password-change.js';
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

export function createUserAuthRouter(delivery?: RegistrationDelivery) {
  const router = express.Router();
  const json = express.json({ limit: '8kb', inflate: false });

  router.post('/login', noStore, json, async (request, response) => {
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

  router.post('/login/otp', noStore, json, async (request, response) => {
    const identity = userIdentity(request.body);
    if (!identity) {
      response.status(400).json(invalid);
      return;
    }
    if (!delivery) {
      response.status(503).json({ error: 'OTP login is temporarily unavailable.' });
      return;
    }
    const dispatch = await reserveLoginOtp(await database(), delivery, identity);
    response.status(202).json({ status: 'accepted' });
    if (dispatch) void dispatch().catch(() => undefined);
  });

  router.post('/login/otp/verify', noStore, json, async (request, response) => {
    const identity = userIdentity(request.body);
    const code: unknown = request.body?.code;
    if (!identity || typeof code !== 'string' || !/^\d{6}$/.test(code)) {
      response.status(400).json(invalid);
      return;
    }
    if (!delivery) {
      response.status(503).json({ error: 'OTP login is temporarily unavailable.' });
      return;
    }
    const session = await verifyLoginOtp(await database(), delivery.otpKey, readAuthConfig('USER'), identity, code);
    if (!session) {
      response.status(401).json(unauthorized);
      return;
    }
    response.json(session);
  });

  router.post('/password/change', noStore, requireUserSession, json, async (request, response) => {
    const input = passwordChangeInput(request.body);
    if (!input || Object.keys(request.query).length) {
      response.status(400).json(invalid);
      return;
    }
    if (!await changeUserPassword(await database(), response.locals.userSession, input)) {
      response.status(401).json(unauthorized);
      return;
    }
    response.status(204).end();
  });

  router.post('/logout', noStore, requireUserSession, async (_request, response) => {
    if (!await revokeUserSession(await database(), response.locals.userSession)) {
      response.status(401).json(unauthorized);
      return;
    }
    response.status(204).end();
  });

  router.use(handleBodyError);
  return router;
}
