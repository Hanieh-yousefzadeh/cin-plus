import express from 'express';
import { requireAdminSession } from '../admin-auth/routes.ts';
import { fields, invalid, uuid } from '../catalog/input.ts';
import { endpoint } from '../catalog/routes.ts';
import { siteContentWrite } from '../site-content-write.ts';
import { handleBodyError, noStore, rejectBody } from '../interactions/routes.ts';
import { adminHomepage, createSection, homepageLimit, orderSections, publicHomepage, publicRecentShelf,
  replaceComingSoon, replaceRecommendations, replaceSectionItems, replaceSlider, replaceStars } from './service.ts';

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

for (const [path, kind] of [['/recent-movies', 'movie'], ['/recent-series', 'series']] as const) {
  homepageRouter.get(path, noStore, endpoint(async (db, request, response) => {
    rejectBody(request);
    fields(request.query, []);
    response.json(await db.$transaction(tx => publicRecentShelf(tx, kind), { isolationLevel: 'RepeatableRead' }));
  }));
}

adminHomepageRouter.use(noStore, requireAdminSession);
adminHomepageRouter.get('/', endpoint(async (db, request, response) => {
  rejectBody(request);
  fields(request.query, []);
  response.json(await db.$transaction(adminHomepage, { isolationLevel: 'RepeatableRead' }));
}));

adminHomepageRouter.post('/sections', json, endpoint(async (db, request, response) => {
  fields(request.query, []);
  const { title } = fields(request.body, ['title']);
  const section = await siteContentWrite(db, response.locals.adminSession, 'homepage', tx => createSection(tx, title));
  response.status(201).json(section);
}));

for (const [path, replace] of [
  ['/slider', replaceSlider], ['/stars', replaceStars], ['/recommendations', replaceRecommendations],
  ['/coming-soon', replaceComingSoon],
  ['/section-order', orderSections],
] as const) {
  adminHomepageRouter.put(path, json, endpoint(async (db, request, response) => {
    fields(request.query, []);
    const selected = ids(request.body);
    await siteContentWrite(db, response.locals.adminSession, 'homepage', tx => replace(tx, selected));
    response.status(204).end();
  }));
}

adminHomepageRouter.put('/sections/:id/items', json, endpoint(async (db, request, response) => {
  fields(request.query, []);
  const section = uuid(request.params.id);
  const selected = ids(request.body);
  await siteContentWrite(db, response.locals.adminSession, 'homepage', tx => replaceSectionItems(tx, section, selected));
  response.status(204).end();
}));

adminHomepageRouter.use(handleBodyError);
