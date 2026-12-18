import Link from 'next/link';
import { headers } from 'next/headers';
import { MovieFiltersForm, YearRangeFilter } from './year-range-filter';
import { HomeIcon } from '../../components/home-icon';
import { apiUrl } from '../homepage/api';
import { Artwork } from '../homepage/artwork';
import { accessibleMovieSlots, moviePageSize as pageSize, movieSlots } from './movie-order';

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
type MovieWithGenres = Movie & { genres: Genre[]; seasons?: { path: string }[] };
export type MovieQuery = Record<string, string | string[] | undefined>;
const batchSize = 100;
const configuredMovieIds = new Set(movieSlots);

function westernDigits(text: string) {
  return text.replace(/[\u0660-\u0669\u06f0-\u06f9]/gu, digit => {
    const code = digit.charCodeAt(0);
    return String(code - (code >= 0x06f0 ? 0x06f0 : 0x0660));
  });
}

async function readCatalog<T>(path: string): Promise<T> {
  const response = await fetch(apiUrl(path), { cache: 'no-store', signal: AbortSignal.timeout(5000), redirect: 'error' });
  if (!response.ok) throw new Error('Catalog request failed.');
  return response.json();
}

async function loadCatalog(type: 'movie' | 'series') {
  const movies: Movie[] = [];
  for (let offset = 0; offset <= 100_000; offset += batchSize) {
    const { items } = await readCatalog<{ items: Movie[] }>(`/catalog/items?type=${type}&limit=${batchSize}&offset=${offset}`);
    movies.push(...(type === 'series' ? items : items.filter(movie => configuredMovieIds.has(movie.id))));
    if (items.length < batchSize) break;
  }
  const result: MovieWithGenres[] = [];
  for (let offset = 0; offset < movies.length; offset += 12) {
    const details = await Promise.all(movies.slice(offset, offset + 12).map(async movie => {
      if (!/^\/catalog\/(?:movies|series)\/[^/?#]+$/u.test(movie.path)) throw new Error('Unexpected catalog path.');
      const detail = await readCatalog<Pick<MovieWithGenres, 'genres' | 'seasons'>>(movie.path);
      return { ...movie, genres: detail.genres, seasons: detail.seasons };
    }));
    result.push(...details);
  }
  return result;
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
      for (const season of item.seasons ?? []) {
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
const firstBuildYear = 1914;
const lastBuildYear = 2026;

function yearBound(value: MovieQuery[string], fallback: number) {
  return typeof value === 'string' && /^\d{4}$/.test(value)
    ? Math.min(lastBuildYear, Math.max(firstBuildYear, Number(value))) : fallback;
}
const downwardChevron = <svg aria-hidden="true" viewBox="0 0 12 12" fill="none"
  className="pointer-events-none absolute inset-e-3 top-1/2 size-3 -translate-y-1/2 text-white/85 peer-open:rotate-180 group-open:rotate-180 motion-safe:transition-transform motion-safe:duration-350 motion-safe:ease-in-out">
  <path d="M2 4l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
</svg>;
const pageTile = 'grid h-12 shrink-0 place-items-center rounded-[10px] border border-white/10 bg-linear-to-b from-[#181622] to-[#262332] text-base shadow-[inset_0_0_5px_#ffffff1f]';
const pageLink = 'cursor-pointer hover:border-[#6738a3] hover:from-[#17161b] hover:to-[#201e26] hover:text-[#a879ee] focus-visible:border-[#6738a3] focus-visible:from-[#17161b] focus-visible:to-[#201e26] focus-visible:text-[#a879ee] motion-safe:transition-colors';
const nextTile = 'w-18';
const currentPageTile = 'aria-[current=page]:border-[#6738a3] aria-[current=page]:text-[#a879ee]';

function paginationItems(pages: number) {
  return Array.from({ length: Math.min(pages, 2) }, (_, index) => index + 1);
}
const displayCountry = new Intl.DisplayNames('fa', { type: 'region', fallback: 'code' });
function displayName(names: Intl.DisplayNames, value: string) {
  try { return names.of(value) ?? value; } catch { return value; }
}

export async function Movies({ query, pathname = '/movies' }: { query: MovieQuery; pathname?: '/movies' | '/series' }) {
  const seriesPage = pathname === '/series';
  const type = seriesPage ? 'series' : query.type === 'movie' || query.type === 'series' ? query.type : '';
  const editionOption = editions.find(([value]) => value === query.edition);
  const edition = editionOption?.[0];
  let orderedSlots: (MovieWithGenres | null)[];
  try {
    const items = await loadCatalog(type === 'series' ? 'series' : 'movie');
    orderedSlots = type === 'series' ? items : accessibleMovieSlots(items);
  } catch {
    return <p role="alert" className="rounded-xl bg-[#2f2f31] p-5">{seriesPage ? 'دریافت سریال‌ها ممکن نشد.' : 'دریافت فیلم‌ها ممکن نشد.'} <Link href={pathname} className="cursor-pointer underline">تلاش دوباره</Link></p>;
  }

  const movies = orderedSlots.filter(movie => movie !== null);
  const genres = [...new Map(movies.flatMap(movie => movie.genres.map(genre => [genre.id, genre.name] as const))).entries()]
    .sort((a, b) => a[1].localeCompare(b[1], 'fa'));
  const countries = [...new Set(movies.flatMap(movie => movie.country))].map(value => [value, displayName(displayCountry, value.toUpperCase())] as const);
  const ratings = [...new Set(movies.flatMap(movie => movie.ageRating ? [movie.ageRating] : []))].map(rating => [rating, rating.toUpperCase()] as const);
  const filters = [
    { key: 'genre', label: 'ژانر', options: genres },
    { key: 'country', label: 'کشور', options: countries },
    { key: 'ageRating', label: 'رده‌بندی سنی', options: ratings },
  ];
  const selected = new URLSearchParams();
  const exactYear = typeof query.year === 'string' && query.year ? query.year : null;
  const lower = yearBound(query.yearMin, firstBuildYear);
  const upper = yearBound(query.yearMax, lastBuildYear);
  const minimum = Math.min(lower, upper);
  const maximum = Math.max(lower, upper);
  const rangeActive = !exactYear && (minimum !== firstBuildYear || maximum !== lastBuildYear);
  if (exactYear) selected.set('year', exactYear);
  if (rangeActive) {
    selected.set('yearMin', String(minimum));
    selected.set('yearMax', String(maximum));
  }
  if (type && !seriesPage) selected.set('type', type);
  if (edition) selected.set('edition', edition);
  for (const { key } of filters) {
    const value = query[key];
    if (typeof value === 'string' && value) selected.set(key, value);
  }
  const catalogLanguage = query.language;
  if (typeof catalogLanguage === 'string' && catalogLanguage) {
    selected.set('language', catalogLanguage);
  }
  const hasResultFilters = [...selected.keys()].some(key => key !== 'type');
  const candidates = !hasResultFilters ? orderedSlots : movies.filter(movie => {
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
      && (!language || movie.language.includes(language));
  });
  let matching = candidates;
  let mediaUnavailable = false;
  if (edition) {
    try {
      const authorization = (await headers()).get('authorization');
      matching = await filterByEdition(candidates.filter(item => item !== null), edition, type === 'series',
        authorization && /^Bearer [^\s,]+$/i.test(authorization) ? authorization : null);
    } catch {
      mediaUnavailable = true;
      matching = [];
    }
  }
  const pages = Math.max(1, Math.ceil(matching.length / pageSize));
  const requested = typeof query.page === 'string' && /^\d+$/.test(query.page) ? Number(query.page) : 1;
  const page = Math.min(pages, Math.max(1, requested));
  const visible = matching.slice((page - 1) * pageSize, page * pageSize);

  function href(number: number) {
    const params = new URLSearchParams(selected);
    if (number > 1) params.set('page', String(number));
    return params.size ? `${pathname}?${params}` : pathname;
  }

  const chips = [
    ...(type && !seriesPage ? [{ keys: ['type'], category: 'نوع محتوا', label: type === 'series' ? 'سریال' : 'فیلم' }] : []),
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
        return <li key={keys[0]} className="min-w-0">
          <Link href={params.size ? `${pathname}?${params}` : pathname} aria-label={`حذف فیلتر ${category}: ${label}`}
            className="inline-flex min-h-10 max-w-full cursor-pointer items-center gap-2 rounded-lg border border-[#a879ee] bg-[#272728] px-3 text-sm text-white hover:border-[#7754AC] motion-safe:transition-colors">
            <bdi className="western-digits wrap-anywhere">{westernDigits(label)}</bdi>
            <span aria-hidden="true" className="text-lg leading-none text-[#a879ee]">×</span>
          </Link>
        </li>;
      })}
    </ul>;

  return <>
    <MovieFiltersForm key={`${pathname}:${selected}:${page}`} pathname={pathname} applied={selected.size > 0} appliedChips={appliedChips}
      appliedSelectValues={Object.fromEntries([...selected].filter(([key]) => key === 'type' || key === 'edition' || filters.some(filter => filter.key === key)))}
      className="grid grid-cols-2 gap-3 rounded-2xl border border-[#2a2a2d] bg-[linear-gradient(#1a1a1a,#131316_65%,#1b162f)] p-3 shadow-[inset_0_1px_5px_#ffffff18] sm:grid-cols-3 lg:grid-cols-[repeat(6,minmax(0,1fr))_minmax(8rem,1.45fr)] lg:gap-5 lg:px-8 lg:py-4">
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
      <YearRangeFilter key={exactYear ?? `${minimum}-${maximum}`} firstBuildYear={firstBuildYear} lastBuildYear={lastBuildYear}
        minimum={yearBound(exactYear ?? undefined, minimum)} maximum={yearBound(exactYear ?? undefined, maximum)}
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
    <h1 className="mb-6 mt-10 text-[26px]">{type === 'series' ? 'سریال‌ها' : 'فیلم‌ ها'}</h1>
    {mediaUnavailable ? <p role="alert">بررسی نسخه‌های قابل پخش ممکن نشد.</p> :
      visible.length === 0 ? <p role="status">نتیجه‌ای یافت نشد</p> :
      <ul className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 lg:grid-cols-6 lg:gap-x-6 lg:gap-y-10">
        {visible.map((movie, index) => movie === null
          ? <li key={`unavailable-${index}`} aria-hidden="true" className="aspect-194/250 min-w-0" />
          : <li key={movie.id} className="group min-w-0" tabIndex={movie.genres.length ? 0 : undefined}>
          <div className="relative aspect-194/250 overflow-hidden rounded-2xl">
            <Artwork src={movie.imageKey ? `/assets/items/${movie.id}` : undefined} sizes="(min-width: 1024px) 194px, (min-width: 640px) 30vw, 45vw" />
            {movie.genres.length > 0 && <ul className="absolute inset-0 flex flex-wrap content-center justify-center gap-2 overflow-auto bg-black/75 p-3 text-center text-xs opacity-0 group-hover:opacity-100 group-focus:opacity-100 motion-safe:transition-opacity sm:text-sm">
              {movie.genres.map(genre => <li key={genre.id} className="western-digits rounded border border-white/80 px-2 py-1.5">{westernDigits(genre.name)}</li>)}
            </ul>}
          </div>
          <p dir="auto" className="mt-4 wrap-anywhere text-center text-sm leading-loose font-medium">
            <bdi className="western-digits">{westernDigits(movie.title)}</bdi>{movie.year !== null && <> <bdi className="font-[Arial,sans-serif] text-neutral-400">{movie.year}</bdi></>}
          </p>
        </li>)}
      </ul>}
    {matching.length > 0 && <nav dir="rtl" aria-label={seriesPage ? 'صفحه‌بندی سریال‌ها' : 'صفحه‌بندی فیلم‌ها'} className="mt-9 flex items-center justify-center-safe gap-2.5 overflow-x-auto p-1 lg:mt-11">
      {paginationItems(pages).map(item => <Link key={item} href={href(item)} aria-current={item === page ? 'page' : undefined}
          className={`${pageTile} ${pageLink} ${currentPageTile} western-digits w-12`}>{item}</Link>)}
      <span aria-current={page > 2 ? 'page' : undefined} aria-hidden={page <= 2 ? true : undefined} className={`${pageTile} ${currentPageTile} w-12.5`}>
        {page > 2 && <span className="sr-only">صفحه {page}</span>}
        <span aria-hidden="true">…</span>
      </span>
      {page < pages
        ? <Link href={href(page + 1)} className={`${pageTile} ${pageLink} ${nextTile}`}>بعدی</Link>
        : <span aria-disabled="true" className={`${pageTile} ${nextTile} opacity-50`}>بعدی</span>}
    </nav>}
  </>;
}
