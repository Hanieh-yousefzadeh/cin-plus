const error = { $ref: '#/components/responses/AuthError' };
export const adminSecurity = [{ adminBearer: [] }];
export const pathId = (name = 'id') => ({ name, in: 'path', required: true, schema: { type: 'string', format: 'uuid' } });
export const errors = { '400': error, '401': error, '404': error, '409': error, '413': error, '415': error, '500': error, '503': error };
const jsonContent = (schema: object) => ({ 'application/json': { schema } });
const date = { type: 'string', format: 'date-time', nullable: true };
const id = { type: 'string', format: 'uuid' };
const episodeIds = { type: 'array', maxItems: 100, uniqueItems: true, items: id };
const sequence = { type: 'integer', minimum: 0, maximum: 2147483647 };
const slugInput = { type: 'string', maxLength: 100 };
const access = { type: 'string', enum: ['free', 'subscription'] };
export const metadata = {
  title: { type: 'string', maxLength: 250 },
  country: { type: 'array', maxItems: 32, items: { type: 'string' } },
  language: { type: 'array', maxItems: 32, items: { type: 'string' } },
  year: { type: 'integer', minimum: 1, maximum: 9999, nullable: true },
  originalReleaseDate: { type: 'string', format: 'date', nullable: true },
  imdbScore: { type: 'number', minimum: 1, maximum: 10, nullable: true },
  runtimeMinutes: { type: 'integer', minimum: 1, maximum: 2147483647, nullable: true },
  ageRating: { type: 'string', nullable: true },
  imageKey: { type: 'string', nullable: true },
};
const upcomingMetadata = {
  status: {
    type: 'string', enum: ['draft', 'published', 'coming_soon'],
    description: 'Coming Soon is a homepage preview only and requires originalReleaseDate.',
  },
  synopsis: { type: 'string', maxLength: 1600, nullable: true },
};
export const itemSchema = { type: 'object', required: ['id', 'kind', 'title'], properties: {
  id, kind: { type: 'string', enum: ['movie', 'series', 'episode'] }, title: metadata.title,
  countries: metadata.country, languages: metadata.language, release_year: metadata.year, age_rating: metadata.ageRating,
  image_key: metadata.imageKey, backdrop_key: metadata.imageKey, imdb_score: metadata.imdbScore,
  runtime_minutes: metadata.runtimeMinutes, published_at: date, deleted_at: date,
  original_release_date: date, is_coming_soon: { type: 'boolean' }, synopsis: upcomingMetadata.synopsis,
  playable: { type: 'object', nullable: true, properties: { access_level: access, season_id: { ...id, nullable: true },
    episode_number: { type: 'integer', nullable: true } } },
  urls: { type: 'array', items: { type: 'object', properties: { slug_key: { type: 'string' } } } },
} };
export const jsonBody = (properties: object, required: string[] = []) => ({
  required: true, content: jsonContent({
    type: 'object', properties, additionalProperties: false, ...(required.length ? { required } : { minProperties: 1 }),
  }),
});
export const jsonResponse = (description: string, schema: object) => ({ description, content: jsonContent(schema) });
function drafts(kind: 'movie' | 'series') {
  const movie = kind === 'movie';
  return {
    get: { summary: movie ? 'فهرست مدیریتی فیلم‌ها' : 'فهرست مدیریتی سریال‌ها', security: adminSecurity,
      responses: { ...errors, '200': jsonResponse('فهرست آثار', { type: 'array', items: itemSchema }) } },
    post: { summary: movie ? 'ساخت پیش‌نویس فیلم' : 'ساخت پیش‌نویس سریال', security: adminSecurity,
      requestBody: jsonBody({ ...metadata, ...upcomingMetadata, slug: { type: 'string' }, ...(movie ? { access } : {}) },
        movie ? ['title', 'slug', 'access'] : ['title', 'slug']),
      responses: { ...errors, '201': jsonResponse('پیش‌نویس ایجاد شد.', itemSchema) } },
  };
}
export const seasonSchema = { type: 'object', required: ['id', 'series_id', 'season_number'], properties: {
  id, series_id: id, season_number: sequence, image_key: metadata.imageKey,
  published_at: date, deleted_at: date, urls: itemSchema.properties.urls,
} };
export const catalogPaths = {
  '/admin/catalog/listing': {
    get: { summary: 'فهرست صفحه‌بندی‌شدهٔ فیلم و سریال در پنل', security: adminSecurity, parameters: [
      { name: 'kind', in: 'query', required: true, description: 'The all value is available only for drafts.',
        schema: { type: 'string', enum: ['movie', 'series', 'all'] } },
      { name: 'status', in: 'query', schema: { type: 'string', enum: ['published', 'draft'], default: 'published' } },
      { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 999999999, default: 1 } },
      { name: 'q', in: 'query', description: 'Partial title search, including normalized Persian title and alias matches.',
        schema: { type: 'string', minLength: 1, maxLength: 250 } },
      { name: 'genre', in: 'query', schema: id },
    ], responses: { ...errors, '200': jsonResponse('نتایج و ژانرهای قابل فیلتر', {
      type: 'object', required: ['admin', 'page', 'pageCount', 'pageSize', 'total', 'genres', 'items'], properties: {
        admin: { type: 'object', required: ['username'], properties: { username: { type: 'string' } } },
        page: { ...sequence, minimum: 1 }, pageCount: { ...sequence, minimum: 1 },
        pageSize: { type: 'integer', enum: [5] }, total: sequence,
        genres: { type: 'array', items: { type: 'object', required: ['id', 'name'], properties: { id, name: { type: 'string' } } } },
        items: { type: 'array', items: {
          type: 'object', required: ['id', 'kind', 'title', 'year', 'genres', 'qualities', 'hasPoster'], properties: {
            id, kind: { type: 'string', enum: ['movie', 'series'] }, title: metadata.title,
            year: metadata.year, hasPoster: { type: 'boolean' },
            genres: { type: 'array', items: { type: 'object', required: ['id', 'name'], properties: { id, name: { type: 'string' } } } },
            qualities: { type: 'array', items: { type: 'integer', minimum: 1 } },
            seriesCounts: { type: 'object', description: 'Non-deleted season and episode counts for series listings.',
              required: ['seasons', 'episodes'], properties: { seasons: sequence, episodes: sequence } },
          },
        } },
      },
    }) } },
  },
  '/admin/catalog/movies': drafts('movie'),
  '/admin/catalog/series': drafts('series'),
  '/admin/catalog/items/bulk-delete': {
    post: { summary: 'حذف نرم فیلم‌ها یا سریال‌های انتخاب‌شده در یک تراکنش', security: adminSecurity,
      requestBody: jsonBody({ ids: { type: 'array', minItems: 1, maxItems: 5, uniqueItems: true, items: id } }, ['ids']),
      responses: { ...errors, '204': { description: 'همهٔ موارد انتخاب‌شده حذف نرم شدند.' } } },
  },
  '/admin/catalog/items/{id}/publication': {
    post: { summary: 'ثبت وضعیت انتشار و جایگاه فیلم یا سریال', security: adminSecurity, parameters: [pathId()],
      requestBody: { required: true, content: jsonContent({ oneOf: [
        { type: 'object', additionalProperties: false, required: ['mode'],
          properties: { mode: { type: 'string', enum: ['publish', 'coming-soon'] }, episodeIds } },
        { type: 'object', additionalProperties: false, required: ['mode', 'collectionId'],
          properties: { mode: { type: 'string', enum: ['collection'] }, collectionId: id, episodeIds } },
      ] }) },
      responses: { ...errors, '204': { description: 'وضعیت و جایگاه محتوا با هم ذخیره شدند.' } } },
  },
  '/admin/catalog/items/{id}': {
    get: { summary: 'خواندن رکورد کاتالوگ در پنل', security: adminSecurity, parameters: [pathId()],
      responses: { ...errors, '200': jsonResponse('رکورد کاتالوگ', itemSchema) } },
    patch: { summary: 'ویرایش اطلاعات رکورد کاتالوگ', security: adminSecurity, parameters: [pathId()],
      requestBody: jsonBody({ ...metadata, ...upcomingMetadata, access, episodeNumber: sequence }),
      responses: { ...errors, '200': jsonResponse('رکورد به‌روز شد.', itemSchema) } },
  },
  '/admin/catalog/series/{seriesId}/details': {
    put: { summary: 'ذخیره جزئیات پیش‌نویس سریال', security: adminSecurity, parameters: [pathId('seriesId')],
      requestBody: jsonBody({
        titleFa: { ...metadata.title, nullable: true },
        shortSynopsis: { type: 'string', maxLength: 600, nullable: true },
        airingStatus: { type: 'string', enum: ['airing', 'ended', null], nullable: true },
      }, ['titleFa', 'shortSynopsis', 'airingStatus']),
      responses: { ...errors, '204': { description: 'جزئیات سریال ذخیره شد.' } } },
  },
  '/admin/catalog/series/{seriesId}/seasons': {
    get: { summary: 'فهرست فصل‌های سریال', security: adminSecurity, parameters: [pathId('seriesId')],
      responses: { ...errors, '200': jsonResponse('فصل‌ها', { type: 'array', items: seasonSchema }) } },
    post: { summary: 'افزودن فصل به سریال', security: adminSecurity, parameters: [pathId('seriesId')],
      requestBody: jsonBody({ seasonNumber: sequence, slug: slugInput }, ['seasonNumber', 'slug']),
      responses: { ...errors, '201': jsonResponse('فصل ایجاد شد.', seasonSchema) } },
  },
  '/admin/catalog/seasons/{id}': {
    patch: { summary: 'ویرایش شمارهٔ فصل', security: adminSecurity, parameters: [pathId()],
      requestBody: jsonBody({ seasonNumber: sequence }, ['seasonNumber']),
      responses: { ...errors, '200': jsonResponse('فصل به‌روز شد.', seasonSchema) } },
  },
  '/admin/catalog/seasons/{id}/episodes': {
    get: { summary: 'فهرست قسمت‌های فصل', security: adminSecurity, parameters: [pathId()],
      responses: { ...errors, '200': jsonResponse('قسمت‌ها', { type: 'array', items: itemSchema }) } },
    post: { summary: 'افزودن قسمت با سطح دسترسی مستقل', security: adminSecurity, parameters: [pathId()],
      requestBody: jsonBody({ ...metadata, slug: slugInput, access, episodeNumber: sequence },
        ['title', 'slug', 'access', 'episodeNumber']),
      responses: { ...errors, '201': jsonResponse('قسمت ایجاد شد.', itemSchema) } },
  },
};

const transition = (summary: string, requestBody?: ReturnType<typeof jsonBody>) => ({
  summary, parameters: [pathId()], security: adminSecurity, ...(requestBody && { requestBody }),
  responses: { ...errors, '204': { description: 'عملیات ثبت شد.' } },
});
const lifecycleActions = {
  publish: 'انتشار دستی اطلاعات کاتالوگ، مستقل از وضعیت رسانه.',
  unpublish: 'خارج کردن از انتشار',
  delete: 'حذف نرم',
  restore: 'بازیابی از حذف نرم',
};
export const lifecyclePaths = Object.fromEntries(['items', 'seasons'].flatMap(resource => [
  ...Object.entries(lifecycleActions).map(([action, summary]) =>
    [`/admin/catalog/${resource}/{id}/${action}`, { post: transition(summary) }]),
  [`/admin/catalog/${resource}/{id}/slug`, { patch: transition('تغییر مسیر جاری', jsonBody({ slug: slugInput }, ['slug'])) }],
]));

export const publicPath = { type: 'string' };
export const publicItemSchema = { type: 'object', properties: {
  id, kind: itemSchema.properties.kind, title: metadata.title, country: metadata.country, language: metadata.language,
  year: metadata.year, ageRating: metadata.ageRating, imageKey: metadata.imageKey, access, path: publicPath,
  hasTrailer: { type: 'boolean' },
} };
const personSummary = { type: 'object', properties: {
  id, firstName: { type: 'string' }, lastName: { type: 'string' }, imageKey: { type: 'string', nullable: true }, path: publicPath,
} };
const publicCredit = { type: 'object', properties: { ...personSummary.properties,
  role: { type: 'string', enum: ['actor', 'director'] },
} };
const publicClassification = { type: 'array', items: { type: 'object', properties: { id, name: { type: 'string' } } } };
const seasonSummary = { type: 'object', properties: { id, seasonNumber: sequence, imageKey: metadata.imageKey, path: publicPath } };
const publicWorkDetail = { type: 'object', properties: {
  ...publicItemSchema.properties, genres: publicClassification, categories: publicClassification,
  credits: { type: 'array', items: publicCredit }, guestCredits: { type: 'array', items: publicCredit },
  seasons: { type: 'array', items: seasonSummary },
} };
const publicRootDetail = { type: 'object', properties: {
  ...publicWorkDetail.properties,
  synopsis: upcomingMetadata.synopsis,
  originalReleaseDate: metadata.originalReleaseDate,
  imdbScore: metadata.imdbScore,
  runtimeMinutes: metadata.runtimeMinutes,
  backdropKey: metadata.imageKey,
  related: { type: 'array', items: { type: 'object', properties: {
    ...publicItemSchema.properties, genres: publicClassification, imdbScore: metadata.imdbScore,
  } } },
  collections: { type: 'array', items: { type: 'object', required: ['slug', 'title'], properties: {
    slug: slugInput, title: metadata.title,
  } } },
} };
export const publicDetailPaths = Object.fromEntries([
  ['/catalog/movies/{item}', ['item']],
  ['/catalog/series/{item}', ['item']],
  ['/catalog/series/{item}/seasons/{season}', ['item', 'season']],
  ['/catalog/series/{item}/seasons/{season}/episodes/{episode}', ['item', 'season', 'episode']],
].map(([path, parameters]) => [String(path), { get: {
  summary: 'خواندن کاتالوگ منتشرشده از مسیر جاری یا تاریخی',
  parameters: (parameters as string[]).map(name => ({ name, in: 'path', required: true, schema: slugInput })),
  responses: { ...errors, '200': jsonResponse('جزئیات کاتالوگ', (parameters as string[]).length === 2
    ? { type: 'object', properties: { ...seasonSummary.properties, episodes: { type: 'array', items: {
      ...publicItemSchema, properties: { ...publicItemSchema.properties,
        episodeNumber: { ...sequence, nullable: true }, runtimeMinutes: metadata.runtimeMinutes },
    } } } }
    : (parameters as string[]).length === 1 ? publicRootDetail : publicWorkDetail),
  '301': { description: 'هدایت به مسیر جاری', headers: {
    Location: { schema: { type: 'string' } }, 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } },
  } } },
} }]));

const nameInput = { type: 'string', maxLength: 120 };
const storageKey = { type: 'string', maxLength: 512 };
const relationList = { type: 'array', maxItems: 100, items: id };
const fullPersonName = { ...nameInput, maxLength: 240, nullable: true };
const homepagePersonName = { ...nameInput, nullable: true };
const personFields = {
  firstName: nameInput,
  lastName: { ...nameInput, description: 'For a verified mononym only, pass an empty string and set firstName and fullName to the same single name.' },
  imageKey: { ...storageKey, nullable: true },
  fullName: fullPersonName, homepageDisplayName: homepagePersonName,
};
const person = { type: 'object', properties: {
  id, first_name: nameInput, last_name: nameInput, image_key: { ...storageKey, nullable: true },
  full_name: fullPersonName, homepage_display_name: homepagePersonName,
} };
const classification = { type: 'object', properties: { id, name: nameInput } };
const credit = { type: 'object', required: ['personId', 'role'], additionalProperties: false,
  properties: { personId: id, role: { type: 'string', enum: ['actor', 'director'] } } };
const put = (summary: string, properties: object, required: string[]) => ({
  put: transition(summary, jsonBody(properties, required)),
});
const taxonomyPaths = Object.fromEntries(['genres', 'categories', 'people'].flatMap(resource => {
  const people = resource === 'people';
  const body = jsonBody(people ? personFields : { name: nameInput }, people ? ['firstName', 'lastName', 'imageKey'] : ['name']);
  const model = people ? person : classification;
  return [[`/admin/catalog/${resource}`, {
    get: { summary: 'فهرست مدیریتی', security: adminSecurity, responses: {
      ...errors, '200': jsonResponse('فهرست', { type: 'array', items: model }),
    } },
    post: { summary: 'ایجاد رکورد', security: adminSecurity, requestBody: body,
      ...(resource === 'genres' ? { description: 'ووشیا به اکشن نگاشت می‌شود. جنگ و کمدی سیاه مجاز نیستند.' } : {}),
      responses: {
        ...errors, '201': jsonResponse('رکورد ایجاد شد.', model),
        ...(resource === 'genres' ? {
          '200': jsonResponse('نام‌های Wuxia و ووشیا به رکورد موجود اکشن نگاشت می‌شوند.', model),
        } : {}),
      },
    },
  }], [`/admin/catalog/${resource}/{id}`, {
    put: {
      ...transition('ویرایش رکورد', body),
      ...(resource === 'genres' ? {
        description: 'نام‌های جنگ و کمدی سیاه مجاز نیستند. نام ووشیا فقط به رکورد موجود اکشن اشاره می‌کند.',
      } : {}),
    },
    delete: { ...transition('حذف تأییدشده'), parameters: [pathId(),
      { name: 'confirm', in: 'query', required: true, schema: { type: 'string', enum: ['true'] } }] },
  }]];
}));

export const metadataPaths = {
  ...taxonomyPaths,
  '/admin/catalog/items/{id}/genres': {
    ...put('جایگزینی ژانرهای اثر', { ids: relationList }, ['ids']),
    description: 'برای فیلم‌ها، شناسهٔ ژانر ووشیا به اکشن نگاشت می‌شود. جنگ و کمدی سیاه مجاز نیستند.',
  },
  '/admin/catalog/items/{id}/categories': put('جایگزینی دسته‌بندی‌های اثر', { ids: relationList }, ['ids']),
  '/admin/catalog/items/{id}/credits': put('جایگزینی عوامل اثر به ترتیب ارسالی',
    { credits: { type: 'array', maxItems: 200, items: credit } }, ['credits']),
  '/admin/catalog/items/{id}/trailer': put('ثبت مرجع تریلر فیلم یا سریال؛ null مرجع را برمی‌دارد',
    { mediaKey: { ...storageKey, nullable: true } }, ['mediaKey']),
  '/admin/catalog/items/{id}/relationships': {
    get: { summary: 'خواندن روابط و مرجع تریلر اثر در پنل', parameters: [pathId()], security: adminSecurity,
      responses: { ...errors, '200': jsonResponse('روابط اثر', { type: 'object', properties: {
        genres: { type: 'array', items: { type: 'object', properties: { genre: classification } } },
        categories: { type: 'array', items: { type: 'object', properties: { category: classification } } },
        credits: { type: 'array', items: { type: 'object', properties: { person, role: credit.properties.role,
          display_order: sequence } } },
        trailer: { type: 'object', nullable: true, properties: { media_key: storageKey } },
      } }) } },
  },
};


const query = (name: string, schema: object, required = false) => ({ name, in: 'query', required, schema });
const filters = [
  query('genre', id), query('genreName', nameInput), query('genreSlug', slugInput),
  { ...query('ranking', { type: 'string', enum: ['imdb', 'popular'] }),
    description: 'Requires type=movie or type=series. IMDb uses stored score and caps the global result at 250.' },
  query('category', id), query('country', nameInput),
  query('year', { type: 'integer', minimum: 1, maximum: 9999 }), query('ageRating', nameInput), query('language', nameInput),
  query('facets', { type: 'string', enum: ['1'] }),
  query('yearMin', { type: 'integer', minimum: 1, maximum: 9999 }),
  query('yearMax', { type: 'integer', minimum: 1, maximum: 9999 }),
  query('offset', { type: 'integer', minimum: 0, maximum: 100000, default: 0 }),
  query('limit', { type: 'integer', minimum: 1, maximum: 100, default: 20 }),
];
const discoveryResponse = jsonResponse('Catalog results in requested ranking order, or title then ID by default', { type: 'object', required: ['items', 'people', 'total'], properties: {
  total: { type: 'integer', minimum: 0 },
  facets: { type: 'object', properties: { yearMin: { type: 'integer', nullable: true },
    yearMax: { type: 'integer', nullable: true }, genres: publicClassification,
    countries: { type: 'array', items: { type: 'string' } }, ageRatings: { type: 'array', items: { type: 'string' } } } },
  items: { type: 'array', items: { ...publicItemSchema, properties: { ...publicItemSchema.properties,
    imdbScore: metadata.imdbScore, genres: publicClassification } } }, people: { type: 'array', items: personSummary },
} });
export const discoveryPaths = {
  '/catalog/items': { get: { summary: 'فهرست آثار منتشرشده با فیلترهای کاتالوگ',
    parameters: [query('type', itemSchema.properties.kind), ...filters], responses: { ...errors, '200': discoveryResponse } } },
  '/catalog/search': { get: { summary: 'جست‌وجوی عنوان فیلم و سریال و نام اشخاص',
    description: 'فیلترهای محتوا نتایج را به آثار محدود می‌کنند. محدودیت و شروع صفحه برای هر گروه نتایج مستقل‌اند.',
    parameters: [query('q', { type: 'string', minLength: 1, maxLength: 160 }, true),
      { ...query('scope', { type: 'string', enum: ['global'] }), description: 'Global mode accepts only q (2–80 characters, up to 8 words). Returns up to 12 catalog items and 6 matching actors or directors.' },
      query('type', { type: 'string', enum: ['movie', 'series'] }), ...filters],
    responses: { ...errors, '200': { description: 'Catalog search results', content: { 'application/json': { schema: { oneOf: [
      discoveryResponse.content['application/json'].schema,
      { type: 'object', required: ['items', 'people'], properties: { items: { type: 'array', maxItems: 12, items: {
        type: 'object', required: ['id', 'kind', 'title', 'imageKey', 'path', 'year', 'imdbScore'], properties: {
          id, kind: { type: 'string', enum: ['movie', 'series'] }, title: { type: 'string' },
          titleFa: { type: 'string', nullable: true }, imageKey: metadata.imageKey, path: { type: 'string' },
          year: { type: 'integer', nullable: true }, imdbScore: metadata.imdbScore,
        },
      } }, people: { type: 'array', maxItems: 6, items: {
        type: 'object', required: ['id', 'firstName', 'lastName', 'imageKey', 'path', 'fullName', 'displayName', 'roles'],
        properties: { ...personSummary.properties, fullName: fullPersonName, displayName: { type: 'string' },
          roles: { type: 'array', uniqueItems: true, items: publicCredit.properties.role } },
      } } } },
    ] } } } } } } },
  '/catalog/people': { get: {
    summary: 'فهرست بازیگران و کارگردانان آثار منتشرشده',
    parameters: [query('q', { type: 'string', maxLength: 160 }),
      query('role', { type: 'string', enum: ['actor', 'director'] }),
      query('limit', { type: 'integer', minimum: 1, maximum: 100, default: 24 }),
      query('offset', { type: 'integer', minimum: 0, maximum: 100000, default: 0 })],
    responses: { ...errors, '200': jsonResponse('فهرست اشخاص', {
      type: 'object', required: ['people', 'total'], properties: {
        total: { type: 'integer', minimum: 0 }, people: { type: 'array', items: {
          type: 'object', required: ['id', 'firstName', 'lastName', 'imageKey', 'path', 'fullName', 'displayName', 'roles'], properties: {
            ...personSummary.properties, fullName: fullPersonName, displayName: { type: 'string' },
            roles: { type: 'array', items: publicCredit.properties.role },
          },
        } },
      },
    }) },
  } },
  '/catalog/people/{id}': { get: { summary: 'پروفایل شخص و آثار قابل نمایش', parameters: [pathId()],
    responses: { ...errors, '200': jsonResponse('پروفایل', { type: 'object', properties: {
      ...personSummary.properties, fullName: fullPersonName, works: { type: 'array', items: publicItemSchema },
    } }) } } },
};
