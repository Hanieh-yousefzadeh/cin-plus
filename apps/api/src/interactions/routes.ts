import express, { type Request, type RequestHandler } from 'express';
import { requireUserSession } from '../user-auth/routes.js';
import { fields, invalid, uuid } from '../catalog/input.js';
import { endpoint } from '../catalog/routes.js';
import { favoritePage } from './input.js';
import { asUser, changeReaction, listFavorites, readInteractions } from './service.js';

const noStore: RequestHandler = (_request, response, next) => {
  response.set('Cache-Control', 'no-store');
  next();
};

function rejectBody(request: Request) {
  if (request.get('transfer-encoding') || (request.get('content-length') ?? '0') !== '0') invalid();
}

export const favoriteRouter = express.Router();
export const catalogInteractionRouter = express.Router();
favoriteRouter.use(noStore, requireUserSession);

favoriteRouter.get('/', endpoint(async (db, request, response) => {
  rejectBody(request);
  const page = favoritePage(request.query);
  response.json(await asUser(db, response.locals.userSession, (tx, account) => listFavorites(tx, account, page)));
}));

function reactionHandler(reaction: 'favorite' | 'like', add: boolean) {
  return endpoint(async (db, request, response) => {
    rejectBody(request);
    fields(request.query, []);
    const item = uuid(request.params.itemId);
    await asUser(db, response.locals.userSession, (tx, account) => changeReaction(tx, account, item, reaction, add));
    response.status(204).end();
  });
}

favoriteRouter.put('/:itemId', reactionHandler('favorite', true));
favoriteRouter.delete('/:itemId', reactionHandler('favorite', false));
catalogInteractionRouter.put('/items/:itemId/like', noStore, requireUserSession, reactionHandler('like', true));
catalogInteractionRouter.delete('/items/:itemId/like', noStore, requireUserSession, reactionHandler('like', false));
catalogInteractionRouter.get('/items/:itemId/interactions', noStore, endpoint(async (db, request, response) => {
  rejectBody(request);
  fields(request.query, []);
  response.json(await readInteractions(db, uuid(request.params.itemId)));
}));
