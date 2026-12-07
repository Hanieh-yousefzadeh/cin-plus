import express from 'express';
import { requireAdminSession } from '../admin-auth/routes.js';
import { fields, uuid } from '../catalog/input.js';
import { endpoint } from '../catalog/routes.js';
import { catalogWrite } from '../catalog/service.js';
import { requireUserSession } from '../user-auth/routes.js';
import { commentCursor, commentInput, moderationDecision } from './comment-input.js';
import { changeCommentLike, createComment, deleteOwnComment, listAdminComments, listPublicComments, moderateComment } from './comments.js';
import { handleBodyError, noStore, rejectBody } from './routes.js';
import { asUser } from './service.js';

const json = express.json({ limit: '16kb', inflate: false });
const collection = '/items/:itemId/comments';
export const catalogCommentRouter = express.Router();
export const adminCommentRouter = express.Router();

catalogCommentRouter.get(collection, noStore, endpoint(async (db, request, response) => {
  rejectBody(request);
  response.json(await listPublicComments(db, uuid(request.params.itemId), commentCursor(request.query)));
}));
catalogCommentRouter.post(collection, noStore, requireUserSession, json, endpoint(async (db, request, response) => {
  fields(request.query, []);
  const item = uuid(request.params.itemId);
  const input = commentInput(request.body);
  const created = await asUser(db, response.locals.userSession, (tx, account) => createComment(tx, account, item, input));
  response.status(201).json(created);
}));
catalogCommentRouter.delete(collection + '/:commentId', noStore, requireUserSession, endpoint(async (db, request, response) => {
  rejectBody(request);
  fields(request.query, []);
  const item = uuid(request.params.itemId);
  const comment = uuid(request.params.commentId);
  await asUser(db, response.locals.userSession, (tx, account) => deleteOwnComment(tx, account, item, comment));
  response.status(204).end();
}));
for (const method of ['put', 'delete'] as const) {
  catalogCommentRouter[method](collection + '/:commentId/like', noStore, requireUserSession, endpoint(async (db, request, response) => {
    rejectBody(request);
    fields(request.query, []);
    const item = uuid(request.params.itemId);
    const comment = uuid(request.params.commentId);
    await asUser(db, response.locals.userSession, (tx, account) => changeCommentLike(tx, account, item, comment, method === 'put'));
    response.status(204).end();
  }));
}
catalogCommentRouter.use(handleBodyError);

adminCommentRouter.use(noStore, requireAdminSession);
adminCommentRouter.get('/', endpoint(async (db, request, response) => {
  rejectBody(request);
  response.json(await listAdminComments(db, commentCursor(request.query)));
}));
adminCommentRouter.patch('/:commentId/moderation', json, endpoint(async (db, request, response) => {
  fields(request.query, []);
  const id = uuid(request.params.commentId);
  const status = moderationDecision(request.body);
  const session = response.locals.adminSession;
  await catalogWrite(db, session, tx => moderateComment(tx, session.admin_id, id, status));
  response.status(204).end();
}));
adminCommentRouter.use(handleBodyError);
