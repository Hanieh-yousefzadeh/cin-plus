import express, { type ErrorRequestHandler, type RequestHandler, type Response } from 'express';
import { registrationInput } from './input.ts';
import { resendRegistration, startRegistration, verifyRegistration } from './service.ts';
import type { RegistrationDelivery } from './sms.ts';

const invalid = { error: 'Registration request is invalid or no longer valid.' };
const unavailable = { error: 'Registration is temporarily unavailable.' };
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

async function database() {
  const { getDatabase } = await import('../database.ts');
  return getDatabase();
}

function sendResult(response: Response, result: Awaited<ReturnType<typeof startRegistration>>) {
  switch (result.status) {
    case 'sent':
      response.status(202).json({ registrationId: result.registrationId });
      break;
    case 'limited':
      response.set('Retry-After', String(result.retryAfter)).status(429).json({ error: 'Please try again later.' });
      break;
    case 'unavailable':
      response.status(503).json({ ...unavailable, registrationId: result.registrationId });
      break;
    case 'invalid':
      response.status(400).json(invalid);
  }
}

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

export function createRegistrationRouter(delivery?: RegistrationDelivery) {
  if (delivery && delivery.otpKey.byteLength < 32) throw new Error('The registration OTP key must be at least 32 bytes.');
  const router = express.Router();
  const json = express.json({ limit: '16kb', inflate: false });
  const noStore: RequestHandler = (_request, response, next) => {
    response.set('Cache-Control', 'no-store');
    next();
  };

  router.post('/', noStore, json, async (request, response) => {
    const input = registrationInput(request.body);
    if (!input) {
      response.status(400).json(invalid);
      return;
    }
    if (!delivery) {
      response.status(503).json(unavailable);
      return;
    }
    sendResult(response, await startRegistration(await database(), delivery, input));
  });

  router.post('/:registrationId/resend', noStore, async (request, response) => {
    const { registrationId } = request.params;
    if (typeof registrationId !== 'string' || !uuid.test(registrationId)) {
      response.status(400).json(invalid);
      return;
    }
    if (!delivery) {
      response.status(503).json(unavailable);
      return;
    }
    sendResult(response, await resendRegistration(await database(), delivery, registrationId.toLowerCase()));
  });

  router.post('/:registrationId/verify', noStore, json, async (request, response) => {
    const { registrationId } = request.params;
    const code: unknown = request.body?.code;
    if (typeof registrationId !== 'string' || !uuid.test(registrationId) || typeof code !== 'string' || !/^\d{6}$/.test(code)) {
      response.status(400).json(invalid);
      return;
    }
    if (!delivery) {
      response.status(503).json(unavailable);
      return;
    }
    const result = await verifyRegistration(await database(), delivery.otpKey, registrationId.toLowerCase(), code);
    if (result === 'conflict') response.status(409).json({ error: 'Registration could not be completed.' });
    else if (result === 'invalid') response.status(400).json(invalid);
    else response.status(201).json({ status: 'registered' });
  });

  router.use(handleBodyError);
  return router;
}
