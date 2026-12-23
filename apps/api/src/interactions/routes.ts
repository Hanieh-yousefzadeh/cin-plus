import express, { type ErrorRequestHandler, type Request, type RequestHandler } from 'express';
import { requireUserSession } from '../user-auth/routes.ts';
import { fields, invalid, uuid } from '../catalog/input.ts';
import { endpoint } from '../catalog/routes.ts';
import { favoritePage, ratingScore } from './input.ts';
import { asUser, changeReaction, listFavorites, readInteractions, readViewerInteractions, setRating } from './service.ts';

export const noStore: RequestHandler = (_request, response, next) => {
  response.set('Cache-Control', 'no-store');
  next();
};

export function rejectBody(request: Request) {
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

function reactionHandler(reaction: Parameters<typeof changeReaction>[3], add: boolean) {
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
catalogInteractionRouter.put('/items/:itemId/dislike', noStore, requireUserSession, reactionHandler('dislike', true));
catalogInteractionRouter.delete('/items/:itemId/dislike', noStore, requireUserSession, reactionHandler('dislike', false));
catalogInteractionRouter.get('/items/:itemId/interactions/me', noStore, requireUserSession, endpoint(async (db, request, response) => {
  rejectBody(request);
  fields(request.query, []);
  const item = uuid(request.params.itemId);
  response.json(await asUser(db, response.locals.userSession,
    (tx, account) => readViewerInteractions(tx, account, item), 'RepeatableRead'));
}));
catalogInteractionRouter.get('/items/:itemId/interactions', noStore, endpoint(async (db, request, response) => {
  rejectBody(request);
  fields(request.query, []);
  response.json(await readInteractions(db, uuid(request.params.itemId)));
}));

catalogInteractionRouter.put('/items/:itemId/rating', noStore, requireUserSession,
  express.json({ limit: '8kb', inflate: false }), endpoint(async (db, request, response) => {
    fields(request.query, []);
    const item = uuid(request.params.itemId);
    const score = ratingScore(request.body);
    await asUser(db, response.locals.userSession, (tx, account) => setRating(tx, account, item, score));
    response.status(204).end();
  }));

export const handleBodyError: ErrorRequestHandler = (error: unknown, _request, response, next) => {
  if (typeof error === 'object' && error && 'type' in error) {
    if (error.type === 'entity.parse.failed') { response.status(400).json({ error: 'Invalid catalog request.' }); return; }
    if (error.type === 'entity.too.large') { response.status(413).json({ error: 'Catalog request is too large.' }); return; }
    if (error.type === 'encoding.unsupported' || error.type === 'charset.unsupported') {
      response.status(415).json({ error: 'Unsupported catalog request encoding.' }); return;
    }
  }
  next(error);
};
catalogInteractionRouter.use(handleBodyError);
