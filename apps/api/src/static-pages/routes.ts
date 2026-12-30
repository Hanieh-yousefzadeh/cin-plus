import express from 'express';
import { requireAdminSession } from '../admin-auth/routes.ts';
import { fields, invalid } from '../catalog/input.ts';
import { missing } from '../catalog/service.ts';
import { aboutSlot, svgLimit, validatedSvg } from './about-assets.ts';
import { randomUUID } from 'node:crypto';
import { endpoint } from '../catalog/routes.ts';
import { siteContentWrite } from '../site-content-write.ts';
import { handleBodyError, noStore, rejectBody } from '../interactions/routes.ts';
import { pageChanges, pageKey } from './input.ts';
import { contactSlots, readPage, updatePage } from './service.ts';

export const staticPagesRouter = express.Router();
export const adminStaticPagesRouter = express.Router();
const json = express.json({ limit: '160kb', inflate: false });

function contactSlot(value: unknown) {
  const slot = contactSlots.find(slot => slot === value);
  if (!slot) invalid();
  return slot;
}

staticPagesRouter.get('/contact/assets/:slot', noStore, endpoint(async (db, request, response) => {
  rejectBody(request);
  fields(request.query, []);
  const slot = contactSlot(request.params.slot);
  const asset = await db.contactPageAsset.findFirst({ where: { slot, page_key: 'contact' }, select: { svg: true } });
  if (!asset) missing();
  response.set({
    'Content-Type': 'image/svg+xml',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; img-src data:; sandbox",
  }).send(Buffer.from(asset.svg));
}));

staticPagesRouter.get('/about/assets/:slot', noStore, endpoint(async (db, request, response) => {
  rejectBody(request);
  fields(request.query, []);
  const slot = aboutSlot(request.params.slot);
  const asset = await db.aboutPageAsset.findFirst({ where: { slot, page_key: 'about' }, select: { svg: true } });
  if (!asset) missing();
  response.set({
    'Content-Type': 'image/svg+xml',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; img-src data:; sandbox",
  }).send(Buffer.from(asset.svg));
}));

staticPagesRouter.get('/:page', noStore, endpoint(async (db, request, response) => {
  rejectBody(request);
  fields(request.query, []);
  const key = pageKey(request.params.page);
  response.json(await db.$transaction(tx => readPage(tx, key), { isolationLevel: 'RepeatableRead' }));
}));

adminStaticPagesRouter.use(noStore, requireAdminSession);
adminStaticPagesRouter.put('/contact/assets/:slot', express.raw({ type: 'image/svg+xml', limit: svgLimit, inflate: false }),
  endpoint(async (db, request, response) => {
    fields(request.query, []);
    if (!request.is('image/svg+xml')) invalid();
    const slot = contactSlot(request.params.slot);
    const svg = validatedSvg(request.body);
    await siteContentWrite(db, response.locals.adminSession, 'contact', async tx => {
      const page = await tx.staticPage.upsert({ where: { page_key: 'contact' },
        create: { id: randomUUID(), page_key: 'contact', body: '' }, update: { updated_at: new Date() }, select: { id: true } });
      await tx.contactPageAsset.upsert({ where: { page_id_slot: { page_id: page.id, slot } },
        create: { page_id: page.id, slot, svg }, update: { svg } });
    });
    response.status(204).end();
  }));
adminStaticPagesRouter.get(['/about', '/contact'], endpoint(async (db, request, response) => {
  rejectBody(request);
  fields(request.query, []);
  const key = request.path.toLowerCase().replace(/\/$/, '') === '/contact' ? 'contact' : 'about';
  response.json(await db.$transaction(tx => readPage(tx, key, { includeLastEditedAt: true }),
    { isolationLevel: 'RepeatableRead' }));
}));

adminStaticPagesRouter.put('/about/assets/:slot', express.raw({ type: 'image/svg+xml', limit: svgLimit, inflate: false }),
  endpoint(async (db, request, response) => {
    fields(request.query, []);
    if (!request.is('image/svg+xml')) invalid();
    const slot = aboutSlot(request.params.slot);
    const svg = validatedSvg(request.body);
    await siteContentWrite(db, response.locals.adminSession, 'about', async tx => {
      const page = await tx.staticPage.upsert({ where: { page_key: 'about' },
        create: { id: randomUUID(), page_key: 'about', body: '' }, update: { updated_at: new Date() }, select: { id: true } });
      await tx.aboutPageAsset.upsert({ where: { page_id_slot: { page_id: page.id, slot } },
        create: { page_id: page.id, slot, svg }, update: { svg } });
    });
    response.status(204).end();
  }));

adminStaticPagesRouter.patch('/:page', json, endpoint(async (db, request, response) => {
  fields(request.query, []);
  const key = pageKey(request.params.page);
  const changes = pageChanges(key, request.body);
  await siteContentWrite(db, response.locals.adminSession, key, tx => updatePage(tx, key, changes));
  response.status(204).end();
}));
adminStaticPagesRouter.use(handleBodyError);
