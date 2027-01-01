import { randomUUID } from 'node:crypto';
import express, { type ErrorRequestHandler, type Request, type RequestHandler, type Response } from 'express';
import { requireAdminSession } from '../admin-auth/routes.ts';
import type { Prisma } from '../generated/prisma/client.ts';
import type { Database, Transaction } from '../user-auth/service.ts';
import { siteContentWrite } from '../site-content-write.ts';
import { matchingAdminTitles } from './discovery.ts';
import { access, CatalogError, draft, fields, invalid, metadata, metadataFields, number, slug, uuid, classifications, creditInput, opaqueFileKey, personInput, text, publicationStatus, synopsis, requireUpcomingReleaseDate, upcomingFields } from './input.ts';
import { seriesEditorDetails } from './input.ts';
import { changeLifecycle, replaceSlug } from './lifecycle.ts';
import { publicationInput, submitPublication } from './publication.ts';
import { catalogWrite, createItem, lockItem, lockSeason, missing, rejectDeleted, publicationUpdate, removeComingSoonSelection, requireActiveAdminSession } from './service.ts';

const adminCatalogPageSize = 5;

export function adminCatalogQuery(query: unknown) {
  const input = fields(query, ['kind', 'status', 'page', 'q', 'genre']);
  const { kind, status = 'published', page = '1' } = input;
  if ((kind !== 'movie' && kind !== 'series' && !(kind === 'all' && status === 'draft')) ||
    (status !== 'published' && status !== 'draft') ||
    typeof page !== 'string' || !/^[1-9][0-9]{0,8}$/.test(page)) invalid();
  return {
    kind, status, page: Number(page),
    query: input.q === undefined ? undefined : text(input.q, 250),
    genre: input.genre === undefined ? undefined : uuid(input.genre),
  } as const;
}

export async function adminCatalogPage(tx: Transaction, adminId: string, input: ReturnType<typeof adminCatalogQuery>) {
  const { kind, status, query, genre } = input;
  const scope: Prisma.CatalogItemWhereInput = {
    kind: kind === 'all' ? { in: ['movie', 'series'] } : kind, deleted_at: null, is_coming_soon: false,
    published_at: status === 'draft' ? null : { not: null },
  };
  const matches = query ? await matchingAdminTitles(tx, query, { kind, status }) : null;
  const where: Prisma.CatalogItemWhereInput = {
    ...scope,
    ...(matches && { id: { in: matches.map(match => match.id) } }),
    ...(genre && { genres: { some: { genre_id: genre } } }),
  };
  const [total, genres, admin] = await Promise.all([
    tx.catalogItem.count({ where }),
    tx.genre.findMany({
      where: { assignments: { some: { item: scope } } },
      select: { id: true, name: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }],
    }),
    tx.adminAccount.findUniqueOrThrow({ where: { id: adminId }, select: { username_key: true } }),
  ]);
  const pageCount = Math.max(1, Math.ceil(total / adminCatalogPageSize));
  const page = Math.min(input.page, pageCount);
  const items = await tx.catalogItem.findMany({
    where, orderBy: [{ title: 'asc' }, { id: 'asc' }],
    skip: (page - 1) * adminCatalogPageSize, take: adminCatalogPageSize,
    select: { id: true, kind: true, title: true, release_year: true, image_key: true, genres: {
      select: { genre: { select: { id: true, name: true } } },
      orderBy: [{ genre: { name: 'asc' } }, { genre_id: 'asc' }],
    } },
  });
  const ids = items.map(item => item.id);
  const seriesCounts = new Map<string, { seasons: number; episodes: number }>();
  if (kind === 'series' && ids.length > 0) {
    const seasons = await tx.season.findMany({
      where: { series_id: { in: ids }, deleted_at: null },
      select: { series_id: true, _count: { select: {
        episodes: { where: { kind: 'episode', item: { deleted_at: null } } },
      } } },
    });
    for (const season of seasons) {
      const count = seriesCounts.get(season.series_id) ?? { seasons: 0, episodes: 0 };
      count.seasons += 1;
      count.episodes += season._count.episodes;
      seriesCounts.set(season.series_id, count);
    }
  }
  const playable: Prisma.PlayableItemWhereInput = { OR: [
    { kind: 'movie', catalog_item_id: { in: ids } },
    { kind: 'episode', item: { published_at: { not: null }, deleted_at: null },
      season: { series_id: { in: ids }, published_at: { not: null }, deleted_at: null } },
  ] };
  const outputs = ids.length === 0 ? [] : await tx.qualityOutput.findMany({
    where: {
      enabled: true, deleted_at: null,
      release: { status: 'active', active_for: { isNot: null }, edition: {
        playable, edition_kind: { in: ['persian_dubbed', 'original_fa_burned'] },
      } },
      OR: [
        { download_status: 'ready', download: { isNot: null } },
        { hls_status: 'ready', hls_playlist_key: { not: null }, hls: { health: 'healthy' },
          release: { edition: { playable: { republish_required: false } } } },
      ],
    },
    select: { resolution: true, release: { select: {
      playable_id: true, edition: { select: { playable: { select: { season: { select: { series_id: true } } } } } },
    } } },
  });
  const resolutions = new Map<string, Set<number>>();
  for (const { resolution, release } of outputs) {
    const id = release.edition.playable.season?.series_id ?? release.playable_id;
    const values = resolutions.get(id) ?? new Set<number>();
    values.add(resolution);
    resolutions.set(id, values);
  }
  return {
    admin: { username: admin.username_key }, page, pageCount, pageSize: adminCatalogPageSize, total, genres,
    items: items.map(item => ({
      id: item.id, kind: item.kind, title: item.title, year: item.release_year,
      hasPoster: item.image_key !== null, genres: item.genres.map(({ genre }) => genre),
      qualities: [...(resolutions.get(item.id) ?? [])].sort((left, right) => right - left),
      ...(kind === 'series' && { seriesCounts: seriesCounts.get(item.id) ?? { seasons: 0, episodes: 0 } }),
    })),
  };
}

function genreNameKey(name: string) {
  return name.normalize('NFKC').toLowerCase().replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/[\s\u200c-]+/g, '');
}

function isWuxia(name: string) {
  return ['wuxia', 'ووشیا'].includes(genreNameKey(name));
}

function rejectRetiredGenre(name: string) {
  switch (genreNameKey(name)) {
    case 'war':
    case 'جنگ':
      throw new CatalogError(400, 'War is no longer a catalog genre.');
    case 'blackcomedy':
    case 'کمدیسیاه':
      throw new CatalogError(400, 'Black Comedy is no longer a catalog genre.');
  }
}

async function actionGenre(tx: Transaction) {
  const genres = await tx.genre.findMany({ where: { slug: 'action' }, take: 2 });
  if (genres.length !== 1) throw new CatalogError(409, 'Exactly one Action genre is required to resolve Wuxia.');
  return genres[0];
}

export function endpoint(handler: (db: Database, request: Request, response: Response) => Promise<void>): RequestHandler {
  return async (request, response, next) => {
    try {
      const { getDatabase } = await import('../database.ts');
      await handler(getDatabase(), request, response);
    } catch (error) {
      if (error instanceof CatalogError) response.status(error.status).json({ error: error.message });
      else if (error instanceof Error && 'code' in error && (error.code === 'P2002' || error.code === 'P2003')) {
        response.status(409).json({ error: 'Catalog record conflicts with existing data.' });
      } else next(error);
    }
  };
}

export function createAdminCatalogRouter() {
  const adminCatalogRouter = express.Router();
  const json = express.json({ limit: '16kb', inflate: false });
  adminCatalogRouter.use((_request, response, next) => {
    response.set('Cache-Control', 'no-store');
    next();
  });
  adminCatalogRouter.use(requireAdminSession);

  adminCatalogRouter.get('/listing', endpoint(async (db, request, response) => {
    const input = adminCatalogQuery(request.query);
    const session = response.locals.adminSession;
    const page = await db.$transaction(async tx => {
      await requireActiveAdminSession(tx, session);
      return adminCatalogPage(tx, session.admin_id, input);
    }, { isolationLevel: 'RepeatableRead' });
    response.json(page);
  }));

  adminCatalogRouter.post('/items/bulk-delete', json, endpoint(async (db, request, response) => {
    fields(request.query, []);
    const { ids } = fields(request.body, ['ids']);
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > adminCatalogPageSize) invalid();
    const targets = ids.map(uuid).sort();
    if (new Set(targets).size !== targets.length) invalid();
    await catalogWrite(db, response.locals.adminSession, async tx => {
      const count = await tx.catalogItem.count({ where: { id: { in: targets }, kind: { in: ['movie', 'series'] } } });
      if (count !== targets.length) missing();
      for (const id of targets) await changeLifecycle(tx, 'item', id, 'delete');
    });
    response.status(204).end();
  }));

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
  adminCatalogRouter.post('/items/:id/publication', json, endpoint(async (db, request, response) => {
    fields(request.query, []);
    const id = uuid(request.params.id);
    const input = publicationInput(request.body);
    const session = response.locals.adminSession;
    const write = (tx: Transaction) => submitPublication(tx, id, input);
    if (input.mode === 'collection') await catalogWrite(db, session, write);
    else await siteContentWrite(db, session, 'homepage', write);
    response.status(204).end();
  }));

  adminCatalogRouter.patch('/items/:id', json, endpoint(async (db, request, response) => {
    const id = uuid(request.params.id);
    const input = fields(request.body, [...metadataFields, ...upcomingFields, 'access', 'episodeNumber']);
    if (Object.keys(input).length === 0) invalid();
    const data = metadata(input);
    const status = publicationStatus(input.status);
    const summary = synopsis(input.synopsis);
    const episodeNumber = input.episodeNumber === undefined ? undefined : number(input.episodeNumber);
    const accessLevel = input.access === undefined ? undefined : access(input.access);
    response.json(await catalogWrite(db, response.locals.adminSession, async tx => {
      const item = await lockItem(tx, id);
      rejectDeleted(item);
      if (item.kind === 'episode' && (status !== undefined || summary !== undefined)) invalid();
      const isComingSoon = status === undefined ? item.is_coming_soon : status === 'coming_soon';
      requireUpcomingReleaseDate(isComingSoon, data.original_release_date === undefined
        ? item.original_release_date : data.original_release_date);
      if (accessLevel !== undefined || episodeNumber !== undefined) {
        if (!item.playable || (episodeNumber !== undefined && item.kind !== 'episode')) invalid();
        await tx.playableItem.update({ where: { catalog_item_id: id },
          data: { access_level: accessLevel, episode_number: episodeNumber } });
      }
      if (item.is_coming_soon && (!isComingSoon || data.image_key === null)) await removeComingSoonSelection(tx, id);
      const publication = await publicationUpdate(tx, status, item.published_at);
      return tx.catalogItem.update({ where: { id }, data: { ...data, ...publication, synopsis: summary },
        include: { playable: true, urls: { where: { is_current: true } } } });
    }));
  }));
  adminCatalogRouter.get('/items/:id', endpoint(async (db, request, response) => {
    const item = await db.catalogItem.findUnique({ where: { id: uuid(request.params.id) },
      include: { playable: true, urls: { where: { is_current: true } } } });
    if (!item) missing();
    response.json(item);
  }));

  adminCatalogRouter.put('/series/:seriesId/details', json, endpoint(async (db, request, response) => {
    fields(request.query, []);
    const id = uuid(request.params.seriesId);
    const { title_fa, ...details } = seriesEditorDetails(request.body);
    await catalogWrite(db, response.locals.adminSession, async tx => {
      const item = await lockItem(tx, id);
      if (item.kind !== 'series') missing();
      rejectDeleted(item);
      if (item.published_at || item.is_coming_soon) throw new CatalogError(409, 'Content has already been submitted.');
      await tx.catalogItem.update({ where: { id }, data: { title_fa } });
      await tx.seriesDetail.update({ where: { catalog_item_id: id }, data: details });
    });
    response.status(204).end();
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
        await catalogWrite(db, response.locals.adminSession, tx => changeLifecycle(tx, target, id, action));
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

  for (const resource of ['genres', 'categories', 'people'] as const) {
    const list = '/' + resource;
    const record = list + '/:id';
    adminCatalogRouter.get(list, endpoint(async (db, _request, response) => {
      if (resource === 'genres') response.json(await db.genre.findMany({ orderBy: [{ name: 'asc' }, { id: 'asc' }] }));
      else if (resource === 'categories') response.json(await db.category.findMany({ orderBy: [{ name: 'asc' }, { id: 'asc' }] }));
      else response.json(await db.person.findMany({ orderBy: [{ last_name: 'asc' }, { first_name: 'asc' }, { id: 'asc' }] }));
    }));
    adminCatalogRouter.post(list, json, endpoint(async (db, request, response) => {
      const id = randomUUID();
      const { value, status } = await catalogWrite(db, response.locals.adminSession, async tx => {
        if (resource === 'people') {
          return { value: await tx.person.create({ data: { id, ...personInput(request.body) } }), status: 201 };
        }
        const data = { id, name: text(fields(request.body, ['name']).name, 120) };
        if (resource === 'genres') {
          rejectRetiredGenre(data.name);
          if (isWuxia(data.name)) return { value: await actionGenre(tx), status: 200 };
        }
        const value = resource === 'genres' ? await tx.genre.create({ data }) : await tx.category.create({ data });
        return { value, status: 201 };
      });
      response.status(status).json(value);
    }));
    adminCatalogRouter.put(record, json, endpoint(async (db, request, response) => {
      const id = uuid(request.params.id);
      await catalogWrite(db, response.locals.adminSession, async tx => {
        if (resource === 'people') {
          if (!(await tx.person.updateMany({ where: { id }, data: personInput(request.body) })).count) missing();
          return;
        }
        const data = { name: text(fields(request.body, ['name']).name, 120) };
        if (resource === 'genres') {
          rejectRetiredGenre(data.name);
          if (isWuxia(data.name)) {
            if (id !== (await actionGenre(tx)).id) {
              throw new CatalogError(409, 'Wuxia resolves to the existing Action genre. Use that genre instead.');
            }
            return;
          }
        }
        const result = resource === 'genres' ? await tx.genre.updateMany({ where: { id }, data })
          : await tx.category.updateMany({ where: { id }, data });
        if (!result.count) missing();
      });
      response.status(204).end();
    }));
    adminCatalogRouter.delete(record, endpoint(async (db, request, response) => {
      const id = uuid(request.params.id);
      if (request.query.confirm !== 'true') invalid();
      await catalogWrite(db, response.locals.adminSession, async tx => {
        const result = resource === 'genres' ? await tx.genre.deleteMany({ where: { id } })
          : resource === 'categories' ? await tx.category.deleteMany({ where: { id } })
          : await tx.person.deleteMany({ where: { id } });
        if (!result.count) missing();
      });
      response.status(204).end();
    }));
  }

  for (const resource of ['genres', 'categories'] as const) {
    adminCatalogRouter.put(`/items/:id/${resource}`, json, endpoint(async (db, request, response) => {
      const id = uuid(request.params.id);
      const ids = classifications(request.body);
      await catalogWrite(db, response.locals.adminSession, async tx => {
        const item = await lockItem(tx, id);
        rejectDeleted(item);
        if (resource === 'genres') {
          let genreIds = ids;
          if (item.kind === 'movie' && ids.length) {
            const genres = await tx.genre.findMany({ where: { id: { in: ids } } });
            for (const genre of genres) rejectRetiredGenre(genre.name);
            const wuxiaIds = new Set(genres.filter(genre => isWuxia(genre.name)).map(genre => genre.id));
            if (wuxiaIds.size) {
              const action = await actionGenre(tx);
              genreIds = [...new Set(ids.map(genreId => wuxiaIds.has(genreId) ? action.id : genreId))];
            }
          }
          await tx.genreAssignment.deleteMany({ where: { catalog_item_id: id } });
          await tx.genreAssignment.createMany({ data: genreIds.map(genre_id => ({ catalog_item_id: id, genre_id })) });
        } else {
          await tx.categoryAssignment.deleteMany({ where: { catalog_item_id: id } });
          await tx.categoryAssignment.createMany({ data: ids.map(category_id => ({ catalog_item_id: id, category_id })) });
        }
      });
      response.status(204).end();
    }));
  }

  adminCatalogRouter.put('/items/:id/credits', json, endpoint(async (db, request, response) => {
    const id = uuid(request.params.id);
    const credits = creditInput(request.body);
    await catalogWrite(db, response.locals.adminSession, async tx => {
      rejectDeleted(await lockItem(tx, id));
      await tx.credit.deleteMany({ where: { catalog_item_id: id } });
      await tx.credit.createMany({ data: credits.map(row => ({ ...row, catalog_item_id: id })) });
    });
    response.status(204).end();
  }));

  adminCatalogRouter.get('/items/:id/relationships', endpoint(async (db, request, response) => {
    const id = uuid(request.params.id);
    const item = await db.catalogItem.findUnique({ where: { id }, select: {
      genres: { include: { genre: true } }, categories: { include: { category: true } },
      credits: { orderBy: { display_order: 'asc' }, include: { person: true } }, trailer: true,
    } });
    if (!item) missing();
    response.json(item);
  }));

  adminCatalogRouter.put('/items/:id/trailer', json, endpoint(async (db, request, response) => {
    const id = uuid(request.params.id);
    const mediaKey = fields(request.body, ['mediaKey']).mediaKey;
    const media_key = mediaKey === null ? null : opaqueFileKey(mediaKey);
    await catalogWrite(db, response.locals.adminSession, async tx => {
      const item = await lockItem(tx, id);
      rejectDeleted(item);
      if (item.kind === 'episode') invalid();
      if (media_key === null) await tx.trailer.deleteMany({ where: { catalog_item_id: id } });
      else await tx.trailer.upsert({ where: { catalog_item_id: id },
        create: { catalog_item_id: id, owner_kind: item.kind, media_key }, update: { media_key } });
    });
    response.status(204).end();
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
  return adminCatalogRouter;
}
