import express from 'express';
import type { Transaction } from '../user-auth/service.ts';
import { slug, uuid } from './input.ts';
import { currentUrl, discover, discoveryQuery, globalSearch, peopleDirectory, peopleQuery, personProfile, publicChildren, publicItem, publicRelations, publicVisible, urlSegment } from './discovery.ts';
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
    if (search && request.query.scope === 'global') {
      response.set('Cache-Control', 'no-store');
      response.json(await db.$transaction(async tx => {
        await tx.$executeRaw`SET LOCAL statement_timeout = '2s'`;
        return globalSearch(tx, request.query);
      }, { isolationLevel: 'RepeatableRead' }));
      return;
    }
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

async function relatedTitles(tx: Transaction, id: string, genreIds: string[]) {
  if (!genreIds.length) return [];
  const rows = await tx.catalogItem.findMany({
    where: { AND: [publicVisible, { id: { not: id }, kind: { in: ['movie', 'series'] },
      genres: { some: { genre_id: { in: genreIds } } } }] },
    include: { playable: true, urls: currentUrl, genres: {
      orderBy: [{ genre: { name: 'asc' } }, { genre_id: 'asc' }],
      select: { genre: { select: { id: true, name: true } } },
    } },
    orderBy: [{ title: 'asc' }, { id: 'asc' }],
    take: 12,
  });
  return rows.map(row => ({
    ...publicItem(row),
    path: `/catalog/${row.kind === 'movie' ? 'movies' : 'series'}/${urlSegment(row.urls[0].slug_key)}`,
    genres: row.genres.map(({ genre }) => genre),
    imdbScore: row.imdb_score,
  }));
}

publicCatalogRouter.get(['/movies/:item', '/series/:item', '/series/:item/seasons/:season',
  '/series/:item/seasons/:season/episodes/:episode'], endpoint(async (db, request, response) => {
  const movie = request.path.startsWith('/movies/');
  const result = await db.$transaction(async tx => {
    const rootRoute = await lookup(tx, movie ? 'movie' : 'series', request.params.item);
    const root = await itemForRoute(tx, rootRoute.catalog_item_id);
    if (root.kind !== (movie ? 'movie' : 'series')) missing();
    const rootPath = `/catalog/${movie ? 'movies' : 'series'}/${urlSegment(root.urls[0].slug_key)}`;
    if (!request.params.season) {
      const relations = await publicRelations(tx, root.id);
      const related = await relatedTitles(tx, root.id, relations.genres.map(genre => genre.id));
      const memberships = await tx.collectionItem.findMany({
        where: { catalog_item_id: root.id, collection: { published_at: { not: null }, deleted_at: null } },
        orderBy: { collection: { slug: 'asc' } },
        select: { collection: { select: { slug: true, title: true } } },
      });
      return { path: rootPath, data: {
        ...publicItem(root), ...relations,
        synopsis: root.synopsis,
        originalReleaseDate: root.original_release_date?.toISOString().slice(0, 10) ?? null,
        imdbScore: root.imdb_score,
        runtimeMinutes: root.runtime_minutes,
        backdropKey: root.backdrop_key,
        related,
        collections: memberships.map(({ collection }) => collection),
        ...(!movie && { seasons: await publicChildren(tx, 'series', root.id, rootPath) }),
      } };
    }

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
