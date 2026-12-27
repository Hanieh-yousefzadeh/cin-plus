import { adminSecurity, errors, jsonBody, jsonResponse, pathId } from '../catalog/openapi.ts';
import { comingSoonLimit, homepageLimit } from './service.ts';

const id = { type: 'string', format: 'uuid' };
const list = (items: object) => ({ type: 'array', maxItems: homepageLimit, items });
const object = (properties: object) => ({
  type: 'object', additionalProperties: false, properties, required: Object.keys(properties),
});
const ids = { ...list(id), uniqueItems: true };
const upcomingIds = { ...ids, maxItems: comingSoonLimit };
const title = { type: 'string', minLength: 1, maxLength: 120 };
const section = object({ id, title, itemIds: ids });
const card = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'kind', 'title', 'country', 'language', 'year', 'ageRating', 'imageKey', 'imdbScore', 'path'],
  properties: {
    id, kind: { type: 'string', enum: ['movie', 'series', 'episode'] }, title: { type: 'string' },
    path: { type: 'string' }, country: { type: 'array', items: { type: 'string' } },
    language: { type: 'array', items: { type: 'string' } }, year: { type: 'integer', nullable: true },
    ageRating: { type: 'string', nullable: true }, imageKey: { type: 'string', nullable: true },
    imdbScore: { type: 'number', minimum: 1, maximum: 10, nullable: true },
    access: { type: 'string', enum: ['free', 'subscription'] }, hasTrailer: { type: 'boolean' },
  },
};
const recommendationCard = {
  ...card,
  required: [...card.required, 'genres'],
  properties: {
    ...card.properties,
    kind: { type: 'string', enum: ['movie', 'series'] },
    genres: { type: 'array', items: { type: 'string' } },
  },
};
const upcomingCard = object({
  id, kind: { type: 'string', enum: ['movie', 'series'] }, title: card.properties.title,
  year: card.properties.year, imageKey: card.properties.imageKey,
  originalReleaseDate: { type: 'string', format: 'date' },
  synopsis: { type: 'string', nullable: true },
  genres: recommendationCard.properties.genres,
});
const person = object({
  id, firstName: { type: 'string' }, lastName: { type: 'string' }, imageKey: { type: 'string', nullable: true }, path: { type: 'string' },
  homepageDisplayName: { ...title, nullable: true },
});

function replace(summary: string, parameters: object[] = [], items = ids) {
  return { put: {
    summary, security: adminSecurity, parameters,
    requestBody: jsonBody({ ids: items }, ['ids']),
    responses: { ...errors, '204': { description: 'انتخاب یا ترتیب جدید به‌صورت کامل ثبت شد.' } },
  } };
}

function recentShelf(summary: string, description: string) {
  return { get: {
    summary,
    security: [],
    responses: { ...errors, '200': jsonResponse(description, list(object({
      id, title, path: { type: 'string' }, shelfTitle: { type: 'string' }, originalReleaseDate: { type: 'string', format: 'date' }, imageKey: card.properties.imageKey,
      imdbScore: card.properties.imdbScore, genres: { type: 'array', items: { type: 'string' } },
    }))) },
  } };
}

export const homepagePaths = {
  '/admin/homepage/coming-soon': replace('انتخاب و ترتیب حداکثر سه عنوان بزودی', [], upcomingIds),
  '/homepage/recent-movies': recentShelf(
    'فیلم‌های منتشرشدهٔ بخش recent-movies به ترتیب تاریخ انتشار اصلی، از جدید به قدیم', 'فیلم‌های دارای تاریخ انتشار اصلی'),
  '/homepage/recent-series': recentShelf(
    'سریال‌های منتشرشدهٔ بخش recent-series به ترتیب تاریخ انتشار اصلی، از جدید به قدیم', 'سریال‌های دارای تاریخ انتشار اصلی'),
  '/homepage': { get: {
    summary: 'صفحهٔ اصلی عمومی و آثار منتشرشده', security: [],
    responses: { ...errors, '200': jsonResponse('انتخاب‌های مجاز صفحهٔ اصلی', object({
      slider: list(card), sections: list(object({ id, title, items: list(card) })),
      stars: list(person), recommendations: list(recommendationCard),
      comingSoon: { ...list(upcomingCard), maxItems: comingSoonLimit },
    })) },
  } },
  '/admin/homepage': { get: {
    summary: 'خواندن تنظیمات صفحهٔ اصلی', security: adminSecurity,
    responses: { ...errors, '200': jsonResponse('ترتیب و شناسهٔ انتخاب‌های ذخیره‌شده', object({
      slider: ids, sections: list(section), stars: ids, recommendations: ids, comingSoon: upcomingIds,
    })) },
  } },
  '/admin/homepage/sections': { post: {
    summary: 'افزودن بخش به انتهای صفحهٔ اصلی', security: adminSecurity,
    requestBody: jsonBody({ title }, ['title']),
    responses: { ...errors, '201': jsonResponse('بخش ایجاد شد', section) },
  } },
  '/admin/homepage/slider': replace('جایگزینی فهرست مرتب فیلم‌ها و سریال‌های اسلایدر'),
  '/admin/homepage/stars': replace('جایگزینی فهرست مرتب اشخاص منتخب'),
  '/admin/homepage/recommendations': replace('جایگزینی فهرست مرتب فیلم‌ها و سریال‌های پیشنهادی'),
  '/admin/homepage/section-order': replace('ثبت ترتیب همهٔ بخش‌های موجود با ارسال هر شناسه دقیقاً یک بار'),
  '/admin/homepage/sections/{id}/items': replace('جایگزینی اعضای مرتب بخش؛ حذف شناسه فقط عضویت را برمی‌دارد', [pathId()]),
};
