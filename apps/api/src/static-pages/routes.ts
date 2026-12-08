import express from 'express';
import { requireAdminSession } from '../admin-auth/routes.js';
import { fields } from '../catalog/input.js';
import { endpoint } from '../catalog/routes.js';
import { siteContentWrite } from '../site-content-write.js';
import { handleBodyError, noStore, rejectBody } from '../interactions/routes.js';
import { pageChanges, pageKey } from './input.js';
import { readPage, updatePage } from './service.js';

export const staticPagesRouter = express.Router();
export const adminStaticPagesRouter = express.Router();
const json = express.json({ limit: '160kb', inflate: false });

staticPagesRouter.get('/:page', noStore, endpoint(async (db, request, response) => {
  rejectBody(request);
  fields(request.query, []);
  const key = pageKey(request.params.page);
  response.json(await db.$transaction(tx => readPage(tx, key), { isolationLevel: 'RepeatableRead' }));
}));

adminStaticPagesRouter.use(noStore, requireAdminSession);
adminStaticPagesRouter.patch('/:page', json, endpoint(async (db, request, response) => {
  fields(request.query, []);
  const key = pageKey(request.params.page);
  const changes = pageChanges(key, request.body);
  await siteContentWrite(db, response.locals.adminSession, key, tx => updatePage(tx, key, changes));
  response.status(204).end();
}));
adminStaticPagesRouter.use(handleBodyError);
