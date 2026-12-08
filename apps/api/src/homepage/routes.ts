import express from 'express';
import { requireAdminSession } from '../admin-auth/routes.js';
import { fields, invalid, uuid } from '../catalog/input.js';
import { endpoint } from '../catalog/routes.js';
import { catalogWrite } from '../catalog/service.js';
import { handleBodyError, noStore, rejectBody } from '../interactions/routes.js';
import { adminHomepage, createSection, homepageLimit, lockHomepage, orderSections, publicHomepage,
  replaceRecommendations, replaceSectionItems, replaceSlider, replaceStars } from './service.js';

export const homepageRouter = express.Router();
export const adminHomepageRouter = express.Router();
const json = express.json({ limit: '8kb', inflate: false });

function ids(body: unknown) {
  const { ids: values } = fields(body, ['ids']);
  if (!Array.isArray(values) || values.length > homepageLimit) invalid();
  const parsed = values.map(uuid);
  if (new Set(parsed).size !== parsed.length) invalid();
  return parsed;
}

homepageRouter.get('/', noStore, endpoint(async (db, request, response) => {
  rejectBody(request);
  fields(request.query, []);
  response.json(await db.$transaction(publicHomepage, { isolationLevel: 'RepeatableRead' }));
}));

adminHomepageRouter.use(noStore, requireAdminSession);
adminHomepageRouter.get('/', endpoint(async (db, request, response) => {
  rejectBody(request);
  fields(request.query, []);
  response.json(await db.$transaction(adminHomepage, { isolationLevel: 'RepeatableRead' }));
}));

adminHomepageRouter.post('/sections', json, endpoint(async (db, request, response) => {
  fields(request.query, []);
  const { title } = fields(request.body, ['title']);
  const section = await catalogWrite(db, response.locals.adminSession, async tx => {
    await lockHomepage(tx);
    return createSection(tx, title);
  });
  response.status(201).json(section);
}));

for (const [path, replace] of [
  ['/slider', replaceSlider], ['/stars', replaceStars], ['/recommendations', replaceRecommendations],
  ['/section-order', orderSections],
] as const) {
  adminHomepageRouter.put(path, json, endpoint(async (db, request, response) => {
    fields(request.query, []);
    const selected = ids(request.body);
    await catalogWrite(db, response.locals.adminSession, async tx => {
      await lockHomepage(tx);
      await replace(tx, selected);
    });
    response.status(204).end();
  }));
}

adminHomepageRouter.put('/sections/:id/items', json, endpoint(async (db, request, response) => {
  fields(request.query, []);
  const section = uuid(request.params.id);
  const selected = ids(request.body);
  await catalogWrite(db, response.locals.adminSession, async tx => {
    await lockHomepage(tx);
    await replaceSectionItems(tx, section, selected);
  });
  response.status(204).end();
}));

adminHomepageRouter.use(handleBodyError);
