import express from 'express';
import { requireAdminSession } from '../admin-auth/routes.ts';
import { noStore, rejectBody } from '../interactions/routes.ts';
import { configuredAssetStorage, sendAsset, storeAsset } from '../media/assets.ts';
import { mediaUnavailable } from '../media/delivery-access.ts';
import type { MediaStorage } from '../media/storage.ts';
import type { Database } from '../user-auth/service.ts';
import { featuredUpcoming, publicVisible, rootVisible } from './discovery.ts';
import { fields, invalid, uuid } from './input.ts';
import { endpoint } from './routes.ts';
import { catalogWrite, lockItem, lockSeason, missing, rejectDeleted } from './service.ts';

const assets = [
  { scope: 'items', writePath: '/items/:id/image', readPath: '/items/:id/image' },
  { scope: 'backdrops', writePath: '/items/:id/backdrop', readPath: '/items/:id/backdrop' },
  { scope: 'collections', writePath: '/collections/:id/banner', readPath: '/collections/:id/banner' },
  { scope: 'people', writePath: '/people/:id/image', readPath: '/people/:id/image' },
  { scope: 'seasons', writePath: '/seasons/:id/image', readPath: '/seasons/:id/image' },
  { scope: 'trailers', writePath: '/items/:id/trailer-file', readPath: '/items/:id/trailer' },
] as const;
type Scope = (typeof assets)[number]['scope'];

async function publicKey(db: Database, scope: Scope, id: string) {
  if (scope === 'collections') return (await db.collection.findFirst({
    where: { id, published_at: { not: null }, deleted_at: null }, select: { banner_key: true },
  }))?.banner_key;
  if (scope === 'people') return (await db.person.findUnique({ where: { id }, select: { image_key: true } }))?.image_key;
  if (scope === 'seasons') return (await db.season.findFirst({
    where: { id, ...rootVisible, series: { item: { ...rootVisible, kind: 'series' } } },
    select: { image_key: true },
  }))?.image_key;
  const item = await db.catalogItem.findFirst({
    where: scope === 'items'
      ? { id, OR: [publicVisible, featuredUpcoming] }
      : { AND: [publicVisible, { id, kind: { in: ['movie', 'series'] } }] },
    select: { image_key: true, backdrop_key: true, trailer: { select: { media_key: true } } },
  });
  if (scope === 'backdrops') return item?.backdrop_key;
  return scope === 'trailers' ? item?.trailer?.media_key : item?.image_key;
}

export function createCatalogAssetRouters(storage?: MediaStorage) {
  const admin = express.Router();
  const publicAssets = express.Router();

  admin.get('/items/:id/image', noStore, requireAdminSession, endpoint(async (db, request, response) => {
    fields(request.query, []);
    rejectBody(request);
    const id = uuid(request.params.id);
    const findPoster = () => db.catalogItem.findFirst({
      where: { id, deleted_at: null, kind: { in: ['movie', 'series'] } },
      select: { image_key: true },
    });
    const key = (await findPoster())?.image_key;
    if (!key) mediaUnavailable();
    await sendAsset(configuredAssetStorage(storage), response, 'items', id, key, async () => {
      if ((await findPoster())?.image_key !== key) mediaUnavailable();
      return { nowUs: 0n, untilUs: null };
    });
  }));

  for (const { scope, writePath, readPath } of assets) {
    admin.put(writePath, noStore, requireAdminSession, endpoint(async (db, request, response) => {
      fields(request.query, []);
      const id = uuid(request.params.id);
      await storeAsset(configuredAssetStorage(storage), request, response, scope, id, (key, markWritten) =>
        catalogWrite(db, response.locals.adminSession, async tx => {
          if (scope === 'collections') {
            const updated = await tx.collection.updateMany({
              where: { id, deleted_at: null },
              data: { banner_key: key, revision: { increment: 1 } },
            });
            if (!updated.count) missing();
          } else if (scope === 'people') {
            const updated = await tx.person.updateMany({ where: { id }, data: { image_key: key } });
            if (!updated.count) missing();
          } else if (scope === 'seasons') {
            const { season, series } = await lockSeason(tx, id);
            rejectDeleted(series);
            rejectDeleted(season);
            await tx.season.update({ where: { id }, data: { image_key: key } });
          } else {
            const item = await lockItem(tx, id);
            rejectDeleted(item);
            if (scope === 'items') await tx.catalogItem.update({ where: { id }, data: { image_key: key } });
            else {
              if (item.kind !== 'movie' && item.kind !== 'series') invalid();
              if (scope === 'backdrops') await tx.catalogItem.update({ where: { id }, data: { backdrop_key: key } });
              else await tx.trailer.upsert({ where: { catalog_item_id: id },
                create: { catalog_item_id: id, owner_kind: item.kind, media_key: key }, update: { media_key: key } });
            }
          }
          markWritten();
        }),
      );
    }));

    publicAssets.get(readPath, noStore, endpoint(async (db, request, response) => {
      fields(request.query, []);
      rejectBody(request);
      const id = uuid(request.params.id);
      const key = await publicKey(db, scope, id);
      if (!key) mediaUnavailable();
      await sendAsset(configuredAssetStorage(storage), response, scope, id, key, async () => {
        if (await publicKey(db, scope, id) !== key) mediaUnavailable();
        return { nowUs: 0n, untilUs: null };
      });
    }));
  }
  return { admin, publicAssets };
}
