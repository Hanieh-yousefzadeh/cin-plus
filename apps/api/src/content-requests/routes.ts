import express from 'express';
import { requireAdminSession } from '../admin-auth/routes.ts';
import { fields, uuid } from '../catalog/input.ts';
import { catalogWrite } from '../catalog/service.ts';
import { favoritePage } from '../interactions/input.ts';
import { endpoint } from '../catalog/routes.ts';
import { handleBodyError, noStore, rejectBody } from '../interactions/routes.ts';
import { asUser } from '../interactions/service.ts';
import { requireUserSession } from '../user-auth/routes.ts';
import { finalizeRequestGroup, listGroupRequests, listRequestGroups } from './admin-service.ts';
import { contentRequestInput, groupPage, requestDecision } from './input.ts';
import { submitContentRequest } from './service.ts';

const json = express.json({ limit: '16kb', inflate: false });
export const userContentRequestRouter = express.Router();

userContentRequestRouter.post('/', noStore, requireUserSession, json, endpoint(async (db, request, response) => {
  fields(request.query, []);
  const input = contentRequestInput(request.body);
  const result = await asUser(db, response.locals.userSession, (tx, account) => submitContentRequest(tx, account, input));
  response.status(result.created ? 201 : 200).json(result.receipt);
}));
userContentRequestRouter.use(handleBodyError);

export const adminContentRequestRouter = express.Router();
adminContentRequestRouter.use(noStore, requireAdminSession);

adminContentRequestRouter.get('/', endpoint(async (db, request, response) => {
  rejectBody(request);
  const page = groupPage(request.query);
  response.json(await catalogWrite(db, response.locals.adminSession, tx => listRequestGroups(tx, page)));
}));

adminContentRequestRouter.get('/:groupId/requests', endpoint(async (db, request, response) => {
  rejectBody(request);
  const group = uuid(request.params.groupId);
  const page = favoritePage(request.query);
  response.json(await catalogWrite(db, response.locals.adminSession, tx => listGroupRequests(tx, group, page)));
}));

adminContentRequestRouter.patch('/:groupId/status', json, endpoint(async (db, request, response) => {
  fields(request.query, []);
  const group = uuid(request.params.groupId);
  const status = requestDecision(request.body);
  const session = response.locals.adminSession;
  await catalogWrite(db, session, tx => finalizeRequestGroup(tx, session.admin_id, group, status));
  response.status(204).end();
}));
adminContentRequestRouter.use(handleBodyError);
