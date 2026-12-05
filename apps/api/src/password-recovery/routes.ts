import express, { type ErrorRequestHandler } from 'express';
import { accountEmail, accountIdentifier, validPassword } from '../account-input.js';
import { reservePasswordReset, resetPassword, type RecoveryDelivery, type RecoveryIdentity } from './service.js';

const invalid = { error: 'Invalid password recovery request.' };
const unavailable = { error: 'Password recovery is temporarily unavailable.' };

async function database() {
  const { getDatabase } = await import('../database.js');
  return getDatabase();
}

const handleBodyError: ErrorRequestHandler = (error: unknown, _request, response, next) => {
  if (typeof error === 'object' && error && 'type' in error) {
    if (error.type === 'entity.parse.failed') { response.status(400).json(invalid); return; }
    if (error.type === 'entity.too.large') { response.status(413).json(invalid); return; }
    if (error.type === 'encoding.unsupported' || error.type === 'charset.unsupported') {
      response.status(415).json(invalid);
      return;
    }
  }
  next(error);
};

export function createRecoveryRouter(delivery?: RecoveryDelivery) {
  const router = express.Router();
  const json = express.json({ limit: '8kb', inflate: false });
  router.use((_request, response, next) => {
    response.set('Cache-Control', 'no-store');
    next();
  });

  router.post('/', json, async (request, response) => {
    const { identifierType, identifier, captcha } = request.body ?? {};
    let identity: RecoveryIdentity | undefined;
    if (identifierType === 'email') {
      const email = accountEmail(identifier);
      if (email) identity = { registered_email_key: email };
    } else if (identifierType === 'username') {
      const username = accountIdentifier(identifier);
      if (username) identity = { username_key: username };
    }
    if (!identity || typeof captcha !== 'string' || !captcha.trim() || captcha.length > 4096) {
      response.status(400).json(invalid);
      return;
    }
    if (!delivery) {
      response.status(503).json(unavailable);
      return;
    }
    const passed = await delivery.checkCaptcha(captcha, AbortSignal.timeout(5000));
    if (!passed) {
      response.status(400).json(invalid);
      return;
    }
    const dispatch = await reservePasswordReset(await database(), delivery, identity);
    response.status(202).json({ status: 'accepted' });
    if (dispatch) void dispatch().catch(() => undefined);
  });

  router.post('/reset', json, async (request, response) => {
    const { token, password, passwordConfirmation } = request.body ?? {};
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)
        || !validPassword(password) || password !== passwordConfirmation) {
      response.status(400).json(invalid);
      return;
    }
    if (!delivery) {
      response.status(503).json(unavailable);
      return;
    }
    if (!await resetPassword(await database(), token, password)) {
      response.status(400).json(invalid);
      return;
    }
    response.status(204).end();
  });

  router.use(handleBodyError);
  return router;
}
