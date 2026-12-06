import { randomUUID } from 'node:crypto';
import express, { type ErrorRequestHandler, type Request, type RequestHandler, type Response } from 'express';
import { requireAdminSession } from '../admin-auth/routes.js';
import type { Database } from '../user-auth/service.js';
import { access, CatalogError, draft, fields, invalid, metadata, metadataFields, number, slug, uuid } from './input.js';
import { changeLifecycle, replaceSlug, type CatalogMediaReadiness } from './lifecycle.js';
import { catalogWrite, createItem, lockItem, lockSeason, missing, rejectDeleted } from './service.js';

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

export function createAdminCatalogRouter(readiness?: CatalogMediaReadiness) {
  const adminCatalogRouter = express.Router();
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
    const input = fields(request.body, [...metadataFields, 'access', 'episodeNumber']);
    if (Object.keys(input).length === 0) invalid();
    const data = metadata(input);
    const episodeNumber = input.episodeNumber === undefined ? undefined : number(input.episodeNumber);
    const accessLevel = input.access === undefined ? undefined : access(input.access);
    response.json(await catalogWrite(db, response.locals.adminSession, async tx => {
      const item = await lockItem(tx, id);
      rejectDeleted(item);
      if (accessLevel !== undefined || episodeNumber !== undefined) {
        if (!item.playable || (episodeNumber !== undefined && item.kind !== 'episode')) invalid();
        await tx.playableItem.update({ where: { catalog_item_id: id },
          data: { access_level: accessLevel, episode_number: episodeNumber } });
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

  adminCatalogRouter.get('/series/:seriesId/seasons', endpoint(async (db, request, response) => {
    const seriesId = uuid(request.params.seriesId);
    if (!await db.seriesDetail.findUnique({ where: { catalog_item_id: seriesId }, select: { catalog_item_id: true } })) missing();
    response.json(await db.season.findMany({ where: { series_id: seriesId }, orderBy: { season_number: 'asc' },
      include: { urls: { where: { is_current: true } } } }));
  }));

  adminCatalogRouter.post('/series/:seriesId/seasons', json, endpoint(async (db, request, response) => {
    const seriesId = uuid(request.params.seriesId);
    const input = fields(request.body, ['seasonNumber', 'slug']);
    const seasonNumber = number(input.seasonNumber);
    const slugKey = slug(input.slug);
    response.status(201).json(await catalogWrite(db, response.locals.adminSession, async tx => {
      const series = await lockItem(tx, seriesId);
      if (series.kind !== 'series') missing();
      rejectDeleted(series);
      return tx.season.create({ data: {
        id: randomUUID(), series_id: seriesId, season_number: seasonNumber,
        urls: { create: { id: randomUUID(), scope_key: `series:${seriesId}`, slug_key: slugKey, is_current: true } },
      }, include: { urls: true } });
    }));
  }));

  adminCatalogRouter.patch('/seasons/:id', json, endpoint(async (db, request, response) => {
    const id = uuid(request.params.id);
    const seasonNumber = number(fields(request.body, ['seasonNumber']).seasonNumber);
    response.json(await catalogWrite(db, response.locals.adminSession, async tx => {
      const { season, series } = await lockSeason(tx, id);
      rejectDeleted(series);
      rejectDeleted(season);
      return tx.season.update({ where: { id }, data: { season_number: seasonNumber },
        include: { urls: { where: { is_current: true } } } });
    }));
  }));

  adminCatalogRouter.get('/seasons/:id/episodes', endpoint(async (db, request, response) => {
    const id = uuid(request.params.id);
    if (!await db.season.findUnique({ where: { id }, select: { id: true } })) missing();
    response.json(await db.catalogItem.findMany({
      where: { playable: { season_id: id } }, orderBy: { playable: { episode_number: 'asc' } },
      include: { playable: true, urls: { where: { is_current: true } } },
    }));
  }));

  adminCatalogRouter.post('/seasons/:id/episodes', json, endpoint(async (db, request, response) => {
    const id = uuid(request.params.id);
    const input = draft(request.body, 'episode');
    response.status(201).json(await catalogWrite(db, response.locals.adminSession, async tx => {
      const { season, series } = await lockSeason(tx, id);
      rejectDeleted(series);
      rejectDeleted(season);
      return createItem(tx, 'episode', input, id);
    }));
  }));

  for (const [resource, target] of [['items', 'item'], ['seasons', 'season']] as const) {
    for (const action of ['publish', 'unpublish', 'delete', 'restore'] as const) {
      adminCatalogRouter.post(`/${resource}/:id/${action}`, endpoint(async (db, request, response) => {
        const id = uuid(request.params.id);
        await catalogWrite(db, response.locals.adminSession, tx => changeLifecycle(tx, readiness, target, id, action));
        response.status(204).end();
      }));
    }
    adminCatalogRouter.patch(`/${resource}/:id/slug`, json, endpoint(async (db, request, response) => {
      const id = uuid(request.params.id);
      const slugKey = slug(fields(request.body, ['slug']).slug);
      await catalogWrite(db, response.locals.adminSession, tx => replaceSlug(tx, target, id, slugKey));
      response.status(204).end();
    }));
  }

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
  return adminCatalogRouter;
}
