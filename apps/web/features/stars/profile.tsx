import { CatalogPagination } from '../catalog/catalog-pagination';
import { moviePageSize } from '../catalog/movie-order';
import { apiUrl, loadHomepage, loadRecentShelf } from '../homepage/api';
import { Artwork } from '../homepage/artwork';
import { MovieLink, titleDetailsHref } from '../catalog/movie-link';

type Work = {
  id: string;
  kind: 'movie' | 'series';
  title: string;
  year: number | null;
  imageKey: string | null;
  path: string;
};

type WorkCard = Work & { genres: string[]; imdbScore?: number };

type Person = {
  id: string;
  firstName: string;
  lastName: string;
  fullName: string | null;
  imageKey: string | null;
  works: Work[];
};

async function loadProfile(id: string): Promise<(Person & { displayName: string }) | null> {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) return null;

  const options = { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000) } as const;
  const endpoint = `/catalog/people/${id}`;
  const response = await fetch(apiUrl(endpoint), options);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('Person request failed.');
  const person: Person = await response.json();
  const displayName = person.fullName?.trim() || `${person.firstName} ${person.lastName}`.trim();
  if (person.id.toLowerCase() !== id.toLowerCase() || !displayName) return null;
  if (!person.imageKey) return { ...person, displayName };

  const portrait = await fetch(apiUrl(`${endpoint}/image`), { ...options, method: 'HEAD' });
  if (portrait.status === 404) return null;
  if (!portrait.ok) throw new Error('Portrait request failed.');
  const type = portrait.headers.get('content-type')?.split(';')[0] ?? '';
  return ['image/jpeg', 'image/png', 'image/webp', 'image/avif'].includes(type) ? { ...person, displayName } : null;
}

async function loadWorkGenres(work: Work): Promise<string[]> {
  const collection = work.kind === 'movie' ? 'movies' : 'series';
  const prefix = `/catalog/${collection}/`;
  if (!work.path?.startsWith(prefix) || !/^[^/?#\\]+$/.test(work.path.slice(prefix.length))) return [];

  try {
    const response = await fetch(apiUrl(work.path), {
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return [];
    const detail: { id: string; genres?: { name: string }[] } = await response.json();
    return detail.id === work.id ? detail.genres?.map(genre => genre.name) ?? [] : [];
  } catch {
    return [];
  }
}

async function loadHomepageScores() {
  const [home, movies, series] = await Promise.all([
    loadHomepage(), loadRecentShelf('movie'), loadRecentShelf('series'),
  ]);
  const cards = [
    ...(home?.slider ?? []), ...(home?.sections.flatMap(section => section.items) ?? []),
    ...(home?.recommendations ?? []), ...(movies ?? []), ...(series ?? []),
  ];
  const scores = new Map<string, number>();
  for (const card of cards) {
    if (typeof card.imdbScore === 'number' && Number.isFinite(card.imdbScore)) {
      scores.set(card.id, card.imdbScore);
    }
  }
  return scores;
}

async function enrichWorks(works: Work[]): Promise<WorkCard[]> {
  if (!works.length) return [];

  const scoresPromise = loadHomepageScores();
  const genres: string[][] = [];
  const batchSize = 8;
  for (let offset = 0; offset < works.length; offset += batchSize) {
    genres.push(...await Promise.all(works.slice(offset, offset + batchSize).map(loadWorkGenres)));
  }
  const scores = await scoresPromise;
  return works.map((work, index) => ({ ...work, genres: genres[index], imdbScore: scores.get(work.id) }));
}

function WorksGrid({ works }: { works: WorkCard[] }) {
  return <ul className="mt-8 grid grid-cols-2 gap-x-4 gap-y-8 md:grid-cols-3 lg:grid-cols-4 lg:gap-x-6">
    {works.map(work => <li key={work.id} className="group min-w-0 text-center">
      <MovieLink path={work.path}>
      <div className="relative aspect-194/250 overflow-hidden rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#a879ee]"
        tabIndex={!titleDetailsHref(work.path) && (work.genres.length || work.imdbScore != null) ? 0 : undefined}
        aria-label={work.genres.length || work.imdbScore != null ? work.title : undefined}>
        <Artwork src={work.imageKey ? `/assets/items/${work.id}` : undefined}
          sizes="(min-width: 1024px) 194px, (min-width: 768px) 27vw, 45vw" />
        {(work.genres.length > 0 || work.imdbScore != null) && <div
          className="absolute inset-0 grid content-center gap-5 overflow-auto bg-black/75 p-3 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 motion-safe:transition-opacity">
          {work.genres.length > 0 && <ul className="flex flex-wrap justify-center gap-2 text-center text-xs sm:text-sm">
            {work.genres.map(genre => <li key={genre} className="wrap-anywhere rounded border border-white/80 px-2 py-1.5">{genre}</li>)}
          </ul>}
          {work.imdbScore != null && <p dir="ltr" className="western-digits flex items-center justify-center gap-2 text-base" aria-label={`IMDb ${work.imdbScore}/10`}>
            <span aria-hidden="true" className="text-[#ffb000]">★</span>
            <span>{work.imdbScore} <small className="text-neutral-400">/10</small></span>
          </p>}
        </div>}
      </div>
      <p dir="auto" className="mt-3 wrap-anywhere text-sm leading-relaxed">
        <bdi>{work.title}</bdi>
        {work.year != null && <> <span className="western-digits text-neutral-400">{work.year}</span></>}
      </p>
      </MovieLink>
    </li>)}
  </ul>;
}

export async function StarProfile({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  const { id } = await params;
  let person: Awaited<ReturnType<typeof loadProfile>>;
  try {
    person = await loadProfile(id);
  } catch {
    return <p role="alert" className="rounded-xl bg-[#2f2f31] p-5">دریافت اطلاعات ستاره ممکن نشد.</p>;
  }
  if (!person) return <p role="status" className='text-center sm:pt-30 text-lg'>نتیجه‌ای یافت نشد</p>;

  const { page: pageParam } = await searchParams;
  const pages = Math.max(1, Math.ceil(person.works.length / moviePageSize));
  const requested = typeof pageParam === 'string' && /^\d+$/.test(pageParam) ? Number(pageParam) : 1;
  const page = Math.min(pages, Math.max(1, requested));
  const works = await enrichWorks(person.works.slice((page - 1) * moviePageSize, page * moviePageSize));

  const pathname = '/stars/' + person.id;
  const href = (number: number) => number > 1 ? pathname + '?page=' + number : pathname;

  return <div className="grid items-start gap-8 md:grid-cols-[minmax(0,1fr)_minmax(0,3.8fr)] lg:gap-14">
    <aside aria-label="مشخصات ستاره" className="mx-auto w-full max-w-56 rounded-2xl bg-white/5 p-3 text-center md:max-w-none lg:sticky lg:top-28">
      <div className="relative aspect-194/250 overflow-hidden rounded-md [&_img]:object-[center_35%]">
        <Artwork src={person.imageKey ? `/assets/people/${person.id}` : undefined} sizes="(min-width: 768px) 20vw, 200px" />
      </div>
      <p className="mt-3 wrap-anywhere font-medium"><bdi>{person.displayName}</bdi></p>
    </aside>
    <div className="min-w-0">
      <h1 className="text-lg sm:text-xl">آثار <bdi>{person.displayName}</bdi></h1>
      <div aria-hidden="true" className="mt-5 h-px bg-linear-to-l from-white/10 via-[#7754ac]/70 to-white/10" />
      {works.length ? <>
        <WorksGrid works={works} />
        <CatalogPagination page={page} pages={pages} href={href} label="صفحه‌بندی آثار"  className="lg:pl-61" />
      </> : <p role="status" className="mt-8">هنوز اثری برای نمایش وجود ندارد</p>}
    </div>
  </div>;
}
