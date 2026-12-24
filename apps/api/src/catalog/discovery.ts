import type { Prisma } from '../generated/prisma/client.ts';
import type { Transaction } from '../user-auth/service.ts';
import { fields, invalid, key, number, text, uuid } from './input.ts';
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
      id: true, title: true, original_release_date: true, image_key: true, imdb_score: true,
      genres: orderedGenreNames,
    },
  });
  return items.flatMap(item => item.original_release_date === null ? [] : [{
    id: item.id, title: item.title, originalReleaseDate: item.original_release_date.toISOString().slice(0, 10),
    imageKey: item.image_key, imdbScore: item.imdb_score, genres: item.genres.map(({ genre }) => genre.name),
  }]);
}

function queryInteger(value: unknown, min: number, max: number) {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) invalid();
  return number(Number(value), min, max);
}

export function discoveryQuery(input: unknown, search: boolean) {
  const body = fields(input, ['type', 'genre', 'category', 'country', 'year', 'ageRating', 'language', 'limit', 'offset',
    ...(search ? ['q'] : [])]);
  const type = body.type;
  if (type !== undefined && type !== 'movie' && type !== 'series' && type !== 'episode') invalid();
  return {
    type,
    genre: body.genre === undefined ? undefined : uuid(body.genre),
    category: body.category === undefined ? undefined : uuid(body.category),
    country: body.country === undefined ? undefined : key(body.country),
    year: body.year === undefined ? undefined : queryInteger(body.year, 1, 9999),
    ageRating: body.ageRating === undefined ? undefined : key(body.ageRating),
    language: body.language === undefined ? undefined : key(body.language),
    q: search ? text(body.q, 160) : undefined,
    limit: body.limit === undefined ? 20 : queryInteger(body.limit, 1, 100),
    offset: body.offset === undefined ? 0 : queryInteger(body.offset, 0, 100_000),
  };
}

function contains(value: string) {
  return { contains: value.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' as const };
}

export async function discover(tx: Transaction, query: ReturnType<typeof discoveryQuery>) {
  const { q, type, genre, category, country, year, ageRating, language } = query;
  const where: Prisma.CatalogItemWhereInput = {
    AND: [publicVisible, {
      kind: type, title: q ? contains(q) : undefined, release_year: year, age_rating: ageRating,
      countries: country ? { has: country } : undefined, languages: language ? { has: language } : undefined,
      genres: genre ? { some: { genre_id: genre } } : undefined,
      categories: category ? { some: { category_id: category } } : undefined,
    }, ...(q ? [{ kind: { in: ['movie', 'series'] } }] : [])],
  };
  const items = await tx.catalogItem.findMany({ where, include: browseInclude,
    orderBy: [{ title: 'asc' }, { id: 'asc' }], take: query.limit, skip: query.offset });
  const contentFilter = type || genre || category || country || year || ageRating || language;
  const people = q && !contentFilter ? await tx.person.findMany({
    where: { AND: q.split(/\s+/u).map(part => ({ OR: [{ first_name: contains(part) }, { last_name: contains(part) }] })) },
    orderBy: [{ last_name: 'asc' }, { first_name: 'asc' }, { id: 'asc' }], take: query.limit, skip: query.offset,
  }) : [];
  return { items: items.map(result), people: people.map(personResult) };
}

export function personResult(person: { id: string; first_name: string; last_name: string; image_key: string }) {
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
    genres: { select: { genre: true }, orderBy: [{ genre: { name: 'asc' } }, { genre_id: 'asc' }] },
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
