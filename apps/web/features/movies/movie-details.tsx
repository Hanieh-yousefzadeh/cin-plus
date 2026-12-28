import Link from 'next/link';
import { westernDigits, type MovieCardData } from '../catalog/movie-card';
import { catalogDisplayTitle } from '../catalog/display-title';
import { catalogGenreHref } from '../catalog/catalog-genres';
import { MovieLink, titleDetailsHref } from '../catalog/movie-link';
import type { Season } from '../series/series-episodes-data';
import { apiUrl, type Person } from '../homepage/api';
import { Artwork } from '../homepage/artwork';
import { RecentShelfCard } from '../homepage/recent-movies';
import { Stars } from '../homepage/stars';
import { MovieInteractions } from './movie-interactions';
import { MovieShelf } from './movie-shelf';
import { HomeIcon } from '../../components/home-icon';

type Card = MovieCardData & { path: string };
type Collection = { slug: string; title: string };
type Credit = Person & { role: 'actor' | 'director' };

function selectPeople(credits: Credit[], limit = Infinity) {
  const seen = new Set<string>();
  const selected: Credit[] = [];
  for (const credit of credits) {
    if (seen.has(credit.id)) continue;
    seen.add(credit.id);
    selected.push(credit);
    if (selected.length === limit) break;
  }
  return selected;
}

type Movie = Card & {
  access?: 'free' | 'subscription';
  synopsis: string | null;
  backdropKey: string | null;
  originalReleaseDate: string | null;
  runtimeMinutes: number | null;
  imdbScore: number | null;
  ageRating: string | null;
  country: string[];
  language: string[];
  credits: Credit[];
  collections?: Collection[] | null;
  related: (Card & { imdbScore: number | null })[];
  hasTrailer?: boolean;
  seasons?: Season[];
};

const options = () => ({ cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(8000) } as const);
const countryNames = new Intl.DisplayNames('fa', { type: 'region' });
const languageNames = new Intl.DisplayNames('fa', { type: 'language' });
const dates = new Intl.DateTimeFormat('fa-IR-u-ca-persian-nu-latn', { dateStyle: 'long', timeZone: 'UTC' });

function displayName(names: Intl.DisplayNames, code: string) {
  try { return names.of(code) ?? code; } catch { return code; }
}

function displayRuntime(minutes: number | null) {
  if (minutes === null) return '';
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return [hours ? `${hours} ساعت` : '', remainder || !hours ? `${remainder} دقیقه` : ''].filter(Boolean).join(' و ');
}

export async function loadMovie(slug: string, category: 'movies' | 'series' = 'movies') {
  const response = await fetch(apiUrl('/catalog/' + category + '/' + encodeURIComponent(slug)), options());
  if (response.status === 404) return null;
  const location = response.headers.get('location');
  const redirect = titleDetailsHref(location ?? undefined);
  if (response.status === 301 && redirect?.startsWith('/' + category + '/')) return { redirect };
  if (!response.ok) throw new Error('Movie details unavailable.');
  return await response.json() as Movie;
}

function Credits({ label, people }: { label: string; people: Credit[] }) {
  if (!people.length) return null;
  return <div className="flex flex-wrap items-center gap-2 text-sm">
    <span className="min-w-17 text-white/65">{label}</span>
    {people.map(person => <Link key={person.id} href={'/stars/' + person.id}
      className="cursor-pointer rounded-sm border border-white/40 px-2 py-1 hover:border-[#a879ee] focus-visible:outline-[#a879ee]">
      <bdi>{westernDigits(person.firstName + ' ' + person.lastName)}</bdi>
    </Link>)}
  </div>;
}

function Shelf({ items, label }: { items: Card[]; label: string }) {
  if (!items.length) return <p className="text-sm text-white/65">اثری برای نمایش وجود ندارد.</p>;
  return <MovieShelf label={label}>
    {items.map(item => {
      const content = <>
        <div className="relative aspect-194/250 overflow-hidden rounded-xl">
          <Artwork src={item.imageKey ? '/assets/items/' + item.id : undefined} sizes="(min-width: 1024px) 16vw, 40vw" />
          {item.genres.length > 0 && <div className="absolute inset-0 grid place-items-center bg-black/75 p-2 text-center text-xs opacity-0 group-hover:opacity-100 group-focus-within:opacity-100">
            {item.genres.map(genre => westernDigits(genre.name)).join('، ')}
          </div>}
        </div>
        <p className="mt-2 text-center text-sm"><bdi>{westernDigits(item.title)}</bdi>{item.year && <> <bdi className="western-digits text-white/60">{item.year}</bdi></>}</p>
      </>;
      return <li key={item.id} className="group min-w-0">
        {titleDetailsHref(item.path)
          ? <MovieLink path={item.path}>{content}</MovieLink>
          : <div tabIndex={item.genres.length ? 0 : undefined}>{content}</div>}
      </li>;
    })}
  </MovieShelf>;
}

async function loadCollection(collection: Collection) {
  const response = await fetch(apiUrl('/catalog/collections/' + encodeURIComponent(collection.slug) + '?limit=18&offset=0'), options());
  if (!response.ok) throw new Error('Collection unavailable.');
  return await response.json() as { items: Card[]; total: number };
}

function MovieTitle({ title }: { title: string }) {
  return <bdi className="western-digits">{westernDigits(catalogDisplayTitle(title))}</bdi>;
}

async function trailerAvailable(id: string) {
  try {
    const response = await fetch(apiUrl('/catalog/items/' + encodeURIComponent(id) + '/trailer'), {
      ...options(), signal: AbortSignal.timeout(2000), headers: { Range: 'bytes=0-0' },
    });
    const available = response.ok && response.headers.get('content-type')?.split(';')[0] === 'video/mp4';
    await response.body?.cancel().catch(() => {});
    return available;
  } catch {
    return false;
  }
}

export async function MovieDetails({ movie, series }: {
  movie: Movie | undefined; series?: { slug: string; initialSeason?: string };
}) {
  if (!movie) return <p role="alert" className="mx-auto max-w-7xl px-4 py-12">دریافت جزئیات {series ? 'سریال' : 'فیلم'} ممکن نشد.</p>;
  const poster = movie.imageKey ? '/assets/items/' + movie.id : undefined;
  const actorCredits = movie.credits.filter(credit => credit.role === 'actor');
  const directorCredits = movie.credits.filter(credit => credit.role === 'director');
  const actors = selectPeople(actorCredits, series ? 10 : undefined);
  const directors = series ? selectPeople(directorCredits, 4) : directorCredits;
  const collections = movie.collections ?? [];
  const collection = collections[0];
  const [collectionPage, hasTrailer] = await Promise.all([
    collection ? loadCollection(collection).catch(() => null) : null,
    movie.hasTrailer ? trailerAvailable(movie.id) : false,
  ]);

  return <MovieInteractions key={movie.id} id={movie.id} access={movie.access} title={<MovieTitle title={movie.title} />} year={movie.year}
    workHref={titleDetailsHref(movie.path)}
    series={series && { ...series, seasons: movie.seasons ?? [] }}
    poster={poster} backdrop={movie.backdropKey ? '/assets/backdrops/' + movie.id : poster} hasTrailer={hasTrailer}
    imdbScore={movie.imdbScore}
    metadata={<div className="space-y-5 text-sm leading-loose">
      {movie.genres.length > 0 && <div className="flex flex-wrap items-center gap-2">
        <span className="me-2 text-white/65">ژانرها :</span>
        {movie.genres.map(genre => <Link key={genre.id} href={catalogGenreHref(series ? '/series' : '/movies', genre)}
          prefetch={false} className="cursor-pointer rounded border border-white/45 px-2 focus-visible:outline-2 focus-visible:outline-[#a879ee] hover:border-[#a879ee]">
          {westernDigits(genre.name)}
        </Link>)}
      </div>}
      {movie.ageRating && <p><span className="me-3 text-white/65">ردهٔ سنی :</span><bdi className="western-digits">{westernDigits(movie.ageRating.toUpperCase())}</bdi></p>}
      {movie.synopsis?.trim()
        ? <p className="western-digits">{westernDigits(movie.synopsis)}</p>
        : <p className="text-white/60">خلاصهٔ داستان این {series ? 'سریال' : 'فیلم'} هنوز ثبت نشده است.</p>}
      <Credits label="ستارگان :" people={actors} />
      <Credits label="کارگردان :" people={directors} />
      {movie.country.length > 0 && <p><span className="me-3 text-white/65">کشور :</span>{movie.country.map(code => displayName(countryNames, code.toUpperCase())).join('، ')}</p>}
      {movie.originalReleaseDate && <p className="flex flex-wrap items-center gap-2">
        <HomeIcon name="calendar" /><span className="text-white/65">انتشار / اکران :</span>
        <time className="western-digits" dateTime={movie.originalReleaseDate}>{westernDigits(dates.format(new Date(movie.originalReleaseDate)))}</time>
      </p>}
    </div>}
    more={{ language: movie.language.map(code => displayName(languageNames, code)).join('، '),
      ageRating: movie.ageRating?.toUpperCase() ?? '', runtime: displayRuntime(movie.runtimeMinutes),
      country: movie.country.map(code => displayName(countryNames, code.toUpperCase())).join('، ') }}
    cast={actors.length ? <div className="relative [&_h2]:ps-7">
      <span aria-hidden="true" className="pointer-events-none absolute inset-s-0 top-0"><HomeIcon name="sparkles" /></span>
      <Stars useDefaultAvatar people={actors.map(person => ({
      ...person, firstName: westernDigits(person.firstName), lastName: westernDigits(person.lastName),
    }))}  headingClassName="text-lg" /></div> : <p className="text-sm text-white/65">ستاره‌ای برای نمایش وجود ندارد.</p>}
    collection={collection ? <div className="space-y-4">
      <div className="flex flex-wrap gap-3">{collections.map(entry =>
        <Link key={entry.slug}
          href={'/collections/' + encodeURIComponent(entry.slug)} className="cursor-pointer text-[#c4a4ff] underline-offset-4 hover:underline">{westernDigits(entry.title)}</Link>)}</div>
      {collectionPage ? <Shelf items={collectionPage.items} label="کالکشن" /> : <p role="alert">دریافت آثار کالکشن ممکن نشد.</p>}
    </div> : null}
    related={movie.related.length ? <div className="western-digits"><MovieShelf label="محتوای مرتبط" related>
      {movie.related.map(item => <RecentShelfCard key={item.id} id={item.id} title={westernDigits(item.title)}
        titleContent={<MovieTitle title={item.title} />}
        year={item.year} imageKey={item.imageKey} path={item.path} imdbScore={item.imdbScore}
        genres={item.genres.map(genre => westernDigits(genre.name))} />)}
    </MovieShelf></div> : <p className="text-sm text-white/65">اثری برای نمایش وجود ندارد.</p>}
  />;
}
