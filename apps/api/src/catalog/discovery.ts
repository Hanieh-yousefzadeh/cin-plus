import { Prisma } from '../generated/prisma/client.ts';
import type { Transaction } from '../user-auth/service.ts';
import { fields, invalid, key, number, slug, text, uuid } from './input.ts';
import { comingSoonPurpose, missing } from './service.ts';

const published = { published_at: { not: null }, deleted_at: null } as const;
const routeExists = { urls: { some: { is_current: true } } } as const;
export const rootVisible = { ...published, ...routeExists } as const;
export const publicVisible: Prisma.CatalogItemWhereInput = {
  ...rootVisible,
  OR: [
    { kind: 'movie', playable: { isNot: null } },
    { kind: 'series', series: { isNot: null } },
    { kind: 'episode', playable: { season: {
      ...published, ...routeExists, series: { item: rootVisible },
    } } },
  ],
};
export const currentUrl = { where: { is_current: true }, select: { slug_key: true } } as const;
export const urlSegment = (value: string) => encodeURIComponent(value);
const browseInclude = {
  urls: currentUrl, trailer: { select: { catalog_item_id: true } },
  playable: { include: { season: { include: {
    urls: currentUrl, series: { include: { item: { include: { urls: currentUrl } } } },
  } } } },
} as const;
type BrowseItem = Prisma.CatalogItemGetPayload<{ include: typeof browseInclude }>;

export function publicItem(item: {
  id: string; kind: string; title: string; countries: string[]; languages: string[]; release_year: number | null;
  age_rating: string | null; image_key: string | null; playable: { access_level: string } | null;
}) {
  return { id: item.id, kind: item.kind, title: item.title, country: item.countries, language: item.languages,
    year: item.release_year, ageRating: item.age_rating, imageKey: item.image_key,
    ...(item.playable && { access: item.playable.access_level }) };
}

function result(item: BrowseItem) {
  const season = item.playable?.season;
  const itemSlug = urlSegment(item.urls[0].slug_key);
  const path = season
    ? `/catalog/series/${urlSegment(season.series.item.urls[0].slug_key)}/seasons/${urlSegment(season.urls[0].slug_key)}/episodes/${itemSlug}`
    : `/catalog/${item.kind === 'movie' ? 'movies' : 'series'}/${itemSlug}`;
  return { ...publicItem(item), path, ...(item.kind !== 'episode' && { hasTrailer: item.trailer !== null }) };
}

const orderedGenreNames = {
  orderBy: [{ genre: { name: 'asc' } }, { genre_id: 'asc' }],
  select: { genre: { select: { name: true } } },
} satisfies Prisma.GenreAssignmentFindManyArgs;

const upcomingSelection = {
  kind: { in: ['movie', 'series'] }, is_coming_soon: true, published_at: null, deleted_at: null,
  original_release_date: { not: null },
  homepage_sections: { some: { section: { purpose: comingSoonPurpose } } },
} satisfies Prisma.CatalogItemWhereInput;
export const featuredUpcoming = { ...upcomingSelection, image_key: { not: null } };

export async function comingSoonCards(tx: Transaction, ids: string[]) {
  if (!ids.length) return [];
  const items = await tx.catalogItem.findMany({
    where: { ...upcomingSelection, id: { in: ids } },
    select: {
      id: true, kind: true, title: true, release_year: true, original_release_date: true,
      image_key: true, synopsis: true, genres: orderedGenreNames,
    },
  });
  const byId = new Map(items.map(item => [item.id, item]));
  return ids.flatMap(id => {
    const item = byId.get(id);
    if (!item?.original_release_date) return [];
    return [{
      id, kind: item.kind, title: item.title, year: item.release_year, imageKey: item.image_key,
      originalReleaseDate: item.original_release_date.toISOString().slice(0, 10),
      synopsis: item.synopsis, genres: item.genres.map(({ genre }) => genre.name),
    }];
  });
}

export async function homepageCatalogCards(tx: Transaction, ids: string[], recommendationIds: string[]) {
  if (!ids.length) return [];
  const items = await tx.catalogItem.findMany({
    where: { AND: [publicVisible, { id: { in: ids } }] },
    include: {
      ...browseInclude,
      genres: { ...orderedGenreNames, where: { catalog_item_id: { in: recommendationIds } } },
    },
  });
  return items.map(item => ({
    card: { ...result(item), imdbScore: item.imdb_score },
    genres: item.genres.map(({ genre }) => genre.name),
  }));
}

export async function recentlyReleasedItems(tx: Transaction, ids: string[], kind: 'movie' | 'series') {
  if (!ids.length) return [];
  const items = await tx.catalogItem.findMany({
    where: { AND: [publicVisible, { id: { in: ids }, kind, original_release_date: { not: null } }] },
    orderBy: [{ original_release_date: 'desc' }, { id: 'desc' }],
    select: {
      id: true, title: true, original_release_date: true, image_key: true, imdb_score: true, urls: currentUrl,
      genres: orderedGenreNames,
    },
  });
  return items.flatMap(item => item.original_release_date === null ? [] : [{
    id: item.id, title: item.title, originalReleaseDate: item.original_release_date.toISOString().slice(0, 10),
    path: '/catalog/' + (kind === 'movie' ? 'movies' : 'series') + '/' + urlSegment(item.urls[0].slug_key),
    imageKey: item.image_key, imdbScore: item.imdb_score, genres: item.genres.map(({ genre }) => genre.name),
  }]);
}

function queryInteger(value: unknown, min: number, max: number) {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) invalid();
  return number(Number(value), min, max);
}

export function discoveryQuery(input: unknown, search: boolean) {
  const body = fields(input, ['type', 'genre', 'category', 'country', 'year', 'ageRating', 'language', 'limit', 'offset', 'genreName', 'genreSlug', 'ranking', 'yearMin', 'yearMax', 'facets',
    ...(search ? ['q'] : [])]);
  const type = body.type;
  if (type !== undefined && type !== 'movie' && type !== 'series' && type !== 'episode') invalid();
  if (body.facets !== undefined && body.facets !== '1') invalid();
  const ranking = body.ranking;
  if (ranking !== undefined && ranking !== 'imdb' && ranking !== 'popular') invalid();
  if (ranking && type !== 'movie' && type !== 'series') invalid();
  return {
    ranking, genreSlug: body.genreSlug === undefined ? undefined : slug(body.genreSlug), genreName: body.genreName === undefined ? undefined : text(body.genreName, 100),
    type,
    genre: body.genre === undefined ? undefined : uuid(body.genre),
    category: body.category === undefined ? undefined : uuid(body.category),
    country: body.country === undefined ? undefined : key(body.country),
    facets: body.facets === '1',
    yearMin: body.yearMin === undefined ? undefined : queryInteger(body.yearMin, 1, 9999),
    yearMax: body.yearMax === undefined ? undefined : queryInteger(body.yearMax, 1, 9999),
    year: body.year === undefined ? undefined : queryInteger(body.year, 1, 9999),
    ageRating: body.ageRating === undefined ? undefined : key(body.ageRating),
    language: body.language === undefined ? undefined : key(body.language),
    q: search ? text(body.q, 160) : undefined,
    limit: body.limit === undefined ? 20 : queryInteger(body.limit, 1, 100),
    offset: body.offset === undefined ? 0 : queryInteger(body.offset, 0, 100_000),
  };
}

async function popularItems(tx: Transaction, where: Prisma.CatalogItemWhereInput) {
  const visible = await tx.catalogItem.findMany({ where, select: { id: true } });
  if (!visible.length) return [];
  const ranked = await tx.$queryRaw<{id: string}[]>`
    WITH activity AS (
      SELECT item_id,
        COUNT(DISTINCT account_id) FILTER (WHERE kind = 'watch') AS watches,
        COUNT(DISTINCT account_id) FILTER (WHERE kind = 'download') AS downloads
      FROM "CatalogConsumption"
      WHERE completed_at >= now() - interval '720 hours' AND item_id = ANY(${visible.map(row => row.id)}::uuid[])
      GROUP BY item_id
    )
    SELECT item_id AS id FROM activity
    ORDER BY floor(log(2, 1 + watches + downloads)) DESC,
      (SELECT count(*) FROM "ContentLike" WHERE catalog_item_id = item_id AND reaction = 'like') DESC,
      watches + downloads DESC, item_id ASC`;
  return ranked.map(row => row.id);
}

async function catalogFacets(tx: Transaction, kind?: string) {
  const values = await tx.catalogItem.findMany({
    where: { AND: [publicVisible, { kind }] },
    select: { release_year: true, countries: true, age_rating: true,
      genres: { select: { genre: { select: { id: true, name: true } } } } },
  });
  const years = values.flatMap(row => row.release_year === null ? [] : [row.release_year]);
  return {
    yearMin: years.length ? years.reduce((min, year) => Math.min(min, year)) : null,
    yearMax: years.length ? years.reduce((max, year) => Math.max(max, year)) : null,
    countries: [...new Set(values.flatMap(row => row.countries))].sort(),
    ageRatings: [...new Set(values.flatMap(row => row.age_rating ? [row.age_rating] : []))].sort(),
    genres: [...new Map(values.flatMap(row => row.genres.map(({ genre }) => [genre.id, genre] as const))).values()],
  };
}

function contains(value: string) {
  return { contains: value.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' as const };
}

const arabicLetters = 'يىك';
const persianLetters = 'ییک';
const searchMarks = /[\u0610-\u061a\u0640\u064b-\u065f\u0670\u06d6-\u06ed\u200c\u200d]/gu;
const searchSpaces = /[\u0009-\u000d\u0020\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]/gu;

function normalizeSearch(value: string) {
  return value.normalize('NFC').replace(/[يى]/gu, 'ی').replace(/ك/gu, 'ک').replace(searchMarks, '');
}

function normalizedColumn(column: Prisma.Sql) {
  return Prisma.sql`regexp_replace(translate(normalize(${column}, NFC), ${arabicLetters}, ${persianLetters}), ${searchMarks.source}, 'g')`;
}

function compactColumn(column: Prisma.Sql) {
  return Prisma.sql`regexp_replace(${normalizedColumn(column)}, ${searchSpaces.source}, 'g')`;
}

function persianPattern(value: string) {
  return '%' + contains(normalizeSearch(value).replace(searchSpaces, '')).contains + '%';
}

function persianTitlePattern(value: string) {
  const words = value.split(/[\s\u200c\u200d]+/u)
    .map(word => contains(normalizeSearch(word).replace(searchSpaces, '')).contains)
    .filter(Boolean);
  return words.length > 0 ? '%' + words.join('%') + '%' : null;
}

function matchingPersianCatalog(tx: Transaction, pattern: string) {
  return tx.$queryRaw<{ id: string; title_match: boolean; synopsis_match: boolean }[]>`
    SELECT id, title_match, synopsis_match FROM (
      SELECT id, (${compactColumn(Prisma.sql`title`)} ILIKE ${pattern}
        OR coalesce(${compactColumn(Prisma.sql`title_fa`)}, '') ILIKE ${pattern}
        OR EXISTS (
          SELECT 1 FROM unnest(title_aliases_fa) AS aliases(alias)
          WHERE ${compactColumn(Prisma.sql`aliases.alias`)} ILIKE ${pattern}
        )) AS title_match,
        ${compactColumn(Prisma.sql`synopsis`)} ILIKE ${pattern} AS synopsis_match
      FROM "CatalogItem"
      WHERE kind IN ('movie', 'series') AND published_at IS NOT NULL AND deleted_at IS NULL
    ) candidates WHERE title_match OR synopsis_match
  `;
}

const localDigits = '۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩';
const asciiDigits = '01234567890123456789';
const titleDashes = '‐‑‒–—−－-';
const titleSeparators = new RegExp('[\\s\\u200c\\u200d' + titleDashes + ']+', 'u');

export async function matchingAdminTitles(tx: Transaction, query: string, scope: {
  kind: 'movie' | 'series' | 'all'; status: 'published' | 'draft';
}) {
  const words = query.split(titleSeparators).map(word => normalizeSearch(word).replace(searchSpaces, '')
    .replace(/[\u0660-\u0669\u06f0-\u06f9]/gu, digit => asciiDigits[localDigits.indexOf(digit)])).filter(Boolean);
  if (!words.length) return [];
  const pattern = (terms: string[]) => '%' + terms.map(term => contains(term).contains).join('%') + '%';
  const patterns = [pattern(words)];
  // A leading number may be displayed at the end of the title in the RTL catalog.
  if (words.length > 1 && /^\d+$/.test(words[0])) patterns.push(pattern([...words.slice(1), words[0]]));
  const last = words.at(-1);
  if (words.length > 1 && last && /^\d+$/.test(last)) patterns.push(pattern([last, ...words.slice(0, -1)]));

  const matches = (column: Prisma.Sql) =>
    Prisma.sql`translate(${compactColumn(column)}, ${localDigits + titleDashes}, ${asciiDigits}) ILIKE ANY(${patterns}::text[])`;
  const kind = scope.kind === 'all' ? Prisma.empty : Prisma.sql`AND kind = ${scope.kind}`;
  const publication = scope.status === 'draft' ? Prisma.sql`published_at IS NULL` : Prisma.sql`published_at IS NOT NULL`;
  return tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "CatalogItem"
    WHERE kind IN ('movie', 'series') ${kind}
      AND deleted_at IS NULL AND is_coming_soon = false AND ${publication}
      AND (
        ${matches(Prisma.sql`title`)} OR ${matches(Prisma.sql`title_fa`)}
        OR EXISTS (
          SELECT 1 FROM unnest(title_aliases_fa) AS aliases(alias)
          WHERE ${matches(Prisma.sql`aliases.alias`)}
        )
      )
  `;
}

export async function globalSearch(tx: Transaction, input: unknown) {
  const { q } = fields(input, ['q', 'scope']);
  const search = text(q, 80);
  const words = search.split(/\s+/u);
  if ([...search].length < 2 || words.length > 8) invalid();

  const limit = 12;
  const title = contains(search);
  const persian = /\p{Script=Arabic}/u.test(search);
  const normalized = normalizeSearch(search).trim();
  if (persian && [...normalized].length < 2) return { items: [], people: [] };
  const pattern = persian ? persianTitlePattern(search) : null;
  const matches = pattern ? await matchingPersianCatalog(tx, pattern) : [];
  const titleMatches: Prisma.CatalogItemWhereInput = persian
    ? { id: { in: matches.filter(row => row.title_match).map(row => row.id) } } : { title };
  const synopsisMatches: Prisma.CatalogItemWhereInput = persian
    ? { id: { in: matches.filter(row => row.synopsis_match).map(row => row.id) } } : { synopsis: title };
  const personMatches: Prisma.PersonWhereInput = persian
    ? { id: { in: (await tx.$queryRaw<{ id: string }[]>`
        SELECT p.id FROM "Person" p
        WHERE NOT EXISTS (
          SELECT 1 FROM unnest(${normalized.split(/\s+/u).map(persianPattern)}::text[]) AS terms(pattern)
          WHERE NOT (
            ${compactColumn(Prisma.sql`p.first_name`)} ILIKE terms.pattern
            OR ${compactColumn(Prisma.sql`p.last_name`)} ILIKE terms.pattern
            OR coalesce(${compactColumn(Prisma.sql`p.full_name`)}, '') ILIKE terms.pattern
            OR coalesce(${compactColumn(Prisma.sql`p.homepage_display_name`)}, '') ILIKE terms.pattern
          )
        )
      `).map(row => row.id) } }
    : { AND: words.map(word => {
        const match = contains(word);
        return { OR: [{ first_name: match }, { last_name: match }, { full_name: match }, { homepage_display_name: match }] };
      }) };
  const eligible: Prisma.CatalogItemWhereInput = {
    AND: [publicVisible, { kind: { in: ['movie', 'series'] } }],
  };
  const page = {
    include: browseInclude,
    orderBy: [{ title: 'asc' }, { id: 'asc' }],
  } as const;

  const titles = await tx.catalogItem.findMany({
    where: { AND: [eligible, titleMatches] },
    ...page,
    orderBy: [...page.orderBy],
    take: limit,
  });

  const credit: Prisma.CreditWhereInput = {
    role: { in: ['actor', 'director'] },
    person: personMatches,
  };

  const related = titles.length === limit ? [] : await tx.catalogItem.findMany({
    where: {
      AND: [
        eligible,
        { NOT: titleMatches },
        {
          OR: [
            { credits: { some: credit } },
            { genres: { some: { genre: { name: title } } } },
            { categories: { some: { category: { name: title } } } },
            synopsisMatches,
            {
              kind: 'series',
              series: {
                seasons: {
                  some: {
                    ...published,
                    ...routeExists,
                    episodes: {
                      some: {
                        item: { ...rootVisible, credits: { some: credit } },
                      },
                    },
                  },
                },
              },
            },
          ],
        },
      ],
    },
    ...page,
    orderBy: [...page.orderBy],
    take: limit - titles.length,
  });

  const visibleCredit = { role: { in: ['actor', 'director'] }, item: publicVisible };
  const exactName = normalizeSearch(words.join(' '));
  const exactPeople = await tx.$queryRaw<{ id: string; tier: number }[]>`
    SELECT id, CASE WHEN full_name_match THEN 0 ELSE 1 END AS tier
    FROM (
      SELECT id,
        lower(${normalizedColumn(Prisma.sql`btrim(regexp_replace(full_name, '[[:space:]]+', ' ', 'g'))`)}) = lower(${exactName}) AS full_name_match,
        lower(${normalizedColumn(Prisma.sql`btrim(regexp_replace(concat_ws(' ', first_name, last_name), '[[:space:]]+', ' ', 'g'))`)}) = lower(${exactName}) AS parts_match
      FROM "Person"
    ) names
    WHERE full_name_match OR parts_match
  `;
  const findPeople = (match: Prisma.PersonWhereInput, take: number) => tx.person.findMany({
    where: {
      credits: { some: visibleCredit },
      ...match,
    },
    orderBy: [
      { last_name: 'asc' },
      { first_name: 'asc' },
      { id: 'asc' },
    ],
    include: { credits: { where: visibleCredit, select: { role: true } } },
    take,
  });
  const personLimit = 6;
  const fullNameIds = exactPeople.filter(person => person.tier === 0).map(person => person.id);
  const namePartsIds = exactPeople.filter(person => person.tier === 1).map(person => person.id);
  const people = fullNameIds.length ? await findPeople({ id: { in: fullNameIds } }, personLimit) : [];
  if (namePartsIds.length && people.length < personLimit) {
    people.push(...await findPeople({ id: { in: namePartsIds } }, personLimit - people.length));
  }
  if (people.length < personLimit) {
    people.push(...await findPeople({ AND: [personMatches, { id: { notIn: [...fullNameIds, ...namePartsIds] } }] },
      personLimit - people.length));
  }

  return {
    items: [...titles, ...related].map(row => {
      const { id, kind, title, imageKey, path, year } = result(row);
      return { id, kind, title, titleFa: row.title_fa ?? null, imageKey, path, year, imdbScore: row.imdb_score };
    }),
    people: people.map(person => ({
      ...personResult(person),
      fullName: person.full_name,
      displayName: person.full_name ?? [person.first_name, person.last_name].filter(Boolean).join(' '),
      roles: (['actor', 'director'] as const).filter(role => person.credits.some(credit => credit.role === role)),
    })),
  };
}


export async function discover(tx: Transaction, query: ReturnType<typeof discoveryQuery>) {
  const { q, type, genre, category, country, year, ageRating, language } = query;
  const where: Prisma.CatalogItemWhereInput = {
    AND: [publicVisible, {
      kind: type, title: q ? contains(q) : undefined, release_year: year ?? (query.yearMin !== undefined || query.yearMax !== undefined
        ? { gte: query.yearMin, lte: query.yearMax } : undefined), age_rating: ageRating,
      countries: country ? { has: country } : undefined, languages: language ? { has: language } : undefined,
      genres: genre ? { some: { genre_id: genre } } : undefined,
      categories: category ? { some: { category_id: category } } : undefined,
    }, ...(q ? [{ kind: { in: ['movie', 'series'] } }] : [])],
  };
  if (query.genreSlug) where.genres = { some: { genre_id: genre, genre: { slug: query.genreSlug } } };
  else if (query.genreName) where.genres = { some: { genre: { name: query.genreName } } };
  if (query.ranking === 'imdb') where.imdb_score = { not: null };
  const include = { ...browseInclude, genres: { select: { genre: { select: { id: true, name: true } } } } } as const;
  const orderBy: Prisma.CatalogItemOrderByWithRelationInput[] = [
    ...(query.ranking === 'imdb' ? [{ imdb_score: 'desc' as const }] : []),
    { title: 'asc' }, { id: 'asc' },
  ];
  const capped = query.ranking === 'imdb' ? 250 : Infinity;
  const take = Math.max(0, Math.min(query.limit, capped - query.offset));
  const popular = query.ranking === 'popular' ? await popularItems(tx, where) : null;
  const page = popular?.slice(query.offset, query.offset + query.limit);
  const items = page ? await tx.catalogItem.findMany({ where: { id: { in: page } }, include })
    : take ? await tx.catalogItem.findMany({ where, include, orderBy, take, skip: query.offset }) : [];
  if (page) {
    const position = new Map(page.map((id, index) => [id, index]));
    items.sort((a, b) => position.get(a.id)! - position.get(b.id)!);
  }
  const total = popular?.length ?? Math.min(capped, await tx.catalogItem.count({ where }));
  const contentFilter = type || genre || category || country || year || ageRating || language;
  const people = q && !contentFilter ? await tx.person.findMany({
    where: { AND: q.split(/\s+/u).map(part => ({ OR: [{ first_name: contains(part) }, { last_name: contains(part) }] })) },
    orderBy: [{ last_name: 'asc' }, { first_name: 'asc' }, { id: 'asc' }], take: query.limit, skip: query.offset,
  }) : [];
  const facets = query.facets ? await catalogFacets(tx, type) : undefined;
  return { ...facets && { facets }, items: items.map(row => ({ ...result(row), imdbScore: row.imdb_score,
    genres: row.genres.map(({ genre }) => ({ id: genre.id, name: genre.name })),
  })), people: people.map(personResult), total };
}

export function personResult(person: { id: string; first_name: string; last_name: string; image_key: string | null }) {
  return { id: person.id, firstName: person.first_name, lastName: person.last_name, imageKey: person.image_key,
    path: '/catalog/people/' + person.id };
}

export function peopleQuery(input: unknown) {
  const body = fields(input, ['q', 'role', 'limit', 'offset']);
  const role = body.role === '' ? undefined : body.role;
  if (role !== undefined && role !== 'actor' && role !== 'director') invalid();
  return {
    q: body.q === undefined || body.q === '' ? '' : text(body.q, 160),
    role,
    limit: body.limit === undefined ? 24 : queryInteger(body.limit, 1, 100),
    offset: body.offset === undefined ? 0 : queryInteger(body.offset, 0, 100_000),
  };
}

export async function peopleDirectory(tx: Transaction, { q, role, limit, offset }: ReturnType<typeof peopleQuery>) {
  const visibleCredit = { role: { in: ['actor', 'director'] }, item: publicVisible };
  const where: Prisma.PersonWhereInput = {
    credits: { some: { ...visibleCredit, ...(role ? { role } : {}) } },
    AND: q ? q.split(/\s+/u).map(part => ({ OR: [
      { first_name: contains(part) }, { last_name: contains(part) },
      { full_name: contains(part) }, { homepage_display_name: contains(part) },
    ] })) : undefined,
  };
  const rows = await tx.person.findMany({ where, orderBy: [{ last_name: 'asc' }, { first_name: 'asc' }, { id: 'asc' }],
    take: limit, skip: offset, include: { credits: { where: visibleCredit, select: { role: true } } } });
  const total = await tx.person.count({ where });
  return { people: rows.map(person => ({
    ...personResult(person), fullName: person.full_name,
    displayName: person.full_name ?? `${person.first_name} ${person.last_name}`,
    roles: (['actor', 'director'] as const).filter(role => person.credits.some(credit => credit.role === role)),
  })), total };
}

export async function personProfile(tx: Transaction, id: string) {
  const person = await tx.person.findUnique({ where: { id } });
  if (!person) missing();
  const works = await tx.catalogItem.findMany({
    where: { ...rootVisible, OR: [
      { kind: { in: ['movie', 'series'] }, credits: { some: { person_id: id } } },
      { kind: 'series', series: { seasons: { some: {
        ...published, ...routeExists, episodes: { some: { item: { ...rootVisible, credits: { some: { person_id: id } } } } },
      } } } },
    ] },
    orderBy: [{ title: 'asc' }, { id: 'asc' }], include: browseInclude,
  });
  return { ...personResult(person), fullName: person.full_name, works: works.map(result) };
}

export async function publicRelations(tx: Transaction, itemId: string, parentSeriesId?: string) {
  const item = await tx.catalogItem.findUniqueOrThrow({ where: { id: itemId }, select: {
    trailer: { select: { catalog_item_id: true } },
    genres: { select: { genre: { select: { id: true, name: true } } }, orderBy: [{ genre: { name: 'asc' } }, { genre_id: 'asc' }] },
    categories: { select: { category: true }, orderBy: [{ category: { name: 'asc' } }, { category_id: 'asc' }] },
  } });
  const credits = await tx.credit.findMany({ where: { catalog_item_id: parentSeriesId ?? itemId },
    include: { person: true }, orderBy: { display_order: 'asc' } });
  const guests = parentSeriesId ? await tx.credit.findMany({ where: { catalog_item_id: itemId },
    include: { person: true }, orderBy: { display_order: 'asc' } }) : [];
  const mapCredit = (row: typeof credits[number]) => ({ ...personResult(row.person), role: row.role });
  return { genres: item.genres.map(row => row.genre), categories: item.categories.map(row => row.category),
    credits: credits.map(mapCredit), ...(parentSeriesId ? { guestCredits: guests.map(mapCredit) } : { hasTrailer: item.trailer !== null }) };
}

export async function publicChildren(tx: Transaction, parent: 'series' | 'season', id: string, path: string) {
  if (parent === 'series') {
    const seasons = await tx.season.findMany({
      where: { ...published, ...routeExists, series_id: id }, include: { urls: currentUrl },
      orderBy: { season_number: 'asc' },
    });
    return seasons.map(row => ({ id: row.id, seasonNumber: row.season_number, imageKey: row.image_key,
      path: path + '/seasons/' + urlSegment(row.urls[0].slug_key) }));
  }
  const episodes = await tx.catalogItem.findMany({
    where: { AND: [publicVisible, { playable: { season_id: id } }] }, include: browseInclude,
    orderBy: { playable: { episode_number: 'asc' } },
  });
  return episodes.map(row => ({
    ...result(row),
    episodeNumber: row.playable?.episode_number ?? null,
    runtimeMinutes: row.runtime_minutes,
  }));
}
