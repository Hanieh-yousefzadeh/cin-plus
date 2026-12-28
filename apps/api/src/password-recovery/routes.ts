import { randomUUID } from 'node:crypto';
import express, { type ErrorRequestHandler } from 'express';
import { accountEmail, accountIdentifier, validPassword } from '../account-input.ts';
import { reservePasswordReset, reserveRecoveryCode, resetPassword, verifyRecoveryCode, type RecoveryDelivery, type RecoveryIdentity } from './service.ts';

const invalid = { error: 'Invalid password recovery request.' };
const unavailable = { error: 'Password recovery is temporarily unavailable.' };
const invalidCaptcha = { error: 'Invalid security code.' };
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const resetCookieName = 'cin_password_reset';
const resetCookie = { httpOnly: true, sameSite: 'strict' as const,
  secure: process.env.NODE_ENV === 'production', path: '/auth/password-recovery/reset' };

function recoveryIdentity(identifierType: unknown, identifier: unknown): RecoveryIdentity | undefined {
  if (identifierType === 'email') {
    const email = accountEmail(identifier);
    if (email) return { registered_email_key: email };
  } else if (identifierType === 'username') {
    const username = accountIdentifier(identifier);
    if (username) return { username_key: username };
  }
}

async function database() {
  const { getDatabase } = await import('../database.ts');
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
    const identity = recoveryIdentity(identifierType, identifier);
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

  router.post('/challenge', json, async (_request, response) => {
    if (!delivery?.codes) { response.status(503).json(unavailable); return; }
    try {
      const { id, png } = await delivery.codes.createCaptcha(AbortSignal.timeout(5000));
      if (!/^[A-Za-z0-9_-]{1,256}$/.test(id) || png.length > 200_000
          || !/^iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(png)) {
        response.status(503).json(unavailable);
        return;
      }
      response.json({ id, png, delivery: delivery.codes.mode ?? 'email' });
    } catch { response.status(503).json(unavailable); }
  });

  router.post('/code', json, async (request, response) => {
    const { identifierType, identifier, challengeId, answer } = request.body ?? {};
    const identity = recoveryIdentity(identifierType, identifier);
    if (!identity || typeof challengeId !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(challengeId)
      || typeof answer !== 'string' || !/^\d{4}$/.test(answer)) {
      response.status(400).json(invalid);
      return;
    }
    if (!delivery?.codes) { response.status(503).json(unavailable); return; }
    const passed = await delivery.codes.verifyCaptcha(challengeId, answer, AbortSignal.timeout(5000)).catch(() => null);
    if (passed === null) { response.status(503).json(unavailable); return; }
    if (!passed) { response.status(400).json(invalidCaptcha); return; }
    const id = randomUUID();
    const dispatch = await reserveRecoveryCode(await database(), delivery.codes, { identity, id });
    response.status(202).json({ status: 'accepted', recoveryId: id });
    if (dispatch) void dispatch().catch(() => undefined);
  });

  router.post('/resend', json, async (request, response) => {
    const { recoveryId } = request.body ?? {};
    if (typeof recoveryId !== 'string' || !uuid.test(recoveryId)) { response.status(400).json(invalid); return; }
    if (!delivery?.codes) { response.status(503).json(unavailable); return; }
    const dispatch = await reserveRecoveryCode(await database(), delivery.codes, { id: recoveryId.toLowerCase() });
    response.status(202).json({ status: 'accepted' });
    if (dispatch) void dispatch().catch(() => undefined);
  });

  router.post('/verify', json, async (request, response) => {
    const { recoveryId, code } = request.body ?? {};
    if (typeof recoveryId !== 'string' || !uuid.test(recoveryId) || typeof code !== 'string' || !/^\d{6}$/.test(code)) {
      response.status(400).json(invalid);
      return;
    }
    if (!delivery?.codes) { response.status(503).json(unavailable); return; }
    const token = await verifyRecoveryCode(await database(), delivery.codes, recoveryId.toLowerCase(), code);
    if (!token) { response.status(400).json(invalid); return; }
    response.cookie(resetCookieName, token, { ...resetCookie, maxAge: 300_000 });
    response.status(204).end();
  });

  router.post('/reset', json, async (request, response) => {
    const { token: linkToken, password, passwordConfirmation } = request.body ?? {};
    const cookieToken = request.headers.cookie?.split(';').map(value => value.trim())
      .filter(value => value.startsWith(resetCookieName + '='));
    const token = linkToken === undefined && cookieToken?.length === 1
      ? cookieToken[0].slice(resetCookieName.length + 1) : linkToken;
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
    if (linkToken === undefined) response.clearCookie(resetCookieName, resetCookie);
    response.status(204).end();
  });

  router.use(handleBodyError);
  return router;
}
