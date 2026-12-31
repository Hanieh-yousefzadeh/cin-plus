import { collectionItemLimit } from './collections.ts';
import { adminSecurity, errors, jsonBody, jsonResponse, pathId } from './openapi.ts';

const id = { type: 'string', format: 'uuid' };
const slug = { type: 'string', minLength: 1, maxLength: 100 };
const title = { type: 'string', minLength: 1, maxLength: 250 };
const description = { type: 'string', nullable: true, maxLength: 1600 };
const revision = { type: 'integer', minimum: 0, maximum: 2147483647 };
const homepageBannerVisible = { type: 'boolean' };
const itemIds = { type: 'array', uniqueItems: true, maxItems: collectionItemLimit, items: id };
const object = (properties: object) => ({ type: 'object', properties, required: Object.keys(properties) });
const collection = { id, slug, title, description, bannerKey: { type: 'string', nullable: true },
  publishedAt: { type: 'string', format: 'date-time', nullable: true }, homepageBannerVisible };
const adminCollection = { ...collection, revision };
const adminDetail = jsonResponse('مجموعه', object({ ...adminCollection, itemIds }));
const admin = { security: adminSecurity };
const byId = { ...admin, parameters: [pathId()] };
const changed = { ...errors, '200': adminDetail };
const adminPath = '/admin/catalog/collections';

export const collectionPaths = {
  [adminPath]: {
    get: { ...admin, summary: 'فهرست مجموعه‌ها', responses: { ...errors, '200': jsonResponse('مجموعه‌ها',
      object({ collections: { type: 'array', items: object(adminCollection) } })) } },
    post: { ...admin, summary: 'ساخت مجموعه', requestBody: jsonBody({ slug, title, description }, ['slug', 'title']),
      responses: { ...errors, '201': adminDetail } },
  },
  [adminPath + '/{id}']: {
    get: { ...byId, summary: 'مشخصات و ترتیب آثار مجموعه', responses: changed },
    patch: { ...byId, summary: 'ویرایش مجموعه', requestBody: jsonBody({ title, description, revision, homepageBannerVisible }, ['revision']), responses: changed },
  },
  [adminPath + '/{id}/publish']: { post: { ...byId, summary: 'انتشار مجموعه',
    requestBody: jsonBody({ revision }, ['revision']), responses: changed } },
  [adminPath + '/{id}/unpublish']: { post: { ...byId, summary: 'لغو انتشار مجموعه',
    requestBody: jsonBody({ revision }, ['revision']), responses: changed } },
  [adminPath + '/{id}/items']: { put: { ...byId, summary: 'جایگزینی و ترتیب آثار مجموعه',
    description: 'The array defines zero-based positions. An empty array removes every membership. A stale revision returns 409.',
    requestBody: jsonBody({ revision, itemIds }, ['revision', 'itemIds']), responses: changed } },
  '/catalog/collections/{slug}': { get: {
    summary: 'مجموعهٔ منتشرشده',
    parameters: [
      { name: 'slug', in: 'path', required: true, schema: slug },
      { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 18 } },
      { name: 'offset', in: 'query', schema: { type: 'integer', minimum: 0, maximum: 100000, default: 0 } },
    ],
    responses: { ...errors, '200': jsonResponse('مجموعه و آثار منتشرشده', object({
      collection: object(collection),
      items: { type: 'array', items: object({
        id, title, kind: { type: 'string', enum: ['movie', 'series'] },
        country: { type: 'array', items: { type: 'string' } }, language: { type: 'array', items: { type: 'string' } },
        year: { type: 'integer', nullable: true }, ageRating: { type: 'string', nullable: true },
        imageKey: { type: 'string', nullable: true }, position: { type: 'integer', minimum: 0 },
        access: { type: 'string', enum: ['free', 'subscription', null], nullable: true },
        path: { type: 'string' }, genres: { type: 'array', items: object({ id, name: { type: 'string' } }) },
      }) },
      total: { type: 'integer', minimum: 0 },
    })) },
  } },
};
