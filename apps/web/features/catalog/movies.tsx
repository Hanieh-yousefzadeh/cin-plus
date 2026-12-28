import Link from 'next/link';
import type { CatalogConstraint } from './catalog-destination';
import { CatalogPagination } from './catalog-pagination';
import { headers } from 'next/headers';
import { MovieFiltersForm, YearRangeFilter } from './year-range-filter';
import { HomeIcon } from '../../components/home-icon';
import { apiUrl } from '../homepage/api';
import { MovieCard, westernDigits } from './movie-card';
import { moviePageSize as pageSize } from './movie-order';

type Genre = { id: string; name: string };
type Movie = {
  id: string;
  title: string;
  path: string;
  year: number | null;
  imageKey: string | null;
  ageRating: string | null;
  country: string[];
  language: string[];
};
type MovieWithGenres = Movie & { imdbScore?: number | null; genres: Genre[]; seasons?: { path: string }[] };
export type MovieQuery = Record<string, string | string[] | undefined>;
const batchSize = 100;
type Facets = { yearMin: number | null; yearMax: number | null; countries: string[]; ageRatings: string[]; genres: Genre[] };

export async function readCatalog<T>(path: string): Promise<T> {
  const response = await fetch(apiUrl(path), { cache: 'no-store', signal: AbortSignal.timeout(5000), redirect: 'error' });
  if (!response.ok) throw new Error('Catalog request failed.');
  return response.json();
}

async function loadCatalog(type: 'movie' | 'series', constraint?: CatalogConstraint) {
  const params = new URLSearchParams({ type, limit: String(batchSize) });
  if (constraint?.genre) params.set('genreSlug', constraint.path.slice(constraint.path.lastIndexOf('/') + 1));
  else if (constraint) params.set('ranking', constraint.mode);
  const items: MovieWithGenres[] = [];
  for (let offset = 0; offset <= 100_000; offset += batchSize) {
    params.set('offset', String(offset));
    const page = await readCatalog<{ items: MovieWithGenres[]; total: number }>('/catalog/items?' + params);
    items.push(...page.items);
    if (items.length >= page.total || page.items.length < batchSize) break;
  }
  return items;
}

const editions = [
  ['persian_dubbed', 'دوبله فارسی'],
  ['original_fa_burned', 'زیرنویس فارسی'],
  ['original', 'زبان اصلی'],
] as const;

async function hasEdition(id: string, edition: string, authorization: string | null) {
  const response = await fetch(apiUrl(`/media/${encodeURIComponent(id)}`), {
    cache: 'no-store', signal: AbortSignal.timeout(5000), redirect: 'error',
    headers: authorization ? { Authorization: authorization } : undefined,
  });
  if ([401, 403, 404].includes(response.status)) return false;
  if (!response.ok) throw new Error('Media request failed.');
  const data: { editions: { edition: string; masterUrl: string | null }[] } = await response.json();
  return data.editions.some(item => item.edition === edition
    && typeof item.masterUrl === 'string'
    && item.masterUrl.startsWith(`/media/${id}/editions/`)
    && item.masterUrl.endsWith('/hls/master.m3u8'));
}

async function filterByEdition(items: MovieWithGenres[], edition: string, series: boolean, authorization: string | null) {
  const matches: MovieWithGenres[] = [];
  for (let offset = 0; offset < items.length; offset += 6) {
    const batch = items.slice(offset, offset + 6);
    const results = await Promise.all(batch.map(async item => {
      if (!series) return hasEdition(item.id, edition, authorization);
      if (!/^\/catalog\/series\/[^/?#]+$/u.test(item.path)) throw new Error('Unexpected series path.');
      const { seasons } = await readCatalog<Pick<MovieWithGenres, 'seasons'>>(item.path);
      for (const season of seasons ?? []) {
        if (!season.path.startsWith(item.path + '/seasons/') || !/^\/catalog\/series\/[^/?#]+\/seasons\/[^/?#]+$/u.test(season.path)) {
          throw new Error('Unexpected season path.');
        }
        const { episodes } = await readCatalog<{ episodes: { id: string }[] }>(season.path);
        for (const episode of episodes) {
          if (await hasEdition(episode.id, edition, authorization)) return true;
        }
      }
      return false;
    }));
    matches.push(...batch.filter((_, index) => results[index]));
  }
  return matches;
}

const filterClass = 'movies-filter min-h-10 w-full cursor-pointer appearance-none rounded-lg border border-[#34303a] border-s-[#7359ca] bg-[linear-gradient(to_left,#271c4a,#272728_60%)] ps-3 pe-9 text-start text-sm text-white hover:border-s-[#a879ee] motion-safe:transition-colors western-digits';
function yearBound(value: MovieQuery[string], fallback: number, firstBuildYear: number, lastBuildYear: number) {
  return typeof value === 'string' && /^\d{4}$/.test(value)
    ? Math.min(lastBuildYear, Math.max(firstBuildYear, Number(value))) : fallback;
}
const downwardChevron = <svg aria-hidden="true" viewBox="0 0 12 12" fill="none"
  className="pointer-events-none absolute inset-e-3 top-1/2 size-3 -translate-y-1/2 text-white/85 peer-open:rotate-180 group-open:rotate-180 motion-safe:transition-transform motion-safe:duration-350 motion-safe:ease-in-out">
  <path d="M2 4l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
</svg>;
const displayCountry = new Intl.DisplayNames('fa', { type: 'region', fallback: 'code' });
function displayName(names: Intl.DisplayNames, value: string) {
  try { return names.of(value) ?? value; } catch { return value; }
}

export async function Movies({ query, pathname = '/movies', constraint }: {
  query: MovieQuery; pathname?: '/movies' | '/series'; constraint?: CatalogConstraint;
}) {
  const seriesPage = pathname === '/series';
  const path = constraint?.path ?? pathname;
  const type = seriesPage ? 'series' : constraint ? 'movie' : query.type === 'movie' || query.type === 'series' ? query.type : '';
  const editionOption = editions.find(([value]) => value === query.edition);
  const edition = editionOption?.[0];
  let movies: MovieWithGenres[] = [];
  let loadError = false;
  let serverResult: { items: MovieWithGenres[]; facets: Facets; total: number } | undefined;
  let allGenreChoices: MovieWithGenres[] | undefined;
  try {
    const kind = type === 'series' ? 'series' : 'movie';
    if (!edition && (!constraint || constraint.mode === 'genre')) {
      const requested = typeof query.page === 'string' && /^\d+$/.test(query.page) ? Number(query.page) : 1;
      const params = new URLSearchParams({ type: kind, limit: String(pageSize), facets: '1' });
      const offset = Math.min(Math.floor(100_000 / pageSize) * pageSize, (Math.max(1, requested) - 1) * pageSize);
      if (constraint?.genre) params.set('genreSlug', constraint.path.split('/').at(-1)!);
      const q = typeof query.q === 'string' ? query.q.trim() : '';
      if (q) params.set('q', q);
      for (const key of ['country', 'ageRating', 'language', 'genre', 'year', 'yearMin', 'yearMax'] as const) {
        const value = query[key];
        if (typeof value !== 'string' || !value || (constraint?.genre && key === 'genre')) continue;
        if (key === 'genre' && !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)) continue;
        if (key.startsWith('year') && !/^[1-9]\d{0,3}$/.test(value)) continue;
        params.set(key, value);
      }
      if (Number(params.get('yearMin')) > Number(params.get('yearMax')) && params.has('yearMax')) {
        const lower = params.get('yearMax')!;
        params.set('yearMax', params.get('yearMin')!);
        params.set('yearMin', lower);
      }
      const fetchPage = (start: number) => {
        params.set('offset', String(start));
        return readCatalog<NonNullable<typeof serverResult>>('/catalog/' + (q ? 'search' : 'items') + '?' + params);
      };
      serverResult = await fetchPage(offset);
      const lastOffset = Math.max(0, Math.ceil(serverResult.total / pageSize) - 1) * pageSize;
      if (offset > lastOffset) serverResult = await fetchPage(lastOffset);
      movies = serverResult.items;
    } else if (constraint) {
      [movies, allGenreChoices] = await Promise.all([
        loadCatalog(kind, constraint),
        constraint.genre ? loadCatalog(kind) : undefined,
      ]);
    } else {
      movies = await loadCatalog(kind);
    }
  } catch {
    loadError = true;
  }

  const genres = [...new Map((serverResult?.facets.genres ?? (allGenreChoices ?? movies).flatMap(movie => movie.genres))
    .map(genre => [genre.id, genre.name] as const)).entries()]
    .sort((a, b) => a[1].localeCompare(b[1], 'fa'));
  const countries = [...new Set(serverResult?.facets.countries ?? movies.flatMap(movie => movie.country))].map(value => [value, displayName(displayCountry, value.toUpperCase())] as const);
  const ratings = [...new Set(serverResult?.facets.ageRatings ?? movies.flatMap(movie => movie.ageRating ? [movie.ageRating] : []))].map(rating => [rating, rating.toUpperCase()] as const);
  const filters = [
    { key: 'genre', label: 'ژانر', options: genres },
    { key: 'country', label: 'کشور', options: countries },
    { key: 'ageRating', label: 'رده‌بندی سنی', options: ratings },
  ];
  const years = (allGenreChoices ?? movies).flatMap(movie => movie.year === null ? [] : [movie.year]);
  const currentYear = new Date().getUTCFullYear();
  const firstBuildYear = serverResult?.facets.yearMin ?? years.reduce((first, year) => Math.min(first, year), Infinity);
  const lastBuildYear = serverResult?.facets.yearMax ?? years.reduce((last, year) => Math.max(last, year), -Infinity);
  const earliest = Number.isFinite(firstBuildYear) ? firstBuildYear : currentYear - 1;
  const latest = Math.max(earliest + 1, Number.isFinite(lastBuildYear) ? lastBuildYear : currentYear);
  const selected = new URLSearchParams();
  const exactYear = typeof query.year === 'string' && query.year ? query.year : null;
  const lower = yearBound(query.yearMin, earliest, earliest, latest);
  const upper = yearBound(query.yearMax, latest, earliest, latest);
  const minimum = Math.min(lower, upper);
  const maximum = Math.max(lower, upper);
  const rangeActive = !exactYear && (minimum !== earliest || maximum !== latest);
  if (exactYear) selected.set('year', exactYear);
  if (rangeActive) {
    selected.set('yearMin', String(minimum));
    selected.set('yearMax', String(maximum));
  }
  if (type && !seriesPage && !constraint) selected.set('type', type);
  if (edition) selected.set('edition', edition);
  for (const { key } of filters) {
    if (key === 'genre' && constraint?.genre) continue;
    const value = query[key];
    if (typeof value === 'string' && value) selected.set(key, value);
  }
  const catalogLanguage = query.language;
  if (typeof catalogLanguage === 'string' && catalogLanguage) {
    selected.set('language', catalogLanguage);
  }
  const search = typeof query.q === 'string' ? query.q.trim() : '';
  if (search) selected.set('q', search);
  const normalizedSearch = search.normalize('NFC').toLocaleLowerCase();
  const hasResultFilters = [...selected.keys()].some(key => key !== 'type');
  const candidates = serverResult || !hasResultFilters ? movies : movies.filter(movie => {
    const genre = selected.get('genre');
    const country = selected.get('country');
    const rating = selected.get('ageRating');
    const year = selected.get('year');
    const language = selected.get('language');
    return (!genre || movie.genres.some(option => option.id === genre))
      && (!country || movie.country.includes(country))
      && (!rating || movie.ageRating === rating)
      && (!year || String(movie.year) === year)
      && (!rangeActive || (movie.year !== null && movie.year >= minimum && movie.year <= maximum))
      && (!language || movie.language.includes(language))
      && (!normalizedSearch || movie.title.normalize('NFC').toLocaleLowerCase().includes(normalizedSearch));
  });
  let matching = candidates;
  let mediaUnavailable = false;
  if (edition && !loadError) {
    try {
      const authorization = (await headers()).get('authorization');
      matching = await filterByEdition(candidates, edition, type === 'series',
        authorization && /^Bearer [^\s,]+$/i.test(authorization) ? authorization : null);
    } catch {
      mediaUnavailable = true;
      matching = [];
    }
  }
  const pages = Math.max(1, Math.ceil((serverResult?.total ?? matching.length) / pageSize));
  const requested = typeof query.page === 'string' && /^\d+$/.test(query.page) ? Number(query.page) : 1;
  const page = Math.min(pages, Math.max(1, requested));
  const visible = serverResult ? matching : matching.slice((page - 1) * pageSize, page * pageSize);

  function href(number: number) {
    const params = new URLSearchParams(selected);
    if (number > 1) params.set('page', String(number));
    return params.size ? `${path}?${params}` : path;
  }

  const chips = [
    ...(constraint ? [{ keys: ['destination'], category: constraint.genre ? 'ژانر' : 'فهرست', label: constraint.caption }] : []),
    ...(search ? [{ keys: ['q'], category: 'جستجو', label: search }] : []),
    ...(type && !seriesPage && !constraint ? [{ keys: ['type'], category: 'نوع محتوا', label: type === 'series' ? 'سریال' : 'فیلم' }] : []),
    ...filters.flatMap(({ key, label, options }) => {
      const value = selected.get(key);
      return value ? [{ keys: [key], category: label, label: options.find(([id]) => id === value)?.[1] ?? 'نامشخص' }] : [];
    }),
    ...(editionOption ? [{ keys: ['edition'], category: 'نسخه', label: editionOption[1] }] : []),
    ...(selected.has('language') ? [{
      keys: ['language'], category: 'زبان اثر', label: displayName(new Intl.DisplayNames('fa', { type: 'language', fallback: 'code' }), selected.get('language') ?? ''),
    }] : []),
    ...(exactYear || rangeActive ? [{
      keys: ['year', 'yearMin', 'yearMax'], category: 'سال ساخت', label: exactYear ?? `${minimum} تا ${maximum}`,
    }] : []),
  ];

  const appliedChips = chips.length > 0 && <ul aria-label="فیلترهای اعمال‌شده" className="flex min-w-0 max-w-full flex-wrap gap-2">
      {chips.map(({ keys, category, label }) => {
        const params = new URLSearchParams(selected);
        for (const key of keys) params.delete(key);
        const destination = keys.includes('destination') ? pathname : path;
        return <li key={keys[0]} className="min-w-0">
          <Link href={params.size ? `${destination}?${params}` : destination} aria-label={`حذف فیلتر ${category}: ${label}`}
            className="inline-flex min-h-10 max-w-full cursor-pointer items-center gap-2 rounded-lg border border-[#a879ee] bg-[#272728] px-3 text-sm text-white hover:border-[#7754AC] motion-safe:transition-colors">
            <bdi className="western-digits wrap-anywhere">{keys.includes('destination') ? label : westernDigits(label)}</bdi>
            <span aria-hidden="true" className="text-lg leading-none text-[#a879ee]">×</span>
          </Link>
        </li>;
      })}
    </ul>;

  return <>
    <MovieFiltersForm key={`${path}:${selected}:${page}`} pathname={pathname} destinationPath={path} fixedGenre={constraint?.genre !== undefined} applied={chips.length > 0} appliedChips={appliedChips}
      appliedSelectValues={Object.fromEntries([...selected].filter(([key]) => key === 'type' || key === 'edition' || filters.some(filter => filter.key === key)))}
      className="grid grid-cols-2 gap-3 rounded-2xl border border-[#2a2a2d] bg-[linear-gradient(#1a1a1a,#131316_65%,#1b162f)] p-3 shadow-[inset_0_1px_5px_#ffffff18] sm:grid-cols-3 lg:grid-cols-[repeat(6,minmax(0,1fr))_minmax(8rem,1.45fr)] lg:gap-5 lg:px-8 lg:py-4">
      {search && <input type="hidden" name="q" value={search} />}
      {selected.has('language') && <input type="hidden" name="language" value={selected.get('language') ?? ''} />}
      <div className="relative min-w-0">
        <select name="type" aria-label="فیلم/سریال" className={`${filterClass} movies-filter-refined peer`} defaultValue="">
          <option value="">{seriesPage ? 'فیلم / سریال' : 'فیلم/سریال'}</option>
          <option value="movie">فیلم</option>
          <option value="series">سریال</option>
        </select>
        {downwardChevron}
      </div>
      {filters.map(({ key, label, options }) => <div key={key} className="relative min-w-0">
        <select name={key} aria-label={label} defaultValue=""
          className={`${filterClass} movies-filter-refined peer`}>
          <option value="">{westernDigits(label)}</option>
          {options.map(([value, name]) => <option key={value} value={value}>{westernDigits(name)}</option>)}
        </select>
        {downwardChevron}
      </div>)}
      <YearRangeFilter key={exactYear ?? `${minimum}-${maximum}`} firstBuildYear={earliest} lastBuildYear={latest}
        minimum={yearBound(exactYear ?? undefined, minimum, earliest, latest)} maximum={yearBound(exactYear ?? undefined, maximum, earliest, latest)}
        exactYear={exactYear} className={filterClass} chevron={downwardChevron} />
      <div className="relative min-w-0">
        <select name="edition" aria-label="زبان/زیرنویس" className={`${filterClass} movies-filter-refined peer`} defaultValue="">
          <option value="">زبان/زیرنویس</option>
          {editions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        {downwardChevron}
      </div>
      <button type="submit" className="col-span-full flex min-h-10 cursor-pointer items-center justify-center gap-2 rounded-lg bg-[linear-gradient(to_left,#5b3684,#5915ba)] text-base shadow-[inset_0_1px_5px_#ffffff30] [&>svg]:size-4.5 [&>svg]:brightness-110 lg:col-span-1">
        <HomeIcon name="search" />جستجو
      </button>
    </MovieFiltersForm>
    <h1 className="mb-6 mt-10 text-[26px]">{constraint?.heading ?? (type === 'series' ? 'سریال‌ها' : 'فیلم‌ ها')}</h1>
    {loadError ? <p role="alert" className="rounded-xl bg-[#2f2f31] p-5">{seriesPage ? 'دریافت سریال‌ها ممکن نشد.' : 'دریافت فیلم‌ها ممکن نشد.'} <Link href={href(page)} className="cursor-pointer underline">تلاش دوباره</Link></p> : mediaUnavailable ? <p role="alert">بررسی نسخه‌های قابل پخش ممکن نشد.</p> :
      visible.length === 0 ? <p role="status">{constraint?.mode === 'popular' ? 'محتوایی یافت نشد' : 'نتیجه‌ای یافت نشد'}</p> :
      <ul className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 lg:grid-cols-6 lg:gap-x-6 lg:gap-y-10">
        {visible.map(movie => <MovieCard key={movie.id} movie={movie} imdbScore={constraint?.mode === 'imdb' ? movie.imdbScore : null} />)}
      </ul>}
    {matching.length > 0 && <CatalogPagination page={page} pages={pages} href={href}
      label={seriesPage ? 'صفحه‌بندی سریال‌ها' : 'صفحه‌بندی فیلم‌ها'} />}
  </>;
}
