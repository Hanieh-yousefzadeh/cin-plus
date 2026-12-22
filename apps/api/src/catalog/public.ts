import express from 'express';
import type { Transaction } from '../user-auth/service.ts';
import { slug, uuid } from './input.ts';
import { currentUrl, discover, discoveryQuery, peopleDirectory, peopleQuery, personProfile, publicChildren, publicItem, publicRelations, urlSegment } from './discovery.ts';
import { endpoint } from './routes.ts';
import { missing } from './service.ts';

export const publicCatalogRouter = express.Router();

export function visible(record: { published_at: Date | null; deleted_at: Date | null }) {
  return record.published_at !== null && record.deleted_at === null;
}

async function lookup(tx: Transaction, scope: string, input: unknown) {
  const route = await tx.urlRecord.findUnique({ where: { scope_key_slug_key: { scope_key: scope, slug_key: slug(input) } } });
  if (!route) missing();
  return route;
}

for (const [path, search] of [['/items', false], ['/search', true]] as const) {
  publicCatalogRouter.get(path, endpoint(async (db, request, response) => {
    const query = discoveryQuery(request.query, search);
    response.json(await db.$transaction(tx => discover(tx, query), { isolationLevel: 'RepeatableRead' }));
  }));
}
publicCatalogRouter.get('/people', endpoint(async (db, request, response) => {
  const query = peopleQuery(request.query);
  response.json(await db.$transaction(tx => peopleDirectory(tx, query), { isolationLevel: 'RepeatableRead' }));
}));
publicCatalogRouter.get('/people/:id', endpoint(async (db, request, response) => {
  const id = uuid(request.params.id);
  response.json(await db.$transaction(tx => personProfile(tx, id), { isolationLevel: 'RepeatableRead' }));
}));

async function itemForRoute(tx: Transaction, id: string | null) {
  if (!id) missing();
  const item = await tx.catalogItem.findUnique({ where: { id }, include: { urls: currentUrl, playable: true } });
  if (!item || !visible(item) || !item.urls.length) missing();
  return item;
}

publicCatalogRouter.get(['/movies/:item', '/series/:item', '/series/:item/seasons/:season',
  '/series/:item/seasons/:season/episodes/:episode'], endpoint(async (db, request, response) => {
  const movie = request.path.startsWith('/movies/');
  const result = await db.$transaction(async tx => {
    const rootRoute = await lookup(tx, movie ? 'movie' : 'series', request.params.item);
    const root = await itemForRoute(tx, rootRoute.catalog_item_id);
    if (root.kind !== (movie ? 'movie' : 'series')) missing();
    const rootPath = `/catalog/${movie ? 'movies' : 'series'}/${urlSegment(root.urls[0].slug_key)}`;
    if (!request.params.season) return { path: rootPath, data: {
      ...publicItem(root), ...await publicRelations(tx, root.id),
      ...(!movie && { seasons: await publicChildren(tx, 'series', root.id, rootPath) }),
    } };

    const seasonRoute = await lookup(tx, `series:${root.id}`, request.params.season);
    if (!seasonRoute.season_id) missing();
    const season = await tx.season.findUnique({ where: { id: seasonRoute.season_id, series_id: root.id }, include: { urls: currentUrl } });
    if (!season || !visible(season) || !season.urls.length) missing();
    const seasonPath = `${rootPath}/seasons/${urlSegment(season.urls[0].slug_key)}`;
    if (!request.params.episode) return { path: seasonPath, data: { id: season.id, seasonNumber: season.season_number, imageKey: season.image_key,
      episodes: await publicChildren(tx, 'season', season.id, seasonPath) } };

    const episodeRoute = await lookup(tx, `season:${season.id}`, request.params.episode);
    const episode = await itemForRoute(tx, episodeRoute.catalog_item_id);
    if (episode.kind !== 'episode' || episode.playable?.season_id !== season.id) missing();
    return { path: `${seasonPath}/episodes/${urlSegment(episode.urls[0].slug_key)}`, data: { ...publicItem(episode), ...await publicRelations(tx, episode.id, root.id) } };
  }, { isolationLevel: 'RepeatableRead' });

  if (request.originalUrl.split('?')[0] !== result.path) response.set('Cache-Control', 'no-store').redirect(301, result.path);
  else response.json({ ...result.data, path: result.path });
}));
