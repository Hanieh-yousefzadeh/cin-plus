import express, { type ErrorRequestHandler } from 'express';
import { requireUserSession } from '../user-auth/routes.js';
import { profileUpdates } from './input.js';
import { publicProfile, readUserProfile, updateUserProfile } from './service.js';

const invalid = { error: 'Invalid profile request.' };
const unauthorized = { error: 'Authentication failed.' };

async function database() {
  const { getDatabase } = await import('../database.js');
  return getDatabase();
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

export const userProfileRouter = express.Router();

userProfileRouter.use((_request, response, next) => {
  response.set('Cache-Control', 'no-store');
  next();
});

userProfileRouter.get('/', requireUserSession, async (request, response) => {
  if (Object.keys(request.query).length) {
    response.status(400).json(invalid);
    return;
  }
  const profile = await readUserProfile(await database(), response.locals.userSession);
  if (!profile) {
    response.status(401).json(unauthorized);
    return;
  }
  response.json(publicProfile(profile));
});

userProfileRouter.patch('/', requireUserSession, express.json({ limit: '8kb', inflate: false }), async (request, response) => {
  const updates = profileUpdates(request.body);
  if (!updates || Object.keys(request.query).length) {
    response.status(400).json(invalid);
    return;
  }
  const profile = await updateUserProfile(await database(), response.locals.userSession, updates);
  if (!profile) {
    response.status(401).json(unauthorized);
    return;
  }
  response.json(publicProfile(profile));
});

userProfileRouter.use(handleBodyError);
