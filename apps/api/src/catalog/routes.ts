import express, { type ErrorRequestHandler, type Request, type RequestHandler, type Response } from 'express';
import { requireAdminSession } from '../admin-auth/routes.js';
import type { Database } from '../user-auth/service.js';
import { access, CatalogError, draft, fields, invalid, metadata, metadataFields, uuid } from './input.js';
import { catalogWrite, createItem, lockItem, missing } from './service.js';

export function endpoint(handler: (db: Database, request: Request, response: Response) => Promise<void>): RequestHandler {
  return async (request, response, next) => {
    try {
      const { getDatabase } = await import('../database.js');
      await handler(getDatabase(), request, response);
    } catch (error) {
      if (error instanceof CatalogError) response.status(error.status).json({ error: error.message });
      else if (error instanceof Error && 'code' in error && error.code === 'P2002') {
        response.status(409).json({ error: 'Catalog record conflicts with existing data.' });
      } else next(error);
    }
  };
}

export const adminCatalogRouter = express.Router();
const json = express.json({ limit: '16kb', inflate: false });
adminCatalogRouter.use((_request, response, next) => {
  response.set('Cache-Control', 'no-store');
  next();
});
adminCatalogRouter.use(requireAdminSession);

for (const [path, kind] of [['movies', 'movie'], ['series', 'series']] as const) {
  adminCatalogRouter.get('/' + path, endpoint(async (db, _request, response) => {
    response.json(await db.catalogItem.findMany({ where: { kind }, orderBy: [{ title: 'asc' }, { id: 'asc' }],
      include: { playable: true, urls: { where: { is_current: true } } } }));
  }));
  adminCatalogRouter.post('/' + path, json, endpoint(async (db, request, response) => {
    const input = draft(request.body, kind);
    response.status(201).json(await catalogWrite(db, response.locals.adminSession, tx => createItem(tx, kind, input)));
  }));
}
adminCatalogRouter.patch('/items/:id', json, endpoint(async (db, request, response) => {
  const id = uuid(request.params.id);
  const input = fields(request.body, [...metadataFields, 'access']);
  if (Object.keys(input).length === 0) invalid();
  const data = metadata(input);
  const accessLevel = input.access === undefined ? undefined : access(input.access);
  response.json(await catalogWrite(db, response.locals.adminSession, async tx => {
    const item = await lockItem(tx, id);
    if (item.deleted_at) throw new CatalogError(409, 'Catalog record is deleted.');
    if (accessLevel !== undefined) {
      if (!item.playable) invalid();
      await tx.playableItem.update({ where: { catalog_item_id: id }, data: { access_level: accessLevel } });
    }
    return tx.catalogItem.update({ where: { id }, data,
      include: { playable: true, urls: { where: { is_current: true } } } });
  }));
}));
adminCatalogRouter.get('/items/:id', endpoint(async (db, request, response) => {
  const item = await db.catalogItem.findUnique({ where: { id: uuid(request.params.id) },
    include: { playable: true, urls: { where: { is_current: true } } } });
  if (!item) missing();
  response.json(item);
}));

const handleBodyError: ErrorRequestHandler = (error: unknown, _request, response, next) => {
  if (typeof error === 'object' && error && 'type' in error) {
    if (error.type === 'entity.parse.failed') { response.status(400).json({ error: 'Invalid catalog request.' }); return; }
    if (error.type === 'entity.too.large') { response.status(413).json({ error: 'Catalog request is too large.' }); return; }
    if (error.type === 'encoding.unsupported' || error.type === 'charset.unsupported') {
      response.status(415).json({ error: 'Unsupported catalog request encoding.' }); return;
    }
  }
  next(error);
};
adminCatalogRouter.use(handleBodyError);
