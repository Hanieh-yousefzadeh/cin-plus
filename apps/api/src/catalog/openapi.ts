const error = { $ref: '#/components/responses/AuthError' };
export const adminSecurity = [{ adminBearer: [] }];
export const pathId = (name = 'id') => ({ name, in: 'path', required: true, schema: { type: 'string', format: 'uuid' } });
export const errors = { '400': error, '401': error, '404': error, '409': error, '413': error, '415': error, '500': error, '503': error };
const jsonContent = (schema: object) => ({ 'application/json': { schema } });
const date = { type: 'string', format: 'date-time', nullable: true };
const id = { type: 'string', format: 'uuid' };
const access = { type: 'string', enum: ['free', 'subscription'] };
export const metadata = {
  title: { type: 'string', maxLength: 250 },
  country: { type: 'array', maxItems: 32, items: { type: 'string' } },
  language: { type: 'array', maxItems: 32, items: { type: 'string' } },
  year: { type: 'integer', minimum: 1, maximum: 9999, nullable: true },
  ageRating: { type: 'string', nullable: true },
  imageKey: { type: 'string', nullable: true },
};
export const itemSchema = { type: 'object', required: ['id', 'kind', 'title'], properties: {
  id, kind: { type: 'string', enum: ['movie', 'series', 'episode'] }, title: metadata.title,
  countries: metadata.country, languages: metadata.language, release_year: metadata.year, age_rating: metadata.ageRating,
  image_key: metadata.imageKey, published_at: date, deleted_at: date,
  playable: { type: 'object', nullable: true, properties: { access_level: access, season_id: { ...id, nullable: true },
    episode_number: { type: 'integer', nullable: true } } },
  urls: { type: 'array', items: { type: 'object', properties: { slug_key: { type: 'string' } } } },
} };
export const jsonBody = (properties: object, required: string[] = []) => ({
  required: true, content: jsonContent({ type: 'object', properties, required, additionalProperties: false }),
});
export const jsonResponse = (description: string, schema: object) => ({ description, content: jsonContent(schema) });
function drafts(kind: 'movie' | 'series') {
  const movie = kind === 'movie';
  return {
    get: { summary: movie ? 'فهرست مدیریتی فیلم‌ها' : 'فهرست مدیریتی سریال‌ها', security: adminSecurity,
      responses: { ...errors, '200': jsonResponse('فهرست آثار', { type: 'array', items: itemSchema }) } },
    post: { summary: movie ? 'ساخت پیش‌نویس فیلم' : 'ساخت پیش‌نویس سریال', security: adminSecurity,
      requestBody: jsonBody({ ...metadata, slug: { type: 'string' }, ...(movie ? { access } : {}) },
        movie ? ['title', 'slug', 'access'] : ['title', 'slug']),
      responses: { ...errors, '201': jsonResponse('پیش‌نویس ایجاد شد.', itemSchema) } },
  };
}
export const catalogPaths = {
  '/admin/catalog/movies': drafts('movie'),
  '/admin/catalog/series': drafts('series'),
  '/admin/catalog/items/{id}': {
    get: { summary: 'خواندن رکورد کاتالوگ در پنل', security: adminSecurity, parameters: [pathId()],
      responses: { ...errors, '200': jsonResponse('رکورد کاتالوگ', itemSchema) } },
    patch: { summary: 'ویرایش اطلاعات رکورد کاتالوگ', security: adminSecurity, parameters: [pathId()],
      requestBody: jsonBody({ ...metadata, access }),
      responses: { ...errors, '200': jsonResponse('رکورد به‌روز شد.', itemSchema) } },
  },
};
