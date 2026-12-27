import Link from 'next/link';
import { apiUrl } from '../homepage/api';
import { Artwork } from '../homepage/artwork';
import { StarsFilters } from './filters';

const pageSize = 24;
const maxOffset = 100_000;
const roleLabels = { actor: 'بازیگر', director: 'کارگردان' } as const;
type Person = { id: string; displayName: string; imageKey: string | null; roles: (keyof typeof roleLabels)[] };
type PeoplePage = { people: Person[]; total: number };

const pageTile = 'grid h-12 shrink-0 place-items-center rounded-[10px] border border-white/10 bg-linear-to-b from-[#181622] to-[#262332] text-base shadow-[inset_0_0_5px_#ffffff1f]';
const pageLink = 'cursor-pointer hover:border-[#6738a3] hover:from-[#17161b] hover:to-[#201e26] hover:text-[#a879ee] focus-visible:border-[#6738a3] focus-visible:from-[#17161b] focus-visible:to-[#201e26] focus-visible:text-[#a879ee] motion-safe:transition-colors';
const activeTile = 'aria-[current=page]:border-[#6738a3] aria-[current=page]:text-[#a879ee]';

export async function StarsDirectory({ query }: { query: Record<string, string | string[] | undefined> }) {
  const rawSearch = typeof query.q === 'string' ? query.q.trim().normalize('NFC') : '';
  const q = rawSearch.isWellFormed() && rawSearch.length <= 160 && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(rawSearch) ? rawSearch : '';
  const role = query.role === 'actor' || query.role === 'director' ? query.role : '';
  const requested = typeof query.page === 'string' && /^\d+$/.test(query.page) ? Number(query.page) : 1;
  const filters = new URLSearchParams();
  if (q) filters.set('q', q);
  if (role) filters.set('role', role);

  function href(page: number) {
    const params = new URLSearchParams(filters);
    if (page > 1) params.set('page', String(page));
    return params.size ? `/stars?${params}` : '/stars';
  }

  async function load(page: number): Promise<PeoplePage> {
    const params = new URLSearchParams(filters);
    params.set('limit', String(pageSize));
    params.set('offset', String((page - 1) * pageSize));
    const response = await fetch(apiUrl(`/catalog/people?${params}`), {
      cache: 'no-store', signal: AbortSignal.timeout(5000), redirect: 'error',
    });
    if (!response.ok) throw new Error('People request failed.');
    return response.json();
  }

  const maxPage = Math.floor(maxOffset / pageSize) + 1;
  let page = Math.min(maxPage, Math.max(1, requested));
  let result: PeoplePage | null = null;
  let pages = 1;
  try {
    result = await load(page);
    pages = Math.min(maxPage, Math.max(1, Math.ceil(result.total / pageSize)));
    if (page > pages) {
      page = pages;
      result = await load(page);
    }
  } catch {
    result = null;
  }

  return <>
    <StarsFilters key={q} q={q} role={role} />
    <h1 className="mb-6 mt-10 text-[26px]">ستارگان</h1>
    {!result ? <p role="alert" className="rounded-xl bg-[#2f2f31] p-5">دریافت ستارگان ممکن نشد.</p> :
      result.people.length === 0 ? <p role="status">نتیجه‌ای یافت نشد</p> : <>
        <ul className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 lg:grid-cols-6 lg:gap-x-6 lg:gap-y-10">
          {result.people.map(person => <li key={person.id} className="group min-w-0" tabIndex={person.roles.length ? 0 : undefined}>
            <div className="relative aspect-194/250 overflow-hidden rounded-2xl">
              <Artwork src={person.imageKey ? `/assets/people/${person.id}` : undefined}
                sizes="(min-width: 1024px) 194px, (min-width: 640px) 30vw, 45vw" />
              {person.roles.length > 0 && <div aria-hidden="true" className="absolute inset-0 flex flex-wrap content-center justify-center gap-2 overflow-auto bg-black/75 p-3 text-center text-xs opacity-0 group-hover:opacity-100 group-focus:opacity-100 motion-safe:transition-opacity sm:text-sm">
                {person.roles.map(role => <span key={role} className="rounded border border-white/80 px-2 py-1.5">{roleLabels[role]}</span>)}
              </div>}
            </div>
            <p dir="auto" className="mt-4 wrap-anywhere text-center text-sm font-medium leading-loose"><bdi>{person.displayName}</bdi></p>
            {person.roles.length > 0 && <p className="text-center text-xs text-neutral-400">{person.roles.map(role => roleLabels[role]).join('، ')}</p>}
          </li>)}
        </ul>
        <nav dir="rtl" aria-label="صفحه‌بندی ستارگان" className="mt-9 flex items-center justify-center-safe gap-2.5 overflow-x-auto p-1 lg:mt-11">
          {Array.from({ length: Math.min(pages, 2) }, (_, index) => index + 1).map(item =>
            <Link key={item} href={href(item)} aria-current={item === page ? 'page' : undefined}
              className={`${pageTile} ${pageLink} ${activeTile} western-digits w-12`}>{item}</Link>)}
          <span aria-current={page > 2 ? 'page' : undefined} aria-hidden={page <= 2 || undefined} className={`${pageTile} ${activeTile} w-12.5`}>
            {page > 2 && <span className="sr-only">صفحه {page}</span>}<span aria-hidden="true">…</span>
          </span>
          {page < pages ? <Link href={href(page + 1)} className={`${pageTile} ${pageLink} w-18`}>بعدی</Link>
            : <span aria-disabled="true" className={`${pageTile} w-18 opacity-50`}>بعدی</span>}
        </nav>
      </>}
  </>;
}
