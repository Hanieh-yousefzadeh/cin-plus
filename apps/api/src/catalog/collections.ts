import { randomUUID } from 'node:crypto';
import express from 'express';
import { requireAdminSession } from '../admin-auth/routes.ts';
import { handleBodyError, noStore, rejectBody } from '../interactions/routes.ts';
import type { Transaction } from '../user-auth/service.ts';
import { currentUrl, publicItem, publicVisible, urlSegment } from './discovery.ts';
import { CatalogError, fields, invalid, number, slug, text, uuid } from './input.ts';
import { endpoint } from './routes.ts';
import { catalogWrite, missing } from './service.ts';

export const collectionItemLimit = 500;
const active = { deleted_at: null } as const;
const visibleItem = { AND: [publicVisible, { kind: { in: ['movie', 'series'] } }] };
const orderedItems = { orderBy: { position: 'asc' as const } };
const json = express.json({ limit: '32kb', inflate: false });

export function collectionPage(input: unknown) {
  const query = fields(input, ['limit', 'offset']);
  const integer = (value: unknown, fallback: number, min: number, max: number) => {
    if (value === undefined) return fallback;
    if (typeof value !== 'string' || !/^\d+$/.test(value)) invalid();
    return number(Number(value), min, max);
  };
  return { limit: integer(query.limit, 18, 1, 100), offset: integer(query.offset, 0, 0, 100_000) };
}

export function collectionOrder(input: unknown) {
  const { revision, itemIds } = fields(input, ['revision', 'itemIds']);
  if (!Array.isArray(itemIds) || itemIds.length > collectionItemLimit) invalid();
  const ids = itemIds.map(uuid);
  if (new Set(ids).size !== ids.length) invalid();
  return { revision: number(revision), ids };
}

function metadata(input: Record<string, unknown>) {
  return {
    title: input.title === undefined ? undefined : text(input.title, 250),
    description: input.description == null ? input.description : text(input.description, 1600),
  };
}

export function collectionUpdate(input: unknown) {
  const update = fields(input, ['title', 'description', 'revision', 'homepageBannerVisible']);
  const { homepageBannerVisible } = update;
  if (!('title' in update) && !('description' in update) && !('homepageBannerVisible' in update)) invalid();
  if (homepageBannerVisible !== undefined && typeof homepageBannerVisible !== 'boolean') invalid();
  return { revision: number(update.revision), data: { ...metadata(update), homepage_banner_visible: homepageBannerVisible } };
}

function summary(row: { id: string; slug: string; title: string; description: string | null; banner_key: string | null;
  published_at: Date | null; revision: number; homepage_banner_visible: boolean }) {
  return { id: row.id, slug: row.slug, title: row.title, description: row.description, bannerKey: row.banner_key,
    publishedAt: row.published_at, revision: row.revision, homepageBannerVisible: row.homepage_banner_visible };
}

async function detail(tx: Transaction, id: string) {
  const row = await tx.collection.findFirst({ where: { id, ...active }, include: { items: orderedItems } });
  if (!row) missing();
  return { ...summary(row), itemIds: row.items.map(item => item.catalog_item_id) };
}

async function claimRevision(tx: Transaction, id: string, revision: number) {
  const update = await tx.collection.updateMany({ where: { id, ...active, revision }, data: { revision: { increment: 1 } } });
  if (update.count) return;
  if (!(await tx.collection.findFirst({ where: { id, ...active }, select: { id: true } }))) missing();
  throw new CatalogError(409, 'Collection revision conflict.');
}

export async function saveCollectionOrder(tx: Transaction, id: string, input: ReturnType<typeof collectionOrder>) {
  await claimRevision(tx, id, input.revision);
  const items = await tx.catalogItem.findMany({ where: { id: { in: input.ids }, ...visibleItem }, select: { id: true, kind: true } });
  if (items.length !== input.ids.length) invalid();
  const kinds = new Map(items.map(item => [item.id, item.kind]));
  await tx.collectionItem.deleteMany({ where: { collection_id: id } });
  if (input.ids.length) await tx.collectionItem.createMany({
    data: input.ids.map((itemId, position) => {
      const kind = kinds.get(itemId);
      if (!kind) invalid();
      return { collection_id: id, catalog_item_id: itemId, catalog_kind: kind, position };
    }),
  });
  return detail(tx, id);
}

export const adminCollectionsRouter = express.Router();
adminCollectionsRouter.use(noStore, requireAdminSession);

adminCollectionsRouter.get('/', endpoint(async (db, request, response) => {
  fields(request.query, []);
  rejectBody(request);
  const rows = await db.collection.findMany({ where: active, orderBy: [{ title: 'asc' }, { id: 'asc' }] });
  response.json({ collections: rows.map(summary) });
}));

adminCollectionsRouter.post('/', json, endpoint(async (db, request, response) => {
  fields(request.query, []);
  const input = fields(request.body, ['slug', 'title', 'description']);
  const data = { ...metadata(input), title: text(input.title, 250), slug: slug(input.slug), id: randomUUID() };
  const row = await catalogWrite(db, response.locals.adminSession, tx => tx.collection.create({ data }));
  response.status(201).json({ ...summary(row), itemIds: [] });
}));

adminCollectionsRouter.get('/:id', endpoint(async (db, request, response) => {
  fields(request.query, []);
  rejectBody(request);
  const id = uuid(request.params.id);
  response.json(await db.$transaction(tx => detail(tx, id), { isolationLevel: 'RepeatableRead' }));
}));

adminCollectionsRouter.patch('/:id', json, endpoint(async (db, request, response) => {
  fields(request.query, []);
  const id = uuid(request.params.id);
  const { revision, data } = collectionUpdate(request.body);
  response.json(await catalogWrite(db, response.locals.adminSession, async tx => {
    await claimRevision(tx, id, revision);
    await tx.collection.update({ where: { id }, data });
    return detail(tx, id);
  }));
}));

for (const action of ['publish', 'unpublish'] as const) {
  adminCollectionsRouter.post('/:id/' + action, json, endpoint(async (db, request, response) => {
    fields(request.query, []);
    const id = uuid(request.params.id);
    const revision = number(fields(request.body, ['revision']).revision);
    response.json(await catalogWrite(db, response.locals.adminSession, async tx => {
      await claimRevision(tx, id, revision);
      const current = await detail(tx, id);
      const [{ now }] = await tx.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS now`;
      await tx.collection.update({ where: { id }, data: { published_at: action === 'publish' ? current.publishedAt ?? now : null } });
      return detail(tx, id);
    }));
  }));
}

adminCollectionsRouter.put('/:id/items', json, endpoint(async (db, request, response) => {
  fields(request.query, []);
  const id = uuid(request.params.id);
  const input = collectionOrder(request.body);
  response.json(await catalogWrite(db, response.locals.adminSession, tx => saveCollectionOrder(tx, id, input)));
}));
adminCollectionsRouter.use(handleBodyError);

export const publicCollectionsRouter = express.Router();
publicCollectionsRouter.get('/:slug', noStore, endpoint(async (db, request, response) => {
  rejectBody(request);
  const key = slug(request.params.slug);
  const { limit, offset } = collectionPage(request.query);
  response.json(await db.$transaction(async tx => {
    const row = await tx.collection.findFirst({ where: { slug: key, ...active, published_at: { not: null } } });
    if (!row) missing();
    const where = { collection_id: row.id, item: visibleItem };
    const total = await tx.collectionItem.count({ where });
    const rows = await tx.collectionItem.findMany({ where, ...orderedItems, skip: offset, take: limit, include: {
      item: { include: { urls: currentUrl, playable: true,
        genres: { orderBy: [{ genre: { name: 'asc' } }, { genre_id: 'asc' }], select: { genre: true } } } },
    } });
    const items = rows.map(({ position, item }) => ({
      ...publicItem(item), position, access: item.playable?.access_level ?? null,
      path: '/catalog/' + (item.kind === 'movie' ? 'movies' : 'series') + '/' + urlSegment(item.urls[0].slug_key),
      genres: item.genres.map(({ genre }) => ({ id: genre.id, name: genre.name })),
    }));
    const { id, slug: collectionSlug, title, description, bannerKey, publishedAt, homepageBannerVisible } = summary(row);
    return { collection: { id, slug: collectionSlug, title, description, bannerKey, publishedAt, homepageBannerVisible }, items, total };
  }, { isolationLevel: 'RepeatableRead' }));
}));
