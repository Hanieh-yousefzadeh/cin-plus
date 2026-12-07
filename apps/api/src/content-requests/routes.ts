import express from 'express';
import { fields } from '../catalog/input.js';
import { endpoint } from '../catalog/routes.js';
import { handleBodyError, noStore } from '../interactions/routes.js';
import { asUser } from '../interactions/service.js';
import { requireUserSession } from '../user-auth/routes.js';
import { contentRequestInput } from './input.js';
import { submitContentRequest } from './service.js';

const json = express.json({ limit: '16kb', inflate: false });
export const userContentRequestRouter = express.Router();

userContentRequestRouter.post('/', noStore, requireUserSession, json, endpoint(async (db, request, response) => {
  fields(request.query, []);
  const input = contentRequestInput(request.body);
  const result = await asUser(db, response.locals.userSession, (tx, account) => submitContentRequest(tx, account, input));
  response.status(result.created ? 201 : 200).json(result.receipt);
}));
userContentRequestRouter.use(handleBodyError);
